"""Daily reminders: once a day, tell each person what they have due today and overdue.

A reminder is an ordinary notification (``kind = "reminder"``), so it shows in the bell and goes
out through the same Web Push path as every other alert (``push.py``). This module only decides
*when* one is written. Each pass asks the database who is due (their time has passed today, today
is one of their days, and they haven't had one today), so a PC that was off at 09:00 sends the
reminder as soon as it is back, and a restart never sends one twice.
"""

import asyncio
import logging
from collections.abc import Callable
from datetime import datetime
from pathlib import Path

from . import store
from .config import Settings
from .db import connect
from .events import Hub

log = logging.getLogger(__name__)
TICK_SECONDS = 60


def run_once(conn, now_local: datetime) -> int:
    """Write the reminders that are due at ``now_local`` (firm time); returns how many were written."""
    written = 0
    for person in store.reminders_due(conn, now_local):
        if store.send_reminder(conn, person["id"], now_local):
            written += 1
    return written


def _pass(db_path: Path, settings: Settings, clock: Callable[[], datetime]) -> int:
    """One pass in its own connection; every failure is logged, never raised."""
    try:
        conn = connect(db_path)
        try:
            return run_once(conn, clock().astimezone(settings.tz))
        finally:
            conn.close()
    except Exception:
        log.exception("Reminder pass failed")
        return 0


async def loop(settings: Settings, hub: Hub, clock: Callable[[], datetime]) -> None:
    """Check every minute, starting now, and wake the push loop when a reminder was written."""
    while True:
        if await asyncio.to_thread(_pass, settings.db_path, settings, clock):
            hub.publish("notifications")
        await asyncio.sleep(TICK_SECONDS)
