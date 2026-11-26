"""
Reminder Engine — Identifies parties needing follow-up reminders
and sends escalating reminder emails (Level 1, 2, 3).
"""

import logging
from datetime import datetime, timedelta

from backend.config import Config
from backend.services.email_templates import render_template, build_merge_context

logger = logging.getLogger(__name__)

# ── Reminder Email Templates (escalating urgency) ───────────

REMINDER_TEMPLATES = {
    1: {
        'subject': 'Reminder: Balance Confirmation — {{client_name}} — FY {{financial_year}}',
        'body': """Dear Sir/Madam,

This is a gentle reminder regarding the balance confirmation shared earlier. We have not yet received your response.

Kindly review the same and confirm at your earliest convenience. In case of any discrepancy, please let us know the details for reconciliation.

We appreciate your prompt attention to this matter.

Regards,
{{contact_person}}
""",
    },
    2: {
        'subject': '2nd Reminder: Balance Confirmation — {{client_name}} — FY {{financial_year}}',
        'body': """Dear Sir/Madam,

This is a second reminder regarding the balance confirmation shared earlier. We have not yet received your response.

Kindly review the same and confirm at your earliest convenience. In case of any discrepancy, please let us know the details for reconciliation.

We appreciate your prompt attention to this matter.

Regards,
{{contact_person}}
""",
    },
    3: {
        'subject': 'FINAL Reminder: Balance Confirmation \u2014 {{client_name}} \u2014 FY {{financial_year}}',
        'body': """Dear Sir/Madam,

This is a final reminder regarding the balance confirmation shared earlier. We have not yet received your response.

Kindly review the same and confirm at your earliest convenience. In case of any discrepancy, please let us know the details for reconciliation.

We appreciate your prompt attention to this matter.

Regards,
{{contact_person}}
""",
    },
}


def get_ordinal_reminder(count, max_reminders):
    """Convert reminder count to ordinal word (First, Second, ..., Final)."""
    if count >= max_reminders:
        return "Final"
    
    ordinals = {
        1: "First", 
        2: "Second", 
        3: "Third", 
        4: "Fourth", 
        5: "Fifth",
        6: "Sixth", 
        7: "Seventh", 
        8: "Eighth", 
        9: "Ninth", 
        10: "Tenth"
    }
    return ordinals.get(count, f"{count}th")


def get_parties_needing_reminders(db_conn=None):
    """
    Identify parties that are due for a reminder email.

    A party needs a reminder if:
    - Status is 'sent' or 'reminder_sent'
    - Not excluded
    - Batch is active
    - reminder_count < max_reminders
    - Days since (sent_date or last_reminder_date) >= threshold for next level

    Args:
        db_conn: Optional database connection for background use

    Returns:
        list of party dicts with 'reminder_level' added
    """
    if db_conn:
        # Get settings
        settings = {}
        rows = db_conn.execute("SELECT key, value FROM app_settings").fetchall()
        import json
        for row in rows:
            try:
                settings[row['key']] = json.loads(row['value'])
            except (ValueError, TypeError):
                settings[row['key']] = row['value']

        # Get eligible parties
        parties = db_conn.execute("""
            SELECT p.*, b.client_name, b.financial_year, b.confirmation_date,
                   b.confirmation_type, b.email_subject_template, b.email_body_template,
                   b.reminder_template_id
            FROM parties p
            JOIN batches b ON p.batch_id = b.batch_id
            WHERE p.status IN ('sent', 'reminder_sent')
                AND p.is_excluded = 0
                AND b.status = 'active'
                AND p.reminder_count < ?
            ORDER BY p.sent_date ASC
        """, (int(settings.get('max_reminders', 3)),)).fetchall()
        parties = [dict(r) for r in parties]
    else:
        from backend.models import PartyModel, SettingsModel
        settings = SettingsModel.get_all()
        parties = PartyModel.get_pending_for_reminders()

    # Get reminder day thresholds (support both field name conventions)
    reminder_days = [
        int(settings.get('reminder_days_l1', settings.get('reminder_day_1', 7))),
        int(settings.get('reminder_days_l2', settings.get('reminder_day_2', 14))),
        int(settings.get('reminder_days_l3', settings.get('reminder_day_3', 21))),
    ]

    now = datetime.now()
    due_parties = []

    for party in parties:
        reminder_count = party.get('reminder_count', 0)
        next_level = reminder_count + 1

        if next_level > len(reminder_days):
            continue

        # Calculate date to compare against
        reference_date_str = party.get('last_reminder_date') or party.get('sent_date')
        if not reference_date_str:
            continue

        try:
            reference_date = datetime.fromisoformat(reference_date_str.replace('Z', '+00:00'))
            if reference_date.tzinfo:
                reference_date = reference_date.replace(tzinfo=None)
        except (ValueError, AttributeError):
            continue

        days_elapsed = (now - reference_date).days
        threshold = reminder_days[next_level - 1]

        if days_elapsed >= threshold:
            party['reminder_level'] = next_level
            party['days_since_last'] = days_elapsed
            party['threshold'] = threshold
            
            # Add dynamic ordinal
            max_rem = int(settings.get('max_reminders', 3))
            party['Number_of_reminder'] = get_ordinal_reminder(next_level, max_rem)
            
            due_parties.append(party)

    logger.info(f"Found {len(due_parties)} parties needing reminders out of {len(parties)} eligible")
    return due_parties


