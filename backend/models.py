"""
Data access models for the Balance Confirmation Tool.
Lightweight wrappers around SQLite providing CRUD operations for each table.
"""

import json
import uuid
import logging
from datetime import datetime

from backend.database import get_db

logger = logging.getLogger(__name__)


def _generate_id():
    """Generate a UUID v4 string."""
    return str(uuid.uuid4())


def _now():
    """Get current UTC datetime as ISO string."""
    return datetime.utcnow().strftime('%Y-%m-%dT%H:%M:%S')


def _row_to_dict(row):
    """Convert a sqlite3.Row to a plain dict. Handles JSON parsing for custom_fields."""
    if row is None:
        return None
    d = dict(row)
    if 'custom_fields' in d and d['custom_fields']:
        try:
            d['custom_fields'] = json.loads(d['custom_fields'])
        except Exception:
            pass
    return d


def _rows_to_list(rows):
    """Convert a list of sqlite3.Row to a list of dicts."""
    return [_row_to_dict(r) for r in rows]


# ================================================================
# BATCH MODEL
# ================================================================

class BatchModel:
    """CRUD operations for the batches table."""

    @staticmethod
    def generate_batch_id(year=None):
        """Generate a human-readable batch ID like BC-2026-001."""
        if year is None:
            year = datetime.now().year
        db = get_db()
        cursor = db.execute(
            "SELECT COUNT(*) as c FROM batches WHERE batch_id LIKE ?",
            (f"BC-{year}-%",)
        )
        count = cursor.fetchone()['c'] + 1
        return f"BC-{year}-{count:03d}"

    @staticmethod
    def create(client_name, financial_year, confirmation_type,
               confirmation_date, email_subject_template=None,
               email_body_template=None, notes=None,
               template_id='', reminder_template_id='', user_email=''):
        """Create a new batch."""
        db = get_db()
        batch_id = BatchModel.generate_batch_id()
        now = _now()

        db.execute(
            """INSERT INTO batches
               (batch_id, client_name, financial_year, confirmation_type,
                confirmation_date, email_subject_template, email_body_template,
                notes, template_id, reminder_template_id, user_email, status, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)""",
            (batch_id, client_name, financial_year, confirmation_type,
             confirmation_date, email_subject_template, email_body_template,
             notes, template_id or '', reminder_template_id or '', user_email or '', now, now)
        )
        db.commit()

        logger.info(f"Created batch: {batch_id} for client: {client_name} "
                    f"(template: {template_id or 'default'}, user: {user_email or 'unknown'})")

        ActivityLogModel.log(
            batch_id=batch_id,
            action='BATCH_CREATED',
            category='batch',
            details=json.dumps({'client': client_name, 'type': confirmation_type,
                                'template': template_id or '', 'user': user_email or ''}),
            actor=user_email or 'user'
        )

        return batch_id

    @staticmethod
    def get(batch_id):
        """Get a single batch by ID."""
        db = get_db()
        row = db.execute("""
            SELECT b.*, t.name as template_name, rt.name as reminder_template_name
            FROM batches b
            LEFT JOIN attachment_templates t ON b.template_id = t.template_id
            LEFT JOIN attachment_templates rt ON b.reminder_template_id = rt.template_id
            WHERE b.batch_id = ?
        """, (batch_id,)).fetchone()
        return _row_to_dict(row)

    @staticmethod
    def list_all(status=None, user_email=None):
        """List batches, optionally filtered by status and/or user_email."""
        db = get_db()
        conditions = []
        params = []
        if status:
            conditions.append('b.status = ?')
            params.append(status)
        if user_email:
            conditions.append("(b.user_email = ? OR b.user_email = ? OR b.user_email IS NULL)")
            params.extend([user_email, ''])
        where = ('WHERE ' + ' AND '.join(conditions)) if conditions else ''
        rows = db.execute(
            f'''SELECT b.*, t.name as template_name, rt.name as reminder_template_name
               FROM batches b
               LEFT JOIN attachment_templates t ON b.template_id = t.template_id
               LEFT JOIN attachment_templates rt ON b.reminder_template_id = rt.template_id
               {where} ORDER BY b.created_at DESC''',
            params
        ).fetchall()
        return _rows_to_list(rows)

    @staticmethod
    def update(batch_id, **kwargs):
        """Update batch fields."""
        if not kwargs:
            return False
        db = get_db()
        kwargs['updated_at'] = _now()

        set_clause = ', '.join(f"{k} = ?" for k in kwargs.keys())
        values = list(kwargs.values()) + [batch_id]

        db.execute(
            f"UPDATE batches SET {set_clause} WHERE batch_id = ?",
            values
        )
        db.commit()
        logger.info(f"Updated batch {batch_id}: {list(kwargs.keys())}")
        return True

    @staticmethod
    def delete(batch_id):
        """Delete a batch and all associated data (cascade)."""
        db = get_db()
        db.execute("DELETE FROM batches WHERE batch_id = ?", (batch_id,))
        db.commit()
        logger.info(f"Deleted batch: {batch_id}")

        ActivityLogModel.log(
            action='BATCH_DELETED',
            category='batch',
            details=json.dumps({'batch_id': batch_id}),
            actor='user'
        )
        return True

    @staticmethod
    def get_summary(user_email=None):
        """Get aggregate summary across all active batches."""
        db = get_db()
        query = """
            SELECT
                COUNT(*) as total_batches,
                COALESCE(SUM(total_parties), 0) as total_parties,
                COALESCE(SUM(sent_count), 0) as total_sent,
                COALESCE(SUM(confirmed_count), 0) as total_confirmed,
                COALESCE(SUM(disputed_count), 0) as total_disputed,
                COALESCE(SUM(pending_count), 0) as total_pending
            FROM batches
            WHERE status != 'draft'
        """
        params = []
        if user_email:
            query += " AND (user_email = ? OR user_email = '' OR user_email IS NULL)"
            params.append(user_email)
            
        row = db.execute(query, params).fetchone()
        return _row_to_dict(row)

    @staticmethod
    def recalculate_counts(batch_id):
        """Manually recalculate all denormalized counts for a batch."""
        db = get_db()
        db.execute("""
            UPDATE batches SET
                total_parties   = (SELECT COUNT(*) FROM parties WHERE batch_id = ?),
                sent_count      = (SELECT COUNT(*) FROM parties WHERE batch_id = ? AND status NOT IN ('not_sent', 'send_failed')),
                confirmed_count = (SELECT COUNT(*) FROM parties WHERE batch_id = ? AND status = 'confirmed'),
                disputed_count  = (SELECT COUNT(*) FROM parties WHERE batch_id = ? AND status = 'disputed'),
                pending_count   = (SELECT COUNT(*) FROM parties WHERE batch_id = ? AND status IN ('sent', 'reminder_sent', 'replied')),
                updated_at      = datetime('now')
            WHERE batch_id = ?
        """, (batch_id, batch_id, batch_id, batch_id, batch_id, batch_id))
        db.commit()


