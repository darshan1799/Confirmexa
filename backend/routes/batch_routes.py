"""
Batch management API routes.
Handles CRUD operations for confirmation batches.
"""

import json
import logging
import threading
from datetime import datetime
from flask import Blueprint, request, jsonify, g

from backend.models import BatchModel, PartyModel, ActivityLogModel
from backend.services.auth import require_auth, get_current_user

logger = logging.getLogger(__name__)


def _get_merged_settings():
    """Return settings merged from global app_settings + per-user settings_json."""
    from backend.models import SettingsModel
    from backend.services.auth import get_current_user, DEFAULT_SETTINGS
    settings = {**DEFAULT_SETTINGS, **SettingsModel.get_all()}
    current_user = get_current_user()
    if current_user:
        user_settings = json.loads(current_user.get('settings_json') or '{}')
        settings.update(user_settings)
        settings['email_address'] = current_user['email']
        settings['smtp_host'] = current_user.get('smtp_host', 'smtp.gmail.com')
        settings['smtp_port'] = int(current_user.get('smtp_port', 587))
    return settings

batch_bp = Blueprint('batches', __name__)

# ── Send progress tracking (module-level, safe for single-process Waitress) ──
_send_progress = {}       # { batch_id: { status, total, sent, failed, ... } }
_send_locks = {}          # { batch_id: True } — prevents concurrent sends


def _success(data=None, status=200):
    return jsonify({'success': True, 'data': data}), status


def _error(message, status=400):
    return jsonify({'success': False, 'error': message}), status


# ── LIST ALL BATCHES ────────────────────────────────────────

@batch_bp.route('', methods=['GET'])
def list_batches():
    """GET /api/batches — List batches scoped to current user."""
    try:
        status_filter = request.args.get('status')
        current_user = get_current_user()
        user_email = current_user['email'] if current_user else None
        batches = BatchModel.list_all(status=status_filter, user_email=user_email)
        return _success(batches)
    except Exception as e:
        logger.error(f"Error listing batches: {e}")
        return _error(str(e), 500)


# ── GET SINGLE BATCH ────────────────────────────────────────

@batch_bp.route('/<batch_id>', methods=['GET'])
def get_batch(batch_id):
    """GET /api/batches/:id — Get batch details with parties."""
    try:
        batch = BatchModel.get(batch_id)
        if not batch:
            return _error('Batch not found', 404)

        parties = PartyModel.list_by_batch(batch_id)
        batch['parties'] = parties
        return _success(batch)
    except Exception as e:
        logger.error(f"Error getting batch {batch_id}: {e}")
        return _error(str(e), 500)


# ── CREATE BATCH ────────────────────────────────────────────

@batch_bp.route('', methods=['POST'])
def create_batch():
    """POST /api/batches — Create a new batch."""
    try:
        data = request.get_json()
        if not data:
            return _error('Request body is required')

        required = ['client_name', 'financial_year', 'confirmation_date']
        for field in required:
            if not data.get(field):
                return _error(f"'{field}' is required")

        # Resolve current user for scoping
        current_user = get_current_user()
        user_email = current_user['email'] if current_user else ''

        batch_id = BatchModel.create(
            client_name=data['client_name'],
            financial_year=data['financial_year'],
            confirmation_type=data.get('confirmation_type', 'debtors'),
            confirmation_date=data['confirmation_date'],
            email_subject_template=data.get('email_subject_template'),
            email_body_template=data.get('email_body_template'),
            notes=data.get('notes'),
            template_id=data.get('template_id', ''),
            reminder_template_id=data.get('reminder_template_id', ''),
            user_email=user_email,
        )

        # If parties data is included, bulk create them
        parties_data = data.get('parties', [])
        if parties_data:
            PartyModel.bulk_create(batch_id, parties_data)

        batch = BatchModel.get(batch_id)
        return _success(batch, 201)

    except Exception as e:
        logger.error(f"Error creating batch: {e}")
        return _error(str(e), 500)


# ── UPDATE BATCH ────────────────────────────────────────────

