"""
Evidence Manager — Manage the local audit evidence folder structure.
Creates and organizes the evidence vault hierarchy for each batch.
"""

import os
import shutil
import logging
from pathlib import Path
from datetime import datetime

from backend.config import Config

logger = logging.getLogger(__name__)

# Standard subfolder structure under each batch
BATCH_FOLDERS = [
    'Sent',           # Original confirmation PDFs sent
    'Confirmed',      # Reply PDFs from confirmed parties
    'Disputed',       # Reply PDFs from disputed parties
    'Pending',        # No reply yet (auto-populated during reminders)
    'Attachments',    # Other attachments received
]


def get_evidence_root():
    """
    Get the evidence vault root path.
    Falls back to a default under the data directory.
    """
    try:
        root = Config.get_evidence_root()
        if root:
            return root
    except Exception:
        pass

    # Fallback: use data/evidence
    return Config.DATA_DIR / 'evidence'


def ensure_evidence_root():
    """Create the evidence root directory if it does not exist."""
    root = get_evidence_root()
    root.mkdir(parents=True, exist_ok=True)
    logger.info(f"Evidence root: {root}")
    return root


def create_batch_folders(batch_id, client_name):
    """
    Create the full folder structure for a batch.

    Structure:
        {evidence_root}/{client_name}/{batch_id}/
            Sent/
            Confirmed/
            Disputed/
            Pending/
            Attachments/

    Args:
        batch_id: The batch ID (e.g., 'BC-2026-001')
        client_name: Client name for top-level grouping

    Returns:
        Path to the batch folder.
    """
    root = ensure_evidence_root()

    # Sanitize folder names
    safe_client = _safe_folder_name(client_name)
    safe_batch = _safe_folder_name(batch_id)

    batch_dir = root / safe_client / safe_batch

    for folder in BATCH_FOLDERS:
        folder_path = batch_dir / folder
        folder_path.mkdir(parents=True, exist_ok=True)
        logger.debug(f"Created folder: {folder_path}")

    logger.info(f"Created evidence structure: {batch_dir}")
    return batch_dir


def get_batch_folder(batch_id, client_name):
    """Get the path to a batch's evidence folder (creates if needed)."""
    return create_batch_folders(batch_id, client_name)


def get_status_folder(batch_id, client_name, status):
    """
    Get the evidence subfolder path for a given status.

    Args:
        batch_id: Batch ID
        client_name: Client name
        status: Party status ('sent', 'confirmed', 'disputed', 'pending')

    Returns:
        Path to the status subfolder.
    """
    batch_dir = get_batch_folder(batch_id, client_name)

    # Map party status to folder name
    folder_map = {
        'not_sent':       'Pending',
        'sent':           'Sent',
        'confirmed':      'Confirmed',
        'disputed':       'Disputed',
        'pending':        'Pending',
        'reminder_sent':  'Pending',
        'replied':        'Attachments',
        'send_failed':    'Pending',
    }

    folder_name = folder_map.get(status, 'Attachments')
    status_dir = batch_dir / folder_name
    status_dir.mkdir(parents=True, exist_ok=True)
    return status_dir


def file_pdf(source_path, batch_id, client_name, party_name, status, direction='sent'):
    """
    Copy/move a PDF to the correct evidence folder with standardized naming.

    Args:
        source_path: Path to the source PDF file
        batch_id: Batch ID
        client_name: Client name
        party_name: Party name
        status: Party status
        direction: 'sent' or 'received'

    Returns:
        Path to the filed PDF.
    """
    source_path = Path(source_path)
    if not source_path.exists():
        raise FileNotFoundError(f"Source file not found: {source_path}")

    dest_dir = get_status_folder(batch_id, client_name, status)

    # Standardized filename
    safe_party = _safe_folder_name(party_name)[:40]
    date_str = datetime.now().strftime('%Y%m%d')
    ext = source_path.suffix or '.pdf'

    filename = f"{batch_id}_{safe_party}_{status}_{date_str}{ext}"

    # Handle duplicates with version suffix
    dest_path = dest_dir / filename
    version = 1
    while dest_path.exists():
        version += 1
        filename = f"{batch_id}_{safe_party}_{status}_{date_str}_v{version}{ext}"
        dest_path = dest_dir / filename

    # Copy (not move) to preserve the original
    shutil.copy2(str(source_path), str(dest_path))
    logger.info(f"Filed PDF: {dest_path}")
    return dest_path


def move_pdf_on_status_change(batch_id, client_name, party_name, old_status, new_status):
    """
    Move a party's PDF to a different folder when their status changes.
    Finds the most recent PDF in the old folder and moves it.

    Returns:
        New path, or None if no file was found.
    """
    old_dir = get_status_folder(batch_id, client_name, old_status)
    new_dir = get_status_folder(batch_id, client_name, new_status)

    if old_dir == new_dir:
        return None

    safe_party = _safe_folder_name(party_name)[:40]

    # Find files matching the party
    matches = []
    for f in old_dir.iterdir():
        if f.is_file() and safe_party.lower() in f.name.lower():
            matches.append(f)

    if not matches:
        logger.debug(f"No PDFs found for {party_name} in {old_dir}")
        return None

    # Move the most recent one
    matches.sort(key=lambda f: f.stat().st_mtime, reverse=True)
    source = matches[0]
    dest = new_dir / source.name

    shutil.move(str(source), str(dest))
    logger.info(f"Moved PDF: {source.name} from {old_status} → {new_status}")
    return dest


def get_vault_stats():
    """
    Get statistics about the evidence vault.

    Returns:
        dict with total_files, total_size_mb, batch_count, etc.
    """
    root = get_evidence_root()

    if not root.exists():
        return {
            'configured': False,
            'exists': False,
            'path': str(root),
            'total_files': 0,
            'total_size_mb': 0,
            'batch_count': 0,
        }

    total_files = 0
    total_size = 0
    batch_count = 0

    for client_dir in root.iterdir():
        if client_dir.is_dir():
            for batch_dir in client_dir.iterdir():
                if batch_dir.is_dir():
                    batch_count += 1
                    for root_path, dirs, files in os.walk(str(batch_dir)):
                        for f in files:
                            total_files += 1
                            total_size += os.path.getsize(os.path.join(root_path, f))

    return {
        'configured': True,
        'exists': True,
        'path': str(root),
        'total_files': total_files,
        'total_size_mb': round(total_size / (1024 * 1024), 2),
        'batch_count': batch_count,
    }


def _safe_folder_name(name):
    """Sanitize a string for use as a folder name."""
    if not name:
        return 'Unknown'
    # Remove/replace invalid characters
    safe = "".join(c for c in name if c.isalnum() or c in ' _-.()')
    return safe.strip() or 'Unknown'