# ================================================================
# PARTY MODEL
# ================================================================

class PartyModel:
    """CRUD operations for the parties table."""

    @staticmethod
    def create(batch_id, party_name, email=None, balance_amount=0,
               balance_type='Dr', address=None,
               email_cc=None, gstin=None, pan=None, notes=None,
               custom_fields=None):
        """Create a new party in a batch."""
        db = get_db()
        party_id = _generate_id()
        now = _now()

        # Convert custom_fields dict to JSON string for storage
        cf_json = json.dumps(custom_fields) if custom_fields else None

        db.execute(
            """INSERT INTO parties
               (party_id, batch_id, party_name, email, email_cc,
                balance_amount, balance_type, gstin, pan, address,
                notes, custom_fields, status, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'not_sent', ?, ?)""",
            (party_id, batch_id, party_name, email, email_cc,
             balance_amount, balance_type, gstin, pan, address,
             notes, cf_json, now, now)
        )
        db.commit()
        return party_id

    @staticmethod
    def bulk_create(batch_id, parties_list):
        """
        Bulk-insert multiple parties into a batch.
        """
        db = get_db()
        now = _now()
        count = 0

        for p in parties_list:
            party_id = _generate_id()
            extra = p.get('extra_fields') or p.get('custom_fields')
            cf_json = json.dumps(extra) if extra else None

            db.execute(
                """INSERT INTO parties
                   (party_id, batch_id, party_name, email, email_cc,
                    balance_amount, balance_type, address,
                    custom_fields, status, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'not_sent', ?, ?)""",
                (party_id, batch_id,
                 p.get('party_name', ''),
                 p.get('email', ''),
                 p.get('email_cc', ''),
                 float(p.get('balance_amount', 0)),
                 p.get('balance_type', 'Dr'),
                 p.get('address', ''),
                 cf_json, now, now)
            )
            count += 1

        db.commit()
        BatchModel.recalculate_counts(batch_id)
        logger.info(f"Bulk created {count} parties in batch {batch_id}")
        return count

    @staticmethod
    def get(party_id):
        """Get a single party by ID."""
        db = get_db()
        row = db.execute("SELECT * FROM parties WHERE party_id = ?", (party_id,)).fetchone()
        return _row_to_dict(row)

    @staticmethod
    def list_by_batch(batch_id, status=None):
        """List all parties in a batch, optionally filtered by status."""
        db = get_db()
        if status:
            rows = db.execute(
                "SELECT * FROM parties WHERE batch_id = ? AND status = ? ORDER BY party_name ASC",
                (batch_id, status)
            ).fetchall()
        else:
            rows = db.execute(
                "SELECT * FROM parties WHERE batch_id = ? ORDER BY party_name ASC",
                (batch_id,)
            ).fetchall()
        return _rows_to_list(rows)

    @staticmethod
    def list_all(user_email=None):
        """List all parties across all batches (for Vendor Master)."""
        db = get_db()
        query = """
            SELECT p.*, b.client_name, b.financial_year, b.batch_id
            FROM parties p
            JOIN batches b ON p.batch_id = b.batch_id
        """
        params = []
        if user_email:
            query += " WHERE (b.user_email = ? OR b.user_email = '' OR b.user_email IS NULL)"
            params.append(user_email)
            
        query += " ORDER BY p.party_name ASC"
        rows = db.execute(query, params).fetchall()
        return _rows_to_list(rows)

    @staticmethod
    def update(party_id, **kwargs):
        """Update party fields."""
        if not kwargs:
            return False
        db = get_db()
        kwargs['updated_at'] = _now()

        # Handle JSON serialization for custom_fields
        if 'custom_fields' in kwargs and isinstance(kwargs['custom_fields'], dict):
            kwargs['custom_fields'] = json.dumps(kwargs['custom_fields'])
        if 'extra_fields' in kwargs and isinstance(kwargs['extra_fields'], dict):
            # extra_fields maps to custom_fields column in DB
            kwargs['custom_fields'] = json.dumps(kwargs.pop('extra_fields'))

        set_clause = ', '.join(f"{k} = ?" for k in kwargs.keys())
        values = list(kwargs.values()) + [party_id]

        db.execute(
            f"UPDATE parties SET {set_clause} WHERE party_id = ?",
            values
        )
        db.commit()
        return True

    @staticmethod
    def delete(party_id):
        """Delete a party."""
        db = get_db()
        # Get batch_id before deleting for recount
        party = PartyModel.get(party_id)
        if not party:
            return False

        db.execute("DELETE FROM parties WHERE party_id = ?", (party_id,))
        db.commit()
        logger.info(f"Deleted party: {party_id}")
        return True

    @staticmethod
    def find_by_message_id(message_id):
        """Find a party by its sent email's Message-ID, only in active batches."""
        db = get_db()
        row = db.execute("""
            SELECT p.* 
            FROM parties p
            JOIN batches b ON p.batch_id = b.batch_id
            WHERE p.message_id = ? AND b.status = 'active'
        """, (message_id,)).fetchone()
        return _row_to_dict(row)

    @staticmethod
    def find_by_email_and_batch_status(email, batch_status='active'):
        """Find parties by sender email in active batches (fallback matching)."""
        db = get_db()
        rows = db.execute("""
            SELECT p.*, b.batch_id
            FROM parties p
            JOIN batches b ON p.batch_id = b.batch_id
            WHERE p.email = ? AND b.status = ?
            AND p.status IN ('sent', 'reminder_sent')
        """, (email, batch_status)).fetchall()
        return _rows_to_list(rows)

    @staticmethod
    def get_pending_for_reminders():
        """Get parties that need reminder emails."""
        db = get_db()
        rows = db.execute("""
            SELECT p.*, b.client_name,
                   b.email_subject_template, b.email_body_template
            FROM parties p
            JOIN batches b ON p.batch_id = b.batch_id
            WHERE p.status IN ('sent', 'reminder_sent')
                AND p.is_excluded = 0
                AND b.status = 'active'
                AND p.reminder_count < (
                    SELECT CAST(value AS INTEGER) FROM app_settings WHERE key = 'max_reminders'
                )
            ORDER BY p.sent_date ASC
        """).fetchall()
        return _rows_to_list(rows)