@batch_bp.route('/<batch_id>', methods=['PUT'])
def update_batch(batch_id):
    """PUT /api/batches/:id — Update batch metadata."""
    try:
        batch = BatchModel.get(batch_id)
        if not batch:
            return _error('Batch not found', 404)

        data = request.get_json()
        if not data:
            return _error('Request body is required')

        # Only allow updating specific fields
        allowed_fields = [
            'client_name', 'financial_year', 'confirmation_type',
            'confirmation_date', 'email_subject_template',
            'email_body_template', 'notes', 'status', 'evidence_path',
            'template_id', 'reminder_template_id'
        ]
        update_data = {k: v for k, v in data.items() if k in allowed_fields}

        if update_data:
            BatchModel.update(batch_id, **update_data)

        batch = BatchModel.get(batch_id)
        return _success(batch)

    except Exception as e:
        logger.error(f"Error updating batch {batch_id}: {e}")
        return _error(str(e), 500)


# ── DELETE BATCH ────────────────────────────────────────────

@batch_bp.route('/<batch_id>', methods=['DELETE'])
def delete_batch(batch_id):
    """DELETE /api/batches/:id — Delete a batch."""
    try:
        batch = BatchModel.get(batch_id)
        if not batch:
            return _error('Batch not found', 404)

        if batch['status'] == 'finalized':
            return _error('Cannot delete a finalized batch', 400)

        BatchModel.delete(batch_id)
        return _success({'deleted': batch_id})

    except Exception as e:
        logger.error(f"Error deleting batch {batch_id}: {e}")
        return _error(str(e), 500)


# ── GET BATCH SUMMARY ──────────────────────────────────────

@batch_bp.route('/<batch_id>/summary', methods=['GET'])
def get_batch_summary(batch_id):
    """GET /api/batches/:id/summary — Get batch statistics."""
    try:
        batch = BatchModel.get(batch_id)
        if not batch:
            return _error('Batch not found', 404)

        return _success({
            'batch_id': batch_id,
            'total_parties': batch['total_parties'],
            'sent_count': batch['sent_count'],
            'confirmed_count': batch['confirmed_count'],
            'disputed_count': batch['disputed_count'],
            'pending_count': batch['pending_count'],
            'not_sent_count': batch['total_parties'] - batch['sent_count'],
            'status': batch['status']
        })

    except Exception as e:
        logger.error(f"Error getting batch summary {batch_id}: {e}")
        return _error(str(e), 500)


# ── UPLOAD & PARSE EXCEL ────────────────────────────────────

@batch_bp.route('/upload', methods=['POST'])
def upload_excel():
    """POST /api/batches/upload — Upload and parse an Excel file."""
    try:
        if 'file' not in request.files:
            return _error('No file uploaded')

        file = request.files['file']
        if not file.filename:
            return _error('No file selected')

        if not file.filename.endswith(('.xlsx', '.xls')):
            return _error('Only .xlsx files are supported')

        # Save temporarily and parse
        import tempfile
        import os
        from backend.services.excel_parser import parse_trial_balance

        with tempfile.NamedTemporaryFile(delete=False, suffix='.xlsx') as tmp:
            file.save(tmp.name)
            tmp_path = tmp.name

        try:
            result = parse_trial_balance(tmp_path)
            return _success(result)
        finally:
            os.unlink(tmp_path)

    except Exception as e:
        logger.error(f"Error uploading Excel: {e}")
        return _error(str(e), 500)


# ── DOWNLOAD EXCEL TEMPLATE ─────────────────────────────────

@batch_bp.route('/template', methods=['GET'])
def download_template():
    """GET /api/batches/template — Download the dynamic Excel upload template."""
    from flask import send_file
    from backend.services.create_template import create_template
    from backend.models import MergeFieldModel

    from backend.services.auth import get_current_user
    user = get_current_user()
    user_email = user['email'] if user else None

    try:
        # Fetch custom fields to include in the template (scoped to user)
        custom_fields = MergeFieldModel.list_all(user_email=user_email)
        
        # Generate the template in memory
        output = create_template(custom_fields=custom_fields)

        return send_file(
            output,
            mimetype='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            as_attachment=True,
            download_name='trial_balance_template.xlsx'
        )
    except Exception as e:
        logger.error(f"Error generating template: {e}")
        return _error(str(e), 500)


