"""
Configuration management for the Balance Confirmation Tool.
Handles application paths, defaults, and runtime configuration.
"""

import os
import json
import logging
from pathlib import Path

logger = logging.getLogger(__name__)


class Config:
    """Central configuration for the application."""

    # --- Paths ---
    BASE_DIR = Path(__file__).parent.parent.resolve()
    BACKEND_DIR = Path(__file__).parent.resolve()
    DATA_DIR = BACKEND_DIR / 'data'
    TEMPLATES_DIR = BACKEND_DIR / 'templates'
    FRONTEND_DIR = BASE_DIR / 'frontend'
    DB_PATH = DATA_DIR / 'balance_confirmation.db'
    CONFIG_ENC_PATH = DATA_DIR / 'config.enc'
    ENCRYPTION_KEY_PATH = DATA_DIR / '.key'
    BACKUP_DIR = DATA_DIR / 'backups'

    # --- Flask ---
    HOST = '127.0.0.1'
    PORT = 5000
    DEBUG = False

    # --- Email Defaults ---
    SMTP_HOST = 'smtp.gmail.com'
    SMTP_PORT = 587
    IMAP_HOST = 'imap.gmail.com'
    IMAP_PORT = 993

    # --- Sending ---
    SEND_DELAY_SECONDS = 3
    MAX_RETRIES = 3

    # --- Listener ---
    POLLING_INTERVAL_MINUTES = 5
    AUTO_START_LISTENER = False

    # --- Reminders ---
    MAX_REMINDERS = 3
    REMINDER_DAY_1 = 7
    REMINDER_DAY_2 = 14
    REMINDER_DAY_3 = 21

    @classmethod
    def ensure_directories(cls):
        """Create all required directories if they don't exist."""
        dirs = [cls.DATA_DIR, cls.TEMPLATES_DIR, cls.BACKUP_DIR]
        for d in dirs:
            d.mkdir(parents=True, exist_ok=True)
            logger.info(f"Ensured directory: {d}")

    @classmethod
    def get_evidence_root(cls):
        """Get the evidence vault root path from app settings."""
        from backend.database import get_db
        db = get_db()
        cursor = db.execute(
            "SELECT value FROM app_settings WHERE key = 'evidence_root_path'"
        )
        row = cursor.fetchone()
        if row and row['value']:
            path = json.loads(row['value'])
            if path:
                return Path(path)
        return None

    @classmethod
    def to_dict(cls):
        """Return configuration as a dictionary (non-sensitive values only)."""
        return {
            'host': cls.HOST,
            'port': cls.PORT,
            'smtp_host': cls.SMTP_HOST,
            'smtp_port': cls.SMTP_PORT,
            'imap_host': cls.IMAP_HOST,
            'imap_port': cls.IMAP_PORT,
            'send_delay_seconds': cls.SEND_DELAY_SECONDS,
            'max_retries': cls.MAX_RETRIES,
            'polling_interval_minutes': cls.POLLING_INTERVAL_MINUTES,
            'max_reminders': cls.MAX_REMINDERS,
            'reminder_days': [cls.REMINDER_DAY_1, cls.REMINDER_DAY_2, cls.REMINDER_DAY_3],
        }
