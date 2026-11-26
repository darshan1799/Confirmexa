"""
IMAP Email Listener — Polls Gmail inbox for reply emails.
Matches replies to sent confirmations using In-Reply-To headers and fallback sender matching.
Detects confirmation/dispute intent from reply body keywords.
"""

import imaplib
import email
import email.header
import re
import logging
from datetime import datetime

from backend.config import Config

logger = logging.getLogger(__name__)

# ── Reply Status Detection Keywords ──────────────────────────
CONFIRMED_KEYWORDS = [
    'confirmed', 'confirm', 'agree', 'agreed', 'correct', 'balance is correct',
    'we confirm', 'i confirm', 'we agree', 'i agree', 'accepted', 'matching',
    'balance confirmed', 'as per our records', 'tally', 'tallied', 'tallying',
    'no discrepancy', 'same as our books',
]

DISPUTED_KEYWORDS = [
    'disputed', 'dispute', 'disagree', 'disagreed', 'incorrect', 'not correct',
    'difference', 'discrepancy', 'does not match', 'do not agree', 'mismatch',
    'not tally', 'not tallying', 'doesn\'t tally', 'difference of',
    'we do not confirm', 'balance not correct', 'our records show',
]


def _decode_header(header_value):
    """Decode email header (handles encoded words)."""
    if not header_value:
        return ''
    decoded = email.header.decode_header(header_value)
    parts = []
    for text, charset in decoded:
        if isinstance(text, bytes):
            parts.append(text.decode(charset or 'utf-8', errors='replace'))
        else:
            parts.append(str(text))
    return ' '.join(parts)


def _extract_email_address(from_header):
    """Extract plain email address from From header."""
    if not from_header:
        return ''
    # Handle "Name <email@example.com>" format
    match = re.search(r'<([^>]+)>', from_header)
    if match:
        return match.group(1).strip().lower()
    # Plain email
    return from_header.strip().lower()


def _get_body_text(msg):
    """Extract plain text body from email message."""
    body = ''
    if msg.is_multipart():
        for part in msg.walk():
            ct = part.get_content_type()
            cd = str(part.get('Content-Disposition', ''))

            if ct == 'text/plain' and 'attachment' not in cd:
                payload = part.get_payload(decode=True)
                if payload:
                    charset = part.get_content_charset() or 'utf-8'
                    body += payload.decode(charset, errors='replace')
    else:
        payload = msg.get_payload(decode=True)
        if payload:
            charset = msg.get_content_charset() or 'utf-8'
            body = payload.decode(charset, errors='replace')

    return body.strip()


def _get_attachments(msg):
    """Extract attachment info from email message."""
    attachments = []
    if not msg.is_multipart():
        return attachments

    for part in msg.walk():
        cd = str(part.get('Content-Disposition', ''))
        if 'attachment' in cd or 'inline' in cd:
            filename = part.get_filename()
            if filename:
                filename = _decode_header(filename)
                attachments.append({
                    'filename': filename,
                    'content_type': part.get_content_type(),
                    'size': len(part.get_payload(decode=True) or b''),
                    'data': part.get_payload(decode=True),
                })

    return attachments


def _strip_quoted_text(body_text):
    """
    Strip quoted / forwarded text from a reply email body.

    Removes:
    - Lines starting with '>' (standard email quoting)
    - Everything after common reply markers like "On ... wrote:", "---",
      "From:", "---------- Forwarded message ----------", etc.

    Returns only the NEW reply content the sender actually typed.
    """
    if not body_text:
        return ''

    lines = body_text.splitlines()
    clean_lines = []

    # Regex patterns for reply/forward markers
    reply_markers = [
        re.compile(r'^on\s+.+wrote\s*:', re.IGNORECASE),            # "On Mon, Jan 1 ... wrote:"
        re.compile(r'^-{3,}', re.IGNORECASE),                       # "---" divider
        re.compile(r'^_{3,}', re.IGNORECASE),                       # "___" divider (Outlook)
        re.compile(r'^from\s*:', re.IGNORECASE),                    # "From:" (Outlook style)
        re.compile(r'^sent\s*:', re.IGNORECASE),                    # "Sent:" (Outlook style)
        re.compile(r'^-+\s*forwarded\s+message', re.IGNORECASE),   # "---------- Forwarded message"
        re.compile(r'^-+\s*original\s+message', re.IGNORECASE),    # "--- Original Message ---"
        re.compile(r'^\*from\s*:', re.IGNORECASE),                  # "*From:*" (bold markdown)
        re.compile(r'^get\s+outlook', re.IGNORECASE),               # "Get Outlook for ..."
    ]

    for line in lines:
        stripped = line.strip()

        # Skip quoted lines (lines starting with >)
        if stripped.startswith('>'):
            continue

        # Stop at reply markers — everything below is the original message
        hit_marker = False
        for pattern in reply_markers:
            if pattern.match(stripped):
                hit_marker = True
                break
        if hit_marker:
            break

        clean_lines.append(line)

    return '\n'.join(clean_lines).strip()


