"""
Party management API routes.
Handles CRUD for individual parties within batches.
"""

import logging
from flask import Blueprint, request, jsonify

from backend.models import PartyModel, EmailLogModel, ActivityLogModel

logger = logging.getLogger(__name__)

party_bp = Blueprint('parties', __name__)


def _success(data=None, status=200):
    return jsonify({'success': True, 'data': data}), status


def _error(message, status=400):
    return jsonify({'success': False, 'error': message}), status


# ── LIST PARTIES BY BATCH ───────────────────────────────────

@party_bp.route('/batch/<batch_id>', methods=['GET'])
def list_parties(batch_id):
    """GET /api/parties/batch/:batch_id — List all parties in a batch."""
    try:
        status_filter = request.args.get('status')
        parties = PartyModel.list_by_batch(batch_id, status=status_filter)
        return _success(parties)
    except Exception as e:
        logger.error(f"Error listing parties for batch {batch_id}: {e}")
        return _error(str(e), 500)


# ── LIST ALL PARTIES (VENDOR MASTER) ────────────────────────

@party_bp.route('/all', methods=['GET'])
def list_all_parties():
    """GET /api/parties/all — List all parties across all batches."""
    try:
        from backend.services.auth import get_current_user
        user = get_current_user()
        user_email = user['email'] if user else None
        
        parties = PartyModel.list_all(user_email=user_email)
        return _success(parties)
    except Exception as e:
        logger.error(f"Error listing all parties: {e}")
        return _error(str(e), 500)


# ── GET SINGLE PARTY ────────────────────────────────────────

@party_bp.route('/<party_id>', methods=['GET'])
def get_party(party_id):
    """GET /api/parties/:id — Get party details with email history."""
    try:
        party = PartyModel.get(party_id)
        if not party:
            return _error('Party not found', 404)

        # Include email history
        email_logs = EmailLogModel.list_by_party(party_id)
        party['email_logs'] = email_logs

        return _success(party)
    except Exception as e:
        logger.error(f"Error getting party {party_id}: {e}")
        return _error(str(e), 500)


# ── CREATE PARTY ────────────────────────────────────────────

@party_bp.route('', methods=['POST'])
def create_party():
    """POST /api/parties — Create a new party."""
    try:
        data = request.get_json()
        if not data:
            return _error('Request body is required')

        if not data.get('batch_id'):
            return _error("'batch_id' is required")
        if not data.get('party_name'):
            return _error("'party_name' is required")

        party_id = PartyModel.create(
            batch_id=data['batch_id'],
            party_name=data['party_name'],
            email=data.get('email'),
            balance_amount=float(data.get('balance_amount', 0)),
            balance_type=data.get('balance_type', 'Dr'),
            gstin=data.get('gstin'),
            pan=data.get('pan'),
            address=data.get('address'),
            email_cc=data.get('email_cc'),
            notes=data.get('notes'),
            custom_fields=data.get('custom_fields'),
        )

        party = PartyModel.get(party_id)
        return _success(party, 201)

    except Exception as e:
        logger.error(f"Error creating party: {e}")
        return _error(str(e), 500)


# ── UPDATE PARTY ────────────────────────────────────────────

@party_bp.route('/<party_id>', methods=['PUT'])
def update_party(party_id):
    """PUT /api/parties/:id — Update party data."""
    try:
        party = PartyModel.get(party_id)
        if not party:
            return _error('Party not found', 404)

        data = request.get_json()
        if not data:
            return _error('Request body is required')

        allowed_fields = [
            'party_name', 'email', 'email_cc', 'balance_amount',
            'balance_type', 'gstin', 'pan', 'address', 'status',
            'notes', 'is_excluded', 'reply_status', 'reply_balance',
            'reply_remarks', 'custom_fields'
        ]
        update_data = {k: v for k, v in data.items() if k in allowed_fields}

        if 'balance_amount' in update_data:
            update_data['balance_amount'] = float(update_data['balance_amount'])

        if update_data:
            # Log status change if applicable
            if 'status' in update_data and update_data['status'] != party['status']:
                ActivityLogModel.log(
                    batch_id=party['batch_id'],
                    party_id=party_id,
                    action='PARTY_STATUS_CHANGED',
                    category='party',
                    details=f'{{"from": "{party["status"]}", "to": "{update_data["status"]}", "manual": true}}',
                    actor='user'
                )

            PartyModel.update(party_id, **update_data)

        party = PartyModel.get(party_id)
        return _success(party)

    except Exception as e:
        logger.error(f"Error updating party {party_id}: {e}")
        return _error(str(e), 500)


# ── DELETE PARTY ────────────────────────────────────────────

@party_bp.route('/<party_id>', methods=['DELETE'])
def delete_party(party_id):
    """DELETE /api/parties/:id — Delete a party."""
    try:
        party = PartyModel.get(party_id)
        if not party:
            return _error('Party not found', 404)

        PartyModel.delete(party_id)
        return _success({'deleted': party_id})

    except Exception as e:
        logger.error(f"Error deleting party {party_id}: {e}")
        return _error(str(e), 500)


# ── BULK UPDATE STATUS ──────────────────────────────────────

@party_bp.route('/bulk-update', methods=['POST'])
def bulk_update_parties():
    """POST /api/parties/bulk-update — Update multiple parties at once."""
    try:
        data = request.get_json()
        if not data:
            return _error('Request body is required')

        party_ids = data.get('party_ids', [])
        updates = data.get('updates', {})

        if not party_ids or not updates:
            return _error('party_ids and updates are required')

        allowed_fields = ['status', 'is_excluded', 'notes']
        filtered_updates = {k: v for k, v in updates.items() if k in allowed_fields}

        count = 0
        for pid in party_ids:
            if PartyModel.update(pid, **filtered_updates):
                count += 1

        return _success({'updated_count': count})

    except Exception as e:
        logger.error(f"Error bulk updating parties: {e}")
        return _error(str(e), 500)