# ── GENERATE PDFs FOR BATCH ─────────────────────────────────

@batch_bp.route('/<batch_id>/generate-pdfs', methods=['POST'])
def generate_pdfs(batch_id):
    """POST /api/batches/:id/generate-pdfs — Bulk generate confirmation PDFs."""
    try:
        batch = BatchModel.get(batch_id)
        if not batch:
            return _error('Batch not found', 404)

        parties = PartyModel.list_by_batch(batch_id)
        if not parties:
            return _error('No parties in this batch')

        # Get settings (merged global + per-user)
        from backend.models import TemplateModel
        settings = _get_merged_settings()

        # Load the selected template and merge its content into settings
        template_id = batch.get('template_id') or settings.get('default_pdf_template', 'initial_business')
        template = TemplateModel.get(template_id)
        if template:
            settings['pdf_header_title'] = template.get('header_title', settings.get('pdf_header_title', ''))
            settings['pdf_body_template'] = template.get('body_template', settings.get('pdf_body_template', ''))
            settings['balance_section_title'] = template.get('balance_section_title', 'BALANCE DETAILS')
            settings['response_section_title'] = template.get('response_section_title', 'YOUR RESPONSE')
            settings['response_instruction'] = template.get('response_instruction', '')
            # Closing CTA sentence above the tear-off card (Migration 11 field)
            settings['response_closing'] = template.get(
                'response_closing',
                'Kindly confirm the above balance by completing the confirmation below and returning this document duly signed to us.'
            )
            settings['confirm_text'] = template.get('confirm_text', '')
            settings['disagree_text'] = template.get('disagree_text', '')
            settings['show_balance_section'] = template.get('show_balance_section', 1)
            settings['show_response_section'] = template.get('show_response_section', 1)
            settings['show_signature_section'] = template.get('show_signature_section', 1)
            settings['signature_labels'] = template.get('signature_labels', '')
            settings['footer_note'] = template.get('footer_note', '')
            # Per-template PDF appearance
            settings['pdf_color']         = template.get('pdf_color', settings.get('pdf_primary_color', '#4338CA'))
            settings['pdf_primary_color'] = settings['pdf_color']
            settings['pdf_font_size']     = template.get('pdf_font_size', settings.get('pdf_font_size', 'medium'))
            settings['pdf_show_address']  = template.get('pdf_show_address', settings.get('pdf_show_address', 1))
            # PDF attachment filename pattern
            settings['pdf_attachment_name'] = template.get('pdf_attachment_name', 'Balance_Confirmation_{{party_name}}')
            # Custom balance table layout (Migration 9 fields)
            settings['balance_table_columns'] = template.get('balance_table_columns', '')
            settings['balance_table_rows']    = template.get('balance_table_rows', '')

        # Determine output directory
        from backend.services.evidence_manager import get_status_folder
        output_dir = get_status_folder(batch_id, batch['client_name'], 'sent')

        # Generate PDFs
        from backend.services.pdf_generator import bulk_generate_pdfs
        result = bulk_generate_pdfs(batch, parties, settings, output_dir)

        # Store PDF paths in party records
        for item in result.get('paths', []):
            if item.get('party_id') and item.get('pdf_path'):
                PartyModel.update(item['party_id'], sent_pdf_path=item['pdf_path'])

        # Log activity
        ActivityLogModel.log(
            batch_id=batch_id,
            action='PDFS_GENERATED',
            category='batch',
            details=json.dumps({
                'generated': result['generated_count'],
                'failed': result['failed_count']
            }),
            actor='user'
        )

        # Update batch evidence path
        BatchModel.update(batch_id, evidence_path=result['output_dir'])

        return _success(result)

    except Exception as e:
        logger.error(f"Error generating PDFs for batch {batch_id}: {e}")
        return _error(str(e), 500)


# ── SEND EMAILS FOR BATCH (Threaded with progress tracking) ──