def detect_reply_status(body_text):
    """
    Detect whether a reply indicates confirmation or dispute.

    Strips quoted original email text first to avoid false positives
    from keywords in the original sent template (e.g. "reply with DISPUTED
    and the details of the difference" would otherwise trigger disputed).

    Args:
        body_text: Plain text body of the reply email.

    Returns:
        'confirmed', 'disputed', or 'replied' (ambiguous)
    """
    if not body_text:
        return 'replied'

    # First try to detect from only the NEW reply text (quoted text stripped)
    reply_only = _strip_quoted_text(body_text)

    # If we extracted meaningful reply content, use it; otherwise fall back to full body
    analysis_text = reply_only if reply_only and len(reply_only) >= 3 else body_text

    body_lower = analysis_text.lower()

    # Count keyword matches
    confirmed_hits = sum(1 for kw in CONFIRMED_KEYWORDS if kw in body_lower)
    disputed_hits = sum(1 for kw in DISPUTED_KEYWORDS if kw in body_lower)

    logger.debug(
        f"Reply analysis — text length: {len(analysis_text)}, "
        f"confirmed_hits: {confirmed_hits}, disputed_hits: {disputed_hits}"
    )

    if confirmed_hits > disputed_hits and confirmed_hits > 0:
        return 'confirmed'
    elif disputed_hits > confirmed_hits and disputed_hits > 0:
        return 'disputed'
    elif confirmed_hits == disputed_hits and confirmed_hits > 0:
        return 'replied'  # Ambiguous — needs manual review

    return 'replied'


def connect_imap(settings):
    """
    Connect to Gmail IMAP with SSL.

    Args:
        settings: App settings dict with gmail_address and gmail_app_password.

    Returns:
        imaplib.IMAP4_SSL connection
    """
    imap_host = settings.get('imap_host', Config.IMAP_HOST)
    imap_port = int(settings.get('imap_port', Config.IMAP_PORT))
    email_addr = settings.get('gmail_address', '')
    password = settings.get('gmail_app_password', '')

    if not email_addr or not password:
        raise ValueError("Gmail credentials not configured. Set up in Settings → Email Configuration.")

    conn = imaplib.IMAP4_SSL(imap_host, imap_port, timeout=30)
    conn.login(email_addr, password)
    return conn


def poll_inbox(settings, since_date=None):
    """
    Poll Gmail inbox for new reply emails.

    Args:
        settings: App settings dict
        since_date: Only fetch emails since this date (YYYY-MM-DD) — optional

    Returns:
        list of parsed email dicts with headers, body, and attachments.
    """
    conn = None
    try:
        conn = connect_imap(settings)
        conn.select('INBOX')

        # Build search criteria
        criteria = ['NOT', 'DELETED']
        if since_date:
            # IMAP date format: DD-Mon-YYYY
            d = datetime.strptime(since_date, '%Y-%m-%d')
            imap_date = d.strftime('%d-%b-%Y')
            criteria.extend(['SINCE', imap_date])

        # Search for UNSEEN emails (unread)
        criteria = '(UNSEEN)'
        status, data = conn.search(None, criteria)

        if status != 'OK':
            logger.warning(f"IMAP search failed: {status}")
            return []

        uids = data[0].split()
        logger.info(f"Found {len(uids)} unread emails in inbox")

        emails = []
        for uid in uids:
            status, msg_data = conn.fetch(uid, '(RFC822)')
            if status != 'OK':
                continue

            raw = msg_data[0][1]
            msg = email.message_from_bytes(raw)

            parsed = {
                'uid': uid.decode() if isinstance(uid, bytes) else str(uid),
                'from': _extract_email_address(msg.get('From', '')),
                'from_display': _decode_header(msg.get('From', '')),
                'to': _extract_email_address(msg.get('To', '')),
                'subject': _decode_header(msg.get('Subject', '')),
                'date': msg.get('Date', ''),
                'message_id': msg.get('Message-ID', '').strip(),
                'in_reply_to': msg.get('In-Reply-To', '').strip(),
                'references': msg.get('References', '').strip(),
                'body': _get_body_text(msg),
                'attachments': _get_attachments(msg),
                'has_attachments': len(_get_attachments(msg)) > 0,
            }

            emails.append(parsed)

        return emails

    except imaplib.IMAP4.error as e:
        logger.error(f"IMAP error: {e}")
        raise
    except Exception as e:
        logger.error(f"Error polling inbox: {e}")
        raise
    finally:
        if conn:
            try:
                conn.close()
                conn.logout()
            except Exception:
                pass