def render_reminder(party, batch_data, settings, level):
    """
    Render a reminder email for a specific level.

    Prefers the user-configured DB template (reminder_first / reminder_second /
    reminder_final) over the hardcoded fallback.  Falls back to the hardcoded
    REMINDER_TEMPLATES dict if the DB template is missing or has no email body.

    Args:
        party: Party dict
        batch_data: Batch dict
        settings: App settings dict
        level: Reminder level (1, 2, or 3)

    Returns:
        dict with 'subject' and 'body'
    """
    # Map level → DB template ID
    _DB_IDS = {1: 'reminder_first', 2: 'reminder_second', 3: 'reminder_final'}
    fallback = REMINDER_TEMPLATES.get(level, REMINDER_TEMPLATES[1])

    subject_tpl = fallback['subject']
    body_tpl    = fallback['body']

    try:
        from backend.models import TemplateModel
        # Use batch-specific reminder template if selected, otherwise fallback to level-based
        reminder_tpl_id = batch_data.get('reminder_template_id')
        db_tpl = None
        
        if reminder_tpl_id:
            db_tpl = TemplateModel.get(reminder_tpl_id)
            if db_tpl:
                logger.debug(f"Reminder L{level}: using batch-specific template '{reminder_tpl_id}'")
        
        if not db_tpl:
            db_tpl = TemplateModel.get(_DB_IDS.get(level))
            if db_tpl:
                logger.debug(f"Reminder L{level}: using level-based DB template '{_DB_IDS.get(level)}'")

        if db_tpl and db_tpl.get('email_body'):
            body_tpl    = db_tpl['email_body']
            subject_tpl = db_tpl.get('email_subject') or subject_tpl
        else:
            logger.debug(f"Reminder L{level}: No DB template found/valid, using hardcoded fallback")
    except Exception as exc:
        logger.warning(f"Could not load DB reminder template for level {level}: {exc}")

    context = build_merge_context(party, batch_data, settings)
    
    # Inject dynamic fields for reminders
    context['Number_of_reminder'] = party.get('Number_of_reminder') or get_ordinal_reminder(level, int(settings.get('max_reminders', 3)))

    # Add reminder-specific fields
    context['sent_date'] = party.get('sent_date', '')
    if context['sent_date']:
        try:
            d = datetime.fromisoformat(context['sent_date'].replace('Z', '+00:00'))
            context['sent_date'] = d.strftime('%d-%b-%Y')
        except (ValueError, AttributeError):
            pass

    context['reminder_level'] = str(level)
    context['reminder_count'] = str(party.get('reminder_count', 0))

    return {
        'subject': render_template(subject_tpl, context),
        'body':    render_template(body_tpl,    context),
    }