def _do_send_batch(batch_id, parties, batch, settings, pdf_paths):
    """
    Background worker: sends emails one-by-one and updates _send_progress.
    Runs in a daemon thread, uses its own DB connection.
    """
    from backend.database import get_db_direct
    from backend.services.email_sender import send_single_email

    progress = _send_progress[batch_id]
    db_conn = None

    try:
        db_conn = get_db_direct()

        for i, party in enumerate(parties):
            # Check for cancellation
            if progress.get('cancelled'):
                progress['status'] = 'cancelled'
                break

            party_name = party.get('party_name', 'Unknown')
            party_id = party.get('party_id', '')
            progress['current_index'] = i
            progress['current_party'] = party_name

            # Skip parties without email
            if not party.get('email'):
                progress['skipped'] += 1
                progress['results'].append({
                    'party_id': party_id,
                    'party_name': party_name,
                    'status': 'skipped',
                    'error': 'No email address',
                })
                continue

            # Skip already sent (unless send_failed)
            if party.get('status') not in ('not_sent', 'send_failed'):
                progress['skipped'] += 1
                progress['results'].append({
                    'party_id': party_id,
                    'party_name': party_name,
                    'status': 'skipped',
                    'error': f'Already {party["status"]}',
                })
                continue

            try:
                pdf_path = pdf_paths.get(party_id)
                result = send_single_email(party, batch, settings, pdf_path=pdf_path)

                if result.get('success'):
                    progress['sent'] += 1
                    progress['results'].append({
                        'party_id': party_id,
                        'party_name': party_name,
                        'status': 'sent',
                    })
                    # Update DB directly
                    now = datetime.now().isoformat()
                    db_conn.execute(
                        "UPDATE parties SET status='sent', sent_date=?, message_id=?, updated_at=? WHERE party_id=?",
                        (now, result.get('message_id', ''), now, party_id)
                    )
                    db_conn.commit()
                else:
                    progress['failed'] += 1
                    progress['results'].append({
                        'party_id': party_id,
                        'party_name': party_name,
                        'status': 'failed',
                        'error': result.get('error', 'Send failed'),
                    })
                    db_conn.execute(
                        "UPDATE parties SET status='send_failed', updated_at=? WHERE party_id=?",
                        (datetime.now().isoformat(), party_id)
                    )
                    db_conn.commit()

            except Exception as e:
                progress['failed'] += 1
                progress['results'].append({
                    'party_id': party_id,
                    'party_name': party_name,
                    'status': 'failed',
                    'error': str(e),
                })
                logger.error(f"Error sending to {party_name}: {e}")

        # Finalize
        if progress['status'] != 'cancelled':
            progress['status'] = 'complete'

        # Recalculate batch counts
        try:
            db_conn.execute("""
                UPDATE batches SET
                    total_parties   = (SELECT COUNT(*) FROM parties WHERE batch_id = ?),
                    sent_count      = (SELECT COUNT(*) FROM parties WHERE batch_id = ? AND status NOT IN ('not_sent', 'send_failed')),
                    confirmed_count = (SELECT COUNT(*) FROM parties WHERE batch_id = ? AND status = 'confirmed'),
                    disputed_count  = (SELECT COUNT(*) FROM parties WHERE batch_id = ? AND status = 'disputed'),
                    pending_count   = (SELECT COUNT(*) FROM parties WHERE batch_id = ? AND status IN ('sent', 'reminder_sent', 'replied')),
                    updated_at      = datetime('now')
                WHERE batch_id = ?
            """, (batch_id, batch_id, batch_id, batch_id, batch_id, batch_id))
            db_conn.commit()
        except Exception as e:
            logger.error(f"Error recalculating counts: {e}")

        # Log activity
        try:
            db_conn.execute(
                """INSERT INTO activity_log (batch_id, action, category, details, actor, created_at)
                   VALUES (?, 'EMAILS_SENT', 'email', ?, 'user', ?)""",
                (batch_id, json.dumps({
                    'sent': progress['sent'],
                    'failed': progress['failed'],
                    'skipped': progress['skipped'],
                }), datetime.now().isoformat())
            )
            db_conn.commit()
        except Exception as e:
            logger.error(f"Error logging activity: {e}")

    except Exception as e:
        progress['status'] = 'error'
        progress['error'] = str(e)
        logger.error(f"Send thread error for batch {batch_id}: {e}")
    finally:
        if db_conn:
            db_conn.close()
        _send_locks.pop(batch_id, None)