def match_reply_to_party(parsed_email, db_conn=None):
    """
    Match an incoming reply email to a party in the database.

    Strategy:
    1. Primary: Match In-Reply-To header → parties.message_id
    2. Fallback: Match sender email → parties.email in active batches

    Args:
        parsed_email: Parsed email dict
        db_conn: Optional database connection (for background use)

    Returns:
        dict with 'party', 'match_type', and 'status' or None
    """
    in_reply_to = parsed_email.get('in_reply_to', '').strip()
    sender_email = parsed_email.get('from', '').strip()
    references = parsed_email.get('references', '').strip()

    # Strategy 1: Match via In-Reply-To → Message-ID
    if in_reply_to:
        if db_conn:
            row = db_conn.execute("""
                SELECT p.* FROM parties p
                JOIN batches b ON p.batch_id = b.batch_id
                WHERE p.message_id = ? AND b.status = 'active'
            """, (in_reply_to,)).fetchone()
            if row:
                party = dict(row)
                status = detect_reply_status(parsed_email.get('body', ''))
                return {'party': party, 'match_type': 'in_reply_to', 'status': status}
        else:
            from backend.models import PartyModel
            party = PartyModel.find_by_message_id(in_reply_to)
            if party:
                status = detect_reply_status(parsed_email.get('body', ''))
                return {'party': party, 'match_type': 'in_reply_to', 'status': status}

    # Also try References header (contains original Message-ID chain)
    if references:
        ref_ids = references.split()
        for ref_id in ref_ids:
            ref_id = ref_id.strip()
            if ref_id:
                if db_conn:
                    row = db_conn.execute("""
                        SELECT p.* FROM parties p
                        JOIN batches b ON p.batch_id = b.batch_id
                        WHERE p.message_id = ? AND b.status = 'active'
                    """, (ref_id,)).fetchone()
                    if row:
                        party = dict(row)
                        status = detect_reply_status(parsed_email.get('body', ''))
                        return {'party': party, 'match_type': 'references', 'status': status}
                else:
                    from backend.models import PartyModel
                    party = PartyModel.find_by_message_id(ref_id)
                    if party:
                        status = detect_reply_status(parsed_email.get('body', ''))
                        return {'party': party, 'match_type': 'references', 'status': status}

    # Strategy 2: Fallback — match by sender email in active batches
    if sender_email:
        if db_conn:
            rows = db_conn.execute("""
                SELECT p.*, b.batch_id
                FROM parties p
                JOIN batches b ON p.batch_id = b.batch_id
                WHERE p.email = ? AND b.status = 'active'
                AND p.status IN ('sent', 'reminder_sent')
            """, (sender_email,)).fetchall()
            matches = [dict(r) for r in rows] if rows else []
        else:
            from backend.models import PartyModel
            matches = PartyModel.find_by_email_and_batch_status(sender_email)

        if len(matches) == 1:
            status = detect_reply_status(parsed_email.get('body', ''))
            return {'party': matches[0], 'match_type': 'email_fallback', 'status': status}
        elif len(matches) > 1:
            # Multiple matches — ambiguous, return first with a flag
            status = detect_reply_status(parsed_email.get('body', ''))
            return {
                'party': matches[0],
                'match_type': 'email_fallback_ambiguous',
                'status': status,
                'all_matches': len(matches),
            }

    return None


