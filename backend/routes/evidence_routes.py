"""
Audit Evidence Vault API routes.
Browse and manage filed documents in the local evidence folder.
"""

import os
import logging
from pathlib import Path
from flask import Blueprint, jsonify, request, send_file

from backend.models import SettingsModel, AttachmentModel, ActivityLogModel

logger = logging.getLogger(__name__)

evidence_bp = Blueprint('evidence', __name__)


def _success(data=None, status=200):
    return jsonify({'success': True, 'data': data}), status


def _error(message, status=400):
    return jsonify({'success': False, 'error': message}), status


# ── BROWSE EVIDENCE FOLDER ──────────────────────────────────

@evidence_bp.route('/browse', methods=['GET'])
def browse_evidence():
    """GET /api/evidence/browse?path= — Browse the evidence folder tree."""
    try:
        root = SettingsModel.get('evidence_root_path')
        if not root:
            return _error('Evidence vault root path not configured. Set it in Settings.', 400)

        root_path = Path(root)
        if not root_path.exists():
            return _error(f'Evidence folder does not exist: {root}', 400)

        # Get relative sub-path from query param
        sub_path = request.args.get('path', '')
        target_path = root_path / sub_path

        if not target_path.exists():
            return _error(f'Path does not exist: {sub_path}', 404)

        # Security: ensure we're not navigating outside the root
        try:
            target_path.resolve().relative_to(root_path.resolve())
        except ValueError:
            return _error('Access denied: path is outside the evidence vault', 403)

        items = []
        if target_path.is_dir():
            for entry in sorted(target_path.iterdir()):
                item = {
                    'name': entry.name,
                    'type': 'directory' if entry.is_dir() else 'file',
                    'path': str(entry.relative_to(root_path)),
                    'size': entry.stat().st_size if entry.is_file() else None,
                    'modified': entry.stat().st_mtime if entry.exists() else None
                }
                if entry.is_dir():
                    item['children_count'] = len(list(entry.iterdir()))
                items.append(item)

        return _success({
            'current_path': sub_path or '/',
            'root': str(root),
            'items': items
        })

    except Exception as e:
        logger.error(f"Error browsing evidence: {e}")
        return _error(str(e), 500)


# ── DOWNLOAD FILE ───────────────────────────────────────────

@evidence_bp.route('/download', methods=['GET'])
def download_file():
    """GET /api/evidence/download?path= — Download a specific file."""
    try:
        root = SettingsModel.get('evidence_root_path')
        if not root:
            return _error('Evidence vault root path not configured', 400)

        file_path_str = request.args.get('path', '')
        if not file_path_str:
            return _error('File path is required', 400)

        root_path = Path(root)
        file_path = root_path / file_path_str

        # Security check
        try:
            file_path.resolve().relative_to(root_path.resolve())
        except ValueError:
            return _error('Access denied', 403)

        if not file_path.exists() or not file_path.is_file():
            return _error('File not found', 404)

        return send_file(
            str(file_path),
            as_attachment=True,
            download_name=file_path.name
        )

    except Exception as e:
        logger.error(f"Error downloading file: {e}")
        return _error(str(e), 500)


# ── LIST ATTACHMENTS BY BATCH ───────────────────────────────

@evidence_bp.route('/batch/<batch_id>', methods=['GET'])
def list_batch_attachments(batch_id):
    """GET /api/evidence/batch/:id — List all filed documents for a batch."""
    try:
        attachments = AttachmentModel.list_by_batch(batch_id)
        return _success(attachments)
    except Exception as e:
        logger.error(f"Error listing attachments for batch {batch_id}: {e}")
        return _error(str(e), 500)


# ── GET VAULT STATISTICS ────────────────────────────────────

@evidence_bp.route('/stats', methods=['GET'])
def get_vault_stats():
    """GET /api/evidence/stats — Get evidence vault statistics."""
    try:
        root = SettingsModel.get('evidence_root_path')
        if not root:
            return _success({
                'configured': False,
                'total_files': 0,
                'total_size_bytes': 0
            })

        root_path = Path(root)
        if not root_path.exists():
            return _success({
                'configured': True,
                'path': str(root),
                'exists': False,
                'total_files': 0,
                'total_size_bytes': 0
            })

        # Count PDF files
        pdf_files = list(root_path.rglob('*.pdf'))
        total_size = sum(f.stat().st_size for f in pdf_files)
        batch_dirs = [d for d in root_path.iterdir() if d.is_dir()]

        return _success({
            'configured': True,
            'path': str(root),
            'exists': True,
            'total_files': len(pdf_files),
            'total_size_bytes': total_size,
            'total_size_mb': round(total_size / (1024 * 1024), 2),
            'batch_count': len(batch_dirs)
        })

    except Exception as e:
        logger.error(f"Error getting vault stats: {e}")
        return _error(str(e), 500)


# ── OPEN FOLDER IN EXPLORER ─────────────────────────────────

@evidence_bp.route('/open-folder', methods=['POST'])
def open_folder():
    """POST /api/evidence/open-folder — Open evidence root in system file explorer."""
    import os
    import subprocess
    import platform

    try:
        root = SettingsModel.get('evidence_root_path')
        if not root:
            return _error('Evidence root path not configured', 400)

        root_path = Path(root)
        if not root_path.exists():
            return _error('Evidence folder does not exist', 404)

        system = platform.system()
        if system == 'Windows':
            os.startfile(str(root_path))
        elif system == 'Darwin':
            subprocess.Popen(['open', str(root_path)])
        else:
            subprocess.Popen(['xdg-open', str(root_path)])

        return _success({'opened': str(root_path)})

    except Exception as e:
        logger.error(f"Error opening folder: {e}")
        return _error(str(e), 500)