def send_reminder(party, batch, settings, db_conn=None):
    """
    Send a reminder email to a single party.

    Args:
        party: Party dict (must include 'reminder_level')
        batch: Batch dict
        settings: App settings dict
        db_conn: Optional database connection

    Returns:
        dict with success, error, level keys
    """
    from backend.services.email_sender import send_single_email

    level = party.get('reminder_level', party.get('reminder_count', 0) + 1)
    level = min(level, 3)

    # Render the reminder
    rendered = render_reminder(party, batch, settings, level)

    # Temporarily override the party's email templates for sending
    reminder_party = dict(party)
    reminder_batch = dict(batch)
    reminder_batch['email_subject_template'] = rendered['subject']
    reminder_batch['email_body_template'] = rendered['body']

    # Use the email sender's single send (but with custom body)
    result = {
        'party_id': party.get('party_id'),
        'party_name': party.get('party_name'),
        'level': level,
        'success': False,
        'error': None,
    }

    try:
        from backend.services.email_sender import _get_smtp_credentials, _create_message
        import smtplib

        creds = _get_smtp_credentials(settings)
        to_email = (party.get('email') or '').strip()

        if not to_email or '@' not in to_email:
            result['error'] = 'Invalid email'
            return result

        # Reminders are sent as thread replies — no PDF attachment
        attachments = []

        msg = _create_message(
            from_email=creds['email'],
            to_email=to_email,
            cc_email=(party.get('email_cc') or '').strip(),
            subject=rendered['subject'],
            body=rendered['body'],
            attachments=attachments,
        )

        recipients = [to_email]
        cc = (party.get('email_cc') or '').strip()
        if cc:
            recipients.extend([e.strip() for e in cc.split(',') if e.strip()])

        with smtplib.SMTP(creds['smtp_host'], creds['smtp_port'], timeout=30) as server:
            server.ehlo()
            server.starttls()
            server.ehlo()
            server.login(creds['email'], creds['password'])
            server.sendmail(creds['email'], recipients, msg.as_string())

        result['success'] = True

        # Update party
        now = datetime.now().isoformat()
        new_count = party.get('reminder_count', 0) + 1
        update_data = {
            'status': 'reminder_sent',
            'reminder_count': new_count,
            'last_reminder_date': now,
        }

        if db_conn:
            set_clause = ', '.join(f"{k} = ?" for k in update_data.keys())
            values = list(update_data.values()) + [party['party_id']]
            db_conn.execute(
                f"UPDATE parties SET {set_clause} WHERE party_id = ?", values
            )
            db_conn.commit()
        else:
            from backend.models import PartyModel
            PartyModel.update(party['party_id'], **update_data)

        # Log activity
        import json
        if db_conn:
            db_conn.execute("""
                INSERT INTO activity_log
                (batch_id, party_id, action, category, details, actor, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            """, (party['batch_id'], party['party_id'],
                  'REMINDER_SENT', 'email',
                  json.dumps({'level': level, 'to': to_email}),
                  'system', datetime.now().isoformat()))
            db_conn.commit()
        else:
            from backend.models import ActivityLogModel
            ActivityLogModel.log(
                batch_id=party['batch_id'],
                party_id=party['party_id'],
                action='REMINDER_SENT',
                category='email',
                details=json.dumps({'level': level, 'to': to_email}),
                actor='system'
            )

        logger.info(f"Reminder L{level} sent to {party.get('party_name')} ({to_email})")

    except Exception as e:
        result['error'] = str(e)
        logger.error(f"Reminder send failed for {party.get('party_name')}: {e}")

    return result


def send_due_reminders(settings=None, db_conn=None):
    """
    Check all parties and send reminders to those that are due.
    This is the main function called by the scheduler.

    Returns:
        dict with sent_count, failed_count, results
    """
    import time

    if not settings:
        if db_conn:
            import json
            rows = db_conn.execute("SELECT key, value FROM app_settings").fetchall()
            settings = {}
            for row in rows:
                try:
                    settings[row['key']] = json.loads(row['value'])
                except (ValueError, TypeError):
                    settings[row['key']] = row['value']
        else:
            from backend.models import SettingsModel
            settings = SettingsModel.get_all()

    due_parties = get_parties_needing_reminders(db_conn)

    if not due_parties:
        return {'sent_count': 0, 'failed_count': 0, 'total_due': 0, 'results': []}

    results = []
    sent_count = 0
    failed_count = 0
    delay = int(settings.get('send_delay_seconds', Config.SEND_DELAY_SECONDS))

    # Get batch data for each party
    batch_cache = {}

    for i, party in enumerate(due_parties):
        batch_id = party.get('batch_id')

        # Cache batch data
        if batch_id not in batch_cache:
            if db_conn:
                row = db_conn.execute(
                    "SELECT * FROM batches WHERE batch_id = ?", (batch_id,)
                ).fetchone()
                batch_cache[batch_id] = dict(row) if row else {}
            else:
                from backend.models import BatchModel
                batch_cache[batch_id] = BatchModel.get(batch_id) or {}

        batch = batch_cache[batch_id]

        result = send_reminder(party, batch, settings, db_conn)
        results.append(result)

        if result['success']:
            sent_count += 1
        else:
            failed_count += 1

        # Rate limiting
        if i < len(due_parties) - 1:
            time.sleep(delay)

    summary = {
        'total_due': len(due_parties),
        'sent_count': sent_count,
        'failed_count': failed_count,
        'results': results,
    }

    logger.info(f"Reminder run complete: {sent_count} sent, {failed_count} failed "
                f"out of {len(due_parties)} due")
    return summary