def process_inbox(settings, db_conn=None):
    """
    Full polling cycle: poll inbox → match replies → update party statuses.

    This is the main function called by the scheduler.

    Args:
        settings: App settings dict
        db_conn: Database connection for background use

    Returns:
        dict with poll results summary
    """
    result = {
        'total_emails': 0,
        'matched': 0,
        'unmatched': 0,
        'confirmed': 0,
        'disputed': 0,
        'replied': 0,
        'errors': 0,
        'details': [],
    }

    try:
        emails = poll_inbox(settings)
        result['total_emails'] = len(emails)

        if not emails:
            return result

        for parsed in emails:
            try:
                match = match_reply_to_party(parsed, db_conn)

                if match:
                    party = match['party']
                    status = match['status']

                    detail = {
                        'party_id': party['party_id'],
                        'party_name': party.get('party_name', ''),
                        'from': parsed['from'],
                        'subject': parsed['subject'],
                        'match_type': match['match_type'],
                        'detected_status': status,
                        'has_attachments': parsed['has_attachments'],
                    }

                    # Update party status in database
                    now = datetime.now().isoformat()
                    update_data = {
                        'status': status,
                        'reply_date': now,
                        'reply_message_id': parsed.get('message_id', ''),
                    }

                    if db_conn:
                        set_clause = ', '.join(f"{k} = ?" for k in update_data.keys())
                        values = list(update_data.values()) + [party['party_id']]
                        db_conn.execute(
                            f"UPDATE parties SET {set_clause} WHERE party_id = ?",
                            values
                        )
                        db_conn.commit()
                    else:
                        from backend.models import PartyModel
                        PartyModel.update(party['party_id'], **update_data)

                    # Log the email
                    if db_conn:
                        import uuid
                        log_id = str(uuid.uuid4())
                        db_conn.execute("""
                            INSERT INTO email_logs
                            (log_id, party_id, batch_id, direction, email_type,
                             from_email, to_email, subject, body_preview,
                             message_id, in_reply_to, has_attachments,
                             attachment_count, status, created_at)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """, (log_id, party['party_id'], party['batch_id'],
                              'inbound', 'reply',
                              parsed['from'], parsed['to'],
                              parsed['subject'], parsed['body'][:500],
                              parsed.get('message_id', ''),
                              parsed.get('in_reply_to', ''),
                              1 if parsed['has_attachments'] else 0,
                              len(parsed.get('attachments', [])),
                              'received', datetime.now().isoformat()))
                        db_conn.commit()
                    else:
                        from backend.models import EmailLogModel
                        EmailLogModel.create(
                            party_id=party['party_id'],
                            batch_id=party['batch_id'],
                            direction='inbound',
                            email_type='reply',
                            from_email=parsed['from'],
                            to_email=parsed['to'],
                            subject=parsed['subject'],
                            body_preview=parsed['body'][:500],
                            message_id=parsed.get('message_id', ''),
                            has_attachments=parsed['has_attachments'],
                            attachment_count=len(parsed.get('attachments', [])),
                            status='received'
                        )

                    # Log activity
                    if db_conn:
                        import json as _json
                        db_conn.execute("""
                            INSERT INTO activity_log
                            (batch_id, party_id, action, category, details, actor, created_at)
                            VALUES (?, ?, ?, ?, ?, ?, ?)
                        """, (party['batch_id'], party['party_id'],
                              'REPLY_RECEIVED', 'email',
                              _json.dumps({
                                  'from': parsed['from'],
                                  'status': status,
                                  'match_type': match['match_type'],
                                  'has_attachments': parsed['has_attachments'],
                              }),
                              'listener', datetime.now().isoformat()))
                        db_conn.commit()
                    else:
                        import json
                        from backend.models import ActivityLogModel
                        ActivityLogModel.log(
                            batch_id=party['batch_id'],
                            party_id=party['party_id'],
                            action='REPLY_RECEIVED',
                            category='email',
                            details=json.dumps({
                                'from': parsed['from'],
                                'status': status,
                                'match_type': match['match_type'],
                                'has_attachments': parsed['has_attachments'],
                            }),
                            actor='listener'
                        )

                    result['matched'] += 1
                    if status == 'confirmed':
                        result['confirmed'] += 1
                    elif status == 'disputed':
                        result['disputed'] += 1
                    else:
                        result['replied'] += 1
                    result['details'].append(detail)

                else:
                    result['unmatched'] += 1
                    result['details'].append({
                        'from': parsed['from'],
                        'subject': parsed['subject'],
                        'match_type': 'unmatched',
                    })

            except Exception as e:
                result['errors'] += 1
                logger.error(f"Error processing email from {parsed.get('from', '?')}: {e}")

    except Exception as e:
        logger.error(f"Process inbox error: {e}")
        raise

    return result


def test_imap_connection(settings):
    """Test IMAP connection with provided credentials."""
    try:
        conn = connect_imap(settings)
        status, mailboxes = conn.list()
        conn.logout()

        return {
            'success': True,
            'message': f"IMAP connected successfully. Found {len(mailboxes)} mailboxes."
        }
    except imaplib.IMAP4.error as e:
        return {'success': False, 'message': f"IMAP auth error: {str(e)}"}
    except Exception as e:
        return {'success': False, 'message': f"IMAP connection error: {str(e)}"}