# ================================================================
# EMAIL LOG MODEL
# ================================================================

class EmailLogModel:
    """CRUD operations for the email_logs table."""

    @staticmethod
    def create(party_id, batch_id, direction, email_type,
               from_email, to_email, subject=None, body_preview=None,
               message_id=None, cc_email=None, has_attachments=False,
               attachment_count=0, status='queued'):
        """Create an email log entry."""
        db = get_db()
        log_id = _generate_id()

        db.execute(
            """INSERT INTO email_logs
               (log_id, party_id, batch_id, direction, email_type,
                from_email, to_email, cc_email, subject, body_preview,
                message_id, has_attachments, attachment_count, status, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (log_id, party_id, batch_id, direction, email_type,
             from_email, to_email, cc_email, subject, body_preview,
             message_id, 1 if has_attachments else 0, attachment_count,
             status, _now())
        )
        db.commit()
        return log_id

    @staticmethod
    def update(log_id, **kwargs):
        """Update email log fields."""
        if not kwargs:
            return False
        db = get_db()
        set_clause = ', '.join(f"{k} = ?" for k in kwargs.keys())
        values = list(kwargs.values()) + [log_id]
        db.execute(f"UPDATE email_logs SET {set_clause} WHERE log_id = ?", values)
        db.commit()
        return True

    @staticmethod
    def list_by_party(party_id):
        """List all email logs for a party."""
        db = get_db()
        rows = db.execute(
            "SELECT * FROM email_logs WHERE party_id = ? ORDER BY created_at DESC",
            (party_id,)
        ).fetchall()
        return _rows_to_list(rows)

    @staticmethod
    def list_by_batch(batch_id, direction=None):
        """List all email logs for a batch."""
        db = get_db()
        if direction:
            rows = db.execute(
                "SELECT * FROM email_logs WHERE batch_id = ? AND direction = ? ORDER BY created_at DESC",
                (batch_id, direction)
            ).fetchall()
        else:
            rows = db.execute(
                "SELECT * FROM email_logs WHERE batch_id = ? ORDER BY created_at DESC",
                (batch_id,)
            ).fetchall()
        return _rows_to_list(rows)


# ================================================================
# ATTACHMENT MODEL
# ================================================================

class AttachmentModel:
    """CRUD operations for the attachments table."""

    @staticmethod
    def create(party_id, batch_id, original_filename, stored_filename,
               file_path, direction, attachment_type, email_log_id=None,
               file_size=None, is_valid_pdf=True, version=1):
        """Create an attachment record."""
        db = get_db()
        attachment_id = _generate_id()

        db.execute(
            """INSERT INTO attachments
               (attachment_id, party_id, batch_id, email_log_id,
                original_filename, stored_filename, file_path, file_size,
                direction, attachment_type, is_valid_pdf, version, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (attachment_id, party_id, batch_id, email_log_id,
             original_filename, stored_filename, file_path, file_size,
             direction, attachment_type, 1 if is_valid_pdf else 0,
             version, _now())
        )
        db.commit()
        return attachment_id

    @staticmethod
    def list_by_batch(batch_id):
        """List all attachments for a batch."""
        db = get_db()
        rows = db.execute("""
            SELECT a.*, p.party_name, p.status as party_status
            FROM attachments a
            JOIN parties p ON a.party_id = p.party_id
            WHERE a.batch_id = ?
            ORDER BY a.direction, p.party_name
        """, (batch_id,)).fetchall()
        return _rows_to_list(rows)

    @staticmethod
    def get_version_count(party_id, direction):
        """Get the number of existing attachments for version tracking."""
        db = get_db()
        row = db.execute(
            "SELECT COUNT(*) as c FROM attachments WHERE party_id = ? AND direction = ?",
            (party_id, direction)
        ).fetchone()
        return row['c'] if row else 0


# ================================================================
# ACTIVITY LOG MODEL
# ================================================================

class ActivityLogModel:
    """CRUD operations for the activity_log table."""

    @staticmethod
    def log(action, category='system', batch_id=None, party_id=None,
            details=None, actor='system', user_email=''):
        """Create an activity log entry."""
        try:
            db = get_db()
            db.execute(
                """INSERT INTO activity_log
                   (batch_id, party_id, action, category, details, actor, user_email, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                (batch_id, party_id, action, category, details, actor,
                 user_email or '', _now())
            )
            db.commit()
        except Exception as e:
            # Fallback: try without user_email (old schema)
            try:
                db = get_db()
                db.execute(
                    """INSERT INTO activity_log
                       (batch_id, party_id, action, category, details, actor, created_at)
                       VALUES (?, ?, ?, ?, ?, ?, ?)""",
                    (batch_id, party_id, action, category, details, actor, _now())
                )
                db.commit()
            except Exception as e2:
                logger.warning(f"Failed to write activity log: {e} / {e2}")

    @staticmethod
    def get_recent(limit=50, category=None, batch_id=None, user_email=None):
        """Get recent activity log entries."""
        db = get_db()
        query = """
            SELECT al.*, b.client_name, p.party_name
            FROM activity_log al
            LEFT JOIN batches b ON al.batch_id = b.batch_id
            LEFT JOIN parties p ON al.party_id = p.party_id
        """
        conditions = []
        params = []

        if category:
            conditions.append("al.category = ?")
            params.append(category)
        if batch_id:
            conditions.append("al.batch_id = ?")
            params.append(batch_id)
        if user_email:
            conditions.append("(al.user_email = ? OR al.user_email = '' OR al.user_email IS NULL)")
            params.append(user_email)

        if conditions:
            query += " WHERE " + " AND ".join(conditions)

        query += " ORDER BY al.created_at DESC LIMIT ?"
        params.append(limit)

        rows = db.execute(query, params).fetchall()
        return _rows_to_list(rows)


# ================================================================
# SETTINGS MODEL
# ================================================================

class SettingsModel:
    """CRUD operations for the app_settings table."""

    @staticmethod
    def get(key):
        """Get a setting value by key."""
        db = get_db()
        row = db.execute(
            "SELECT value FROM app_settings WHERE key = ?", (key,)
        ).fetchone()
        if row:
            try:
                return json.loads(row['value'])
            except (json.JSONDecodeError, TypeError):
                return row['value']
        return None

    @staticmethod
    def set(key, value):
        """Set a setting value."""
        db = get_db()
        json_value = json.dumps(value)
        db.execute(
            """INSERT INTO app_settings (key, value, updated_at)
               VALUES (?, ?, datetime('now'))
               ON CONFLICT(key) DO UPDATE SET value = ?, updated_at = datetime('now')""",
            (key, json_value, json_value)
        )
        db.commit()

    @staticmethod
    def get_all():
        """Get all settings as a dictionary."""
        db = get_db()
        rows = db.execute("SELECT key, value FROM app_settings").fetchall()
        result = {}
        for row in rows:
            try:
                result[row['key']] = json.loads(row['value'])
            except (json.JSONDecodeError, TypeError):
                result[row['key']] = row['value']
        return result

    @staticmethod
    def update_many(settings_dict):
        """Update multiple settings at once."""
        db = get_db()
        for key, value in settings_dict.items():
            json_value = json.dumps(value)
            db.execute(
                """INSERT INTO app_settings (key, value, updated_at)
                   VALUES (?, ?, datetime('now'))
                   ON CONFLICT(key) DO UPDATE SET value = ?, updated_at = datetime('now')""",
                (key, json_value, json_value)
            )
        db.commit()
        return True


# ================================================================
# TEMPLATE MODEL
# ================================================================

class TemplateModel:
    """CRUD operations for the attachment_templates table."""

    @staticmethod
    def list_all(category=None, user_email=None):
        """List all templates, optionally filtered by category and user_email. Defaults first."""
        db = get_db()
        query = "SELECT * FROM attachment_templates"
        conditions = []
        params = []
        
        if category:
            conditions.append("category = ?")
            params.append(category)
        if user_email:
            conditions.append("(user_email = ? OR user_email = '' OR user_email IS NULL OR is_default = 1)")
            params.append(user_email)
            
        if conditions:
            query += " WHERE " + " AND ".join(conditions)
        
        if category:
            query += " ORDER BY is_default DESC, name ASC"
        else:
            query += " ORDER BY category ASC, is_default DESC, name ASC"
            
        rows = db.execute(query, params).fetchall()
        return _rows_to_list(rows)

    @staticmethod
    def get(template_id):
        """Get a single template by ID."""
        db = get_db()
        row = db.execute(
            "SELECT * FROM attachment_templates WHERE template_id = ?", (template_id,)
        ).fetchone()
        return _row_to_dict(row)

    @staticmethod
    def create(name, user_email='', category='initial', description='',
               email_subject='', email_body='',
               header_title='Balance Confirmation Request',
               body_template='',
               pdf_attachment_name='Balance_Confirmation_{{party_name}}'):
        """Create a new user template."""
        db = get_db()
        template_id = _generate_id()
        now = _now()
        db.execute(
            """INSERT INTO attachment_templates
               (template_id, category, name, description, email_subject, email_body,
                header_title, body_template, pdf_attachment_name, user_email, is_default, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)""",
            (template_id, category, name, description, email_subject, email_body,
             header_title, body_template, pdf_attachment_name, user_email or '', now, now)
        )
        db.commit()
        logger.info(f"Created template: {template_id} ({name}) for user {user_email or 'global'}")
        return template_id

    @staticmethod
    def update(template_id, user_email=None, **kwargs):
        """
        Update template fields. 
        If user_email is provided and we are trying to update a DEFAULT template 
        (one where is_default=1 or user_email is empty/global), we FORK it 
        by creating a new row for this user instead of overwriting the original.
        """
        if not kwargs:
            return template_id

        db = get_db()
        # 1. Check if this is a default template or belongs to someone else
        current = TemplateModel.get(template_id)
        if not current:
            raise ValueError("Template not found")

        # fork logic: if trying to update a default template or someone else's, CREATE a new one
        is_global = bool(current.get('is_default')) or not current.get('user_email')
        is_other_user = user_email and current.get('user_email') and current.get('user_email') != user_email

        if (is_global or is_other_user) and user_email:
            logger.info(f"Forking template {template_id} for user {user_email}")
            new_data = {**current, **kwargs}
            # Remove keys that shouldn't be duplicated or are handled by create()
            for k in ('template_id', 'is_default', 'created_at', 'updated_at', 'user_email'):
                new_data.pop(k, None)
            
            return TemplateModel.create(user_email=user_email, **new_data)

        # 2. Regular update for own template
        kwargs['updated_at'] = _now()
        set_clause = ', '.join(f"{k} = ?" for k in kwargs.keys())
        values = list(kwargs.values()) + [template_id]
        
        db.execute(
            f"UPDATE attachment_templates SET {set_clause} WHERE template_id = ?",
            values
        )
        db.commit()
        logger.info(f"Updated template: {template_id}")
        return template_id

    @staticmethod
    def delete(template_id):
        """Delete a user-created template (cannot delete defaults)."""
        db = get_db()
        # Prevent deleting defaults
        tpl = TemplateModel.get(template_id)
        if not tpl:
            return False
        if tpl.get('is_default'):
            raise ValueError("Cannot delete a default template")
        db.execute(
            "DELETE FROM attachment_templates WHERE template_id = ?",
            (template_id,)
        )
        db.commit()
        logger.info(f"Deleted template: {template_id}")
        return True

    @staticmethod
    def reset_default(template_id):
        """Reset a default template to its original seeded values."""
        tpl = TemplateModel.get(template_id)
        if not tpl:
            raise ValueError("Template not found")
        if not tpl.get('is_default'):
            raise ValueError("Only default templates can be reset")

        # Original seeded values lookup
        _DEFAULTS = {
            'initial_audit': {
                'name': 'Audit Confirmation',
                'description': 'Formal tone for CAs performing statutory audits',
                'category': 'initial',
                'email_subject': 'Independent Balance Confirmation as at {{balance_date}} \u2013 {{client_name}}',
                'email_body': 'Dear Sir/Madam,\n\nWe are currently engaged in the audit of the financial statements of {{client_name}} for the financial year ended {{financial_year}}.\n\nAs part of our audit procedures, we are conducting an independent verification of balances outstanding as at {{balance_date}}.\n\nAccording to the records made available to us by the management of {{client_name}}, the balance outstanding in your account as at the above date is reflected in the enclosed Balance Confirmation Statement.\n\nFor your reference and necessary action, we have attached:\n1. Authorization Letter issued by {{client_name}} authorizing us to obtain this confirmation\n2. Balance Confirmation Letter stating the balance as per the books of {{client_name}}\n\nYou are kindly requested to:\n\u2022 Review the enclosed statement carefully\n\u2022 Confirm the balance by signing and stamping the Balance Confirmation Letter\n\u2022 Return the duly signed copy directly to us at {{auditor_email}}\n\nIn case the balance does not agree with your records, we request you to indicate the balance as per your books along with supporting reconciliation details.\n\nThis confirmation is requested solely for audit purposes and does not constitute a demand for payment or an acknowledgment of liability.\n\nWe shall appreciate your prompt response to facilitate timely completion of the audit process.\n\nThanking you for your cooperation.\n\nYours faithfully,\nFor and on behalf of\n{{audit_firm_name}}\nChartered Accountants\n\n{{auditor_name}}\nPartner\nEmail: {{auditor_email}}',
                'header_title': 'Balance Confirmation Request',
                'body_template': 'Dear Sir/Madam,\n\nWe are conducting an audit of the financial statements of {{client_name}} for the financial year ended {{financial_year}}. As part of our audit procedures, we seek your independent confirmation of the balance outstanding in your account as at {{balance_date}}.\n\nAs per the books of account of {{client_name}}, the position of your account as at the above date is as follows:',
            },
            'initial_business': {
                'name': 'Business Confirmation',
                'description': 'Professional tone for finance teams and companies',
                'category': 'initial',
                'email_subject': 'Balance Verification Request – {{client_name}}',
                'email_body': 'Dear Sir/Madam,\n\nAs part of our periodic balance reconciliation process for the period ending {{confirmation_date}}, we request you to kindly verify the balance outstanding in your account with {{client_name}} as on the above date.\n\nThe Balance Verification Statement is attached for your review.\n\nKindly review the enclosed statement and return a signed copy to us. In case of any discrepancy, please provide details of the difference to facilitate reconciliation.\n\nYour prompt response will be highly appreciated.\n\nThanking you for your cooperation.\n\nRegards,\n{{contact_person}}\n{{organization_name}}',
                'header_title': 'BALANCE VERIFICATION',
                'body_template': 'Dear Sir/Madam,\n\nIn order to ensure the accuracy of our records, we are conducting a periodic reconciliation of our accounts. We request you to kindly verify the balance standing in your account with {{client_name}} as on {{confirmation_date}}.\n\nAccording to our books of account, the position of your account as at the above date is as follows:',
            },
            'reminder_first': {
                'name': '1st Reminder',
                'description': 'Polite follow-up for non-responses',
                'category': 'reminder',
                'email_subject': 'Reminder: Balance Confirmation — {{client_name}}',
                'email_body': 'Dear Sir/Madam,\n\nThis is a gentle reminder regarding the balance confirmation shared earlier. We have not yet received your response.\n\nKindly review the same and confirm at your earliest convenience. In case of any discrepancy, please let us know the details for reconciliation.\n\nWe appreciate your prompt attention to this matter.\n\nRegards,\n{{contact_person}}',
                'header_title': '',
                'body_template': '',
            },
            'reminder_second': {
                'name': '2nd Reminder',
                'description': 'Firmer follow-up with urgency',
                'category': 'reminder',
                'email_subject': '2nd Reminder: Balance Confirmation — {{client_name}}',
                'email_body': 'Dear Sir/Madam,\n\nThis is a second reminder regarding the balance confirmation shared earlier. We have not yet received your response.\n\nKindly review the same and confirm at your earliest convenience. In case of any discrepancy, please let us know the details for reconciliation.\n\nWe appreciate your prompt attention to this matter.\n\nRegards,\n{{contact_person}}',
                'header_title': '',
                'body_template': '',
            },
            'reminder_final': {
                'name': 'Final Reminder',
                'description': 'Strong deadline-based final notice',
                'category': 'reminder',
                'email_subject': 'Final Reminder: Balance Confirmation — {{client_name}}',
                'email_body': 'Dear Sir/Madam,\n\nThis is a final reminder regarding the balance confirmation shared earlier. We have not yet received your response.\n\nKindly review the same and confirm at your earliest convenience. In case of any discrepancy, please let us know the details for reconciliation.\n\nWe appreciate your prompt attention to this matter.\n\nRegards,\n{{contact_person}}',
                'header_title': '',
                'body_template': '',
            },
        }

        defaults = _DEFAULTS.get(template_id)
        if not defaults:
            raise ValueError(f"No default data found for template: {template_id}")

        # Reset content fields + section defaults (must match pdf_generator.py defaults exactly)
        reset_data = {
            **defaults,
            'balance_section_title':  f'Balance as per Books of {{client_name}}',
            'response_section_title': 'CONFIRMATION',
            'response_instruction':   'Dear Sir/Madam,\n\nWe have examined the above statement of account relating to {{client_name}} as at {{balance_date}} and confirm as follows:',
            'response_closing':       'Kindly confirm the above balance by completing the confirmation below and returning this document duly signed to us.',
            'confirm_text':           'The balance stated above is correct as per our books of account.',
            'disagree_text':          'The balance stated above does not agree with our books.',
            'show_balance_section':   1,
            'show_response_section':  1,
            'show_signature_section': 1,
            'signature_labels':       'Authorized Signatory|Name|Designation|Date|Company Seal',
            'footer_note':            'This letter is issued for balance confirmation purposes only. Please return the duly signed confirmation slip directly to the sender.',
            'pdf_attachment_name':    'Balance_Confirmation_{{party_name}}',
        }

        TemplateModel.update(template_id, **reset_data)
        logger.info(f"Reset default template to original: {template_id}")
        return True


# ================================================================
# USER MODEL
# ================================================================

class UserModel:
    """CRUD for the users table (email-as-login accounts)."""

    @staticmethod
    def get(email: str) -> dict | None:
        """Get a user by email address."""
        db = get_db()
        row = db.execute('SELECT * FROM users WHERE email = ?', (email,)).fetchone()
        return _row_to_dict(row)

    @staticmethod
    def list_all() -> list:
        """List all registered user accounts."""
        db = get_db()
        rows = db.execute('SELECT * FROM users ORDER BY last_login_at DESC').fetchall()
        return _rows_to_list(rows)

    @staticmethod
    def update_settings(email: str, settings_json: str) -> None:
        """Persist the per-user settings JSON blob."""
        db = get_db()
        db.execute(
            "UPDATE users SET settings_json = ?, updated_at = ? WHERE email = ?",
            (settings_json, _now(), email)
        )
        db.commit()

    @staticmethod
    def update_last_login(email: str) -> None:
        """Refresh the last_login_at timestamp."""
        db = get_db()
        db.execute(
            "UPDATE users SET last_login_at = ?, updated_at = ? WHERE email = ?",
            (_now(), _now(), email)
        )
        db.commit()


# ================================================================
# MERGE FIELD MODEL
# ================================================================

class MergeFieldModel:
    """CRUD for custom_merge_fields table."""

    @staticmethod
    def list_all(user_email=None):
        """List all custom merge fields for a user."""
        db = get_db()
        query = "SELECT * FROM custom_merge_fields WHERE (user_email = ? OR user_email = '' OR user_email IS NULL) ORDER BY created_at ASC"
        rows = db.execute(query, (user_email,)).fetchall()
        return _rows_to_list(rows)

    @staticmethod
    def create(field_name, label, user_email='', description='', example='', default_value=''):
        """Create a new custom merge field."""
        db = get_db()
        now = _now()
        db.execute(
            """INSERT INTO custom_merge_fields
               (field_name, label, description, example, default_value, user_email, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (field_name.lower().strip(), label.strip(), description, example, default_value, user_email, now, now)
        )
        db.commit()
        return True

    @staticmethod
    def delete(field_name, user_email=''):
        """Delete a custom merge field."""
        db = get_db()
        db.execute(
            "DELETE FROM custom_merge_fields WHERE field_name = ? AND (user_email = ? OR user_email = '' OR user_email IS NULL)",
            (field_name, user_email)
        )
        db.commit()
        return True