@batch_bp.route('/<batch_id>/send-emails', methods=['POST'])
def send_emails(batch_id):
    """POST /api/batches/:id/send-emails — Start sending emails (async with progress)."""
    try:
        # Prevent concurrent sends to same batch
        if _send_locks.get(batch_id):
            return _error('Emails are already being sent for this batch. Check progress.', 409)

        batch = BatchModel.get(batch_id)
        if not batch:
            return _error('Batch not found', 404)

        data = request.get_json() or {}
        party_ids = data.get('party_ids')  # Optional: send to specific parties only

        # Get all parties or filter by IDs
        all_parties = PartyModel.list_by_batch(batch_id)
        if party_ids:
            parties = [p for p in all_parties if p['party_id'] in party_ids]
        else:
            parties = all_parties

        if not parties:
            return _error('No parties to send to')

        # Get settings (merged global + per-user) and decrypt credentials
        from backend.models import TemplateModel
        from backend.services.auth import _decrypt_creds
        settings = _get_merged_settings()

        current_user = get_current_user()
        if not current_user:
            return _error('Not authenticated. Please log in again.', 401)

        creds = _decrypt_creds(current_user.get('encrypted_creds', ''))
        if not creds or not creds.get('email') or not creds.get('app_password'):
            return _error(
                'Gmail credentials not configured. '
                'Go to Settings → Email Configuration to set up your Gmail address and App Password.',
                400
            )
        settings['gmail_address'] = creds['email']
        settings['gmail_app_password'] = creds['app_password']
        settings['smtp_host'] = current_user.get('smtp_host', 'smtp.gmail.com')
        settings['smtp_port'] = int(current_user.get('smtp_port', 587))

        # Inject template email subject/body into batch
        template_id = batch.get('template_id') or settings.get('default_pdf_template', 'initial_business')
        email_template = TemplateModel.get(template_id)
        if email_template:
            batch = dict(batch)
            if not batch.get('email_subject_template') and email_template.get('email_subject'):
                batch['email_subject_template'] = email_template['email_subject']
            if not batch.get('email_body_template') and email_template.get('email_body'):
                batch['email_body_template'] = email_template['email_body']

        # Build PDF paths dict
        pdf_paths = {}
        for p in parties:
            if p.get('sent_pdf_path'):
                pdf_paths[p['party_id']] = p['sent_pdf_path']

        # Initialize progress and start background thread
        _send_locks[batch_id] = True
        _send_progress[batch_id] = {
            'status': 'sending',
            'total': len(parties),
            'sent': 0,
            'failed': 0,
            'skipped': 0,
            'current_index': 0,
            'current_party': '',
            'results': [],
            'cancelled': False,
            'error': None,
        }

        thread = threading.Thread(
            target=_do_send_batch,
            args=(batch_id, parties, batch, settings, pdf_paths),
            daemon=True,
        )
        thread.start()

        return _success({
            'status': 'started',
            'total': len(parties),
        })

    except Exception as e:
        _send_locks.pop(batch_id, None)
        logger.error(f"Error starting email send for batch {batch_id}: {e}")
        return _error(str(e), 500)


# ── SEND PROGRESS (Polling endpoint) ────────────────────────

@batch_bp.route('/<batch_id>/send-progress', methods=['GET'])
def send_progress(batch_id):
    """GET /api/batches/:id/send-progress — Poll send progress."""
    progress = _send_progress.get(batch_id)
    if not progress:
        return _success({'status': 'idle'})
    return _success(progress)


# ── CANCEL SEND ─────────────────────────────────────────────

@batch_bp.route('/<batch_id>/cancel-send', methods=['POST'])
def cancel_send(batch_id):
    """POST /api/batches/:id/cancel-send — Cancel an in-progress send."""
    progress = _send_progress.get(batch_id)
    if progress and progress['status'] == 'sending':
        progress['cancelled'] = True
        return _success({'message': 'Cancellation requested'})
    return _error('No active send to cancel', 400)


# ── PREVIEW EMAIL ───────────────────────────────────────────

@batch_bp.route('/<batch_id>/preview-email', methods=['POST'])
def preview_email(batch_id):
    """POST /api/batches/:id/preview-email — Preview email for a party."""
    try:
        batch = BatchModel.get(batch_id)
        if not batch:
            return _error('Batch not found', 404)

        data = request.get_json() or {}
        party_id = data.get('party_id')

        if not party_id:
            return _error('party_id is required')

        party = PartyModel.get(party_id)
        if not party:
            return _error('Party not found', 404)

        from backend.models import TemplateModel
        settings = _get_merged_settings()

        # Inject template email content into batch (same logic as send_emails)
        # render_email() reads batch.email_subject_template / email_body_template first;
        # only falls back to defaults if not set. Respect any per-batch overrides.
        template_id = batch.get('template_id') or settings.get('default_pdf_template', 'initial_business')
        email_template = TemplateModel.get(template_id)
        if email_template:
            batch = dict(batch)  # shallow copy — don't mutate the original
            if not batch.get('email_subject_template') and email_template.get('email_subject'):
                batch['email_subject_template'] = email_template['email_subject']
            if not batch.get('email_body_template') and email_template.get('email_body'):
                batch['email_body_template'] = email_template['email_body']

        from backend.services.email_templates import render_email
        rendered = render_email(party, batch, settings)

        pdf_path = party.get('sent_pdf_path', '')
        import os
        has_pdf = bool(pdf_path and os.path.exists(pdf_path))

        return _success({
            'subject': rendered['subject'],
            'body': rendered['body'],
            'to': party.get('email', ''),
            'cc': party.get('email_cc', ''),
            'has_pdf': has_pdf,
            'pdf_filename': os.path.basename(pdf_path) if has_pdf else None,
        })

    except Exception as e:
        logger.error(f"Error previewing email for batch {batch_id}: {e}")
        return _error(str(e), 500)


# ── MERGE FIELDS LIST ───────────────────────────────────────

@batch_bp.route('/merge-fields', methods=['GET'])
def merge_fields():
    """GET /api/batches/merge-fields — Get available email template merge fields."""
    from backend.services.email_templates import get_available_fields
    return _success(get_available_fields())


# ── EXPORT BATCH REPORT ─────────────────────────────────────

@batch_bp.route('/<batch_id>/export', methods=['GET'])
def export_batch(batch_id):
    """GET /api/batches/:id/export — Download a CSV report for the batch."""
    import csv
    import io
    from flask import Response

    try:
        batch = BatchModel.get(batch_id)
        if not batch:
            return _error('Batch not found', 404)

        if batch.get('status') != 'finalized':
            return _error('Access Denied: You can only export finalized batches. Finalize the batch first.', 403)

        parties = PartyModel.list_by_batch(batch_id)

        output = io.StringIO()
        writer = csv.writer(output)

        # Header row
        writer.writerow([
            'Party Name', 'Email', 'CC', 'Balance Amount', 'Balance Type',
            'GSTIN', 'PAN', 'Address', 'Status', 'Sent Date', 'Reply Date',
            'Reminders Sent', 'Last Reminder Date', 'Notes',
        ])

        # Data rows
        for p in parties:
            writer.writerow([
                p.get('party_name', ''),
                p.get('email', ''),
                p.get('email_cc', ''),
                p.get('balance_amount', ''),
                p.get('balance_type', 'Dr'),
                p.get('gstin', ''),
                p.get('pan', ''),
                p.get('address', ''),
                p.get('status', ''),
                p.get('sent_date', ''),
                p.get('reply_date', ''),
                p.get('reminder_count', 0),
                p.get('last_reminder_date', ''),
                p.get('notes', ''),
            ])

        csv_content = output.getvalue()
        output.close()

        filename = f"{batch_id}_{batch.get('client_name', 'report').replace(' ', '_')}_export.csv"

        ActivityLogModel.log(
            batch_id=batch_id,
            action='BATCH_EXPORTED',
            category='batch',
            details=json.dumps({'format': 'csv', 'party_count': len(parties)}),
            actor='user'
        )

        return Response(
            csv_content,
            mimetype='text/csv',
            headers={'Content-Disposition': f'attachment; filename="{filename}"'}
        )

    except Exception as e:
        logger.error(f"Error exporting batch {batch_id}: {e}")
        return _error(str(e), 500)

