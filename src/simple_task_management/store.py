"""Data access for tasks, assignees, updates and people.

Every write that changes a task also records an ``event`` row in that task's updates thread,
inside the same transaction, so the history can never disagree with the task itself. The same
transaction also tells the task's other assignees (see "notifications" below).
"""

import re
import sqlite3
from collections import defaultdict
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from . import auth, dates
from .db import now_iso
from .recurrence import REPEAT_LABELS, REPEATS, next_due

STATUSES = ("todo", "doing", "done")
STATUS_LABELS = {"todo": "To do", "doing": "Doing", "done": "Done"}
MAX_TITLE = 200
MAX_TEXT = 5000
NOTIFICATION_KEEP_DAYS = 30
# What a person can subscribe to: kind -> (short label, what it covers). Order is display order.
NOTIFICATION_KINDS = {
    "assigned": ("I'm assigned to a task", "A new task is given to me, or I'm added to one."),
    "changed": (
        "A task I'm on is edited",
        "The title, notes, due date or repeat changes, or someone else is added to it or taken off.",
    ),
    "moved": ("A task I'm on moves", "It goes to another column or is marked Done."),
    "comment": ("Someone comments", "A new comment on a task I'm on."),
    "mentioned": (
        "Someone mentions me",
        "Someone writes @me in a note or a comment, even on a task I'm not on.",
    ),
    "referenced": (
        "Another task refers to one of mine",
        "A note or comment elsewhere mentions a task I'm on, like #12.",
    ),
    "removed": ("I'm removed from a task", "Someone takes me off a task."),
    "deleted": ("A task I'm on is deleted", "A task I was on is removed."),
}
# How a kind reaches a person, named for what happens: "alert" = in the bell and an alert (a
# system notification on devices with push turned on, otherwise a message on the page); "inbox" = in the bell only; "off" = not at all. "alert" is the default.
NOTIFICATION_MODES = {
    "alert": "Alert and bell",
    "inbox": "Bell only",
    "off": "Nothing",
}
# Notifications that change a deadline or a person's work: the page keeps their message on screen
# until it is dismissed, instead of letting it fade.
STICKY_KINDS = ("assigned", "removed", "deleted", "mentioned")
PUSH_MAX_AGE_MINUTES = 10  # a notification older than this is never pushed (stale news)
USERNAME_RE = re.compile(r"^[a-z0-9._-]{2,32}$")


class UserError(Exception):
    """A problem with the user's input; its message is shown to them as-is."""


# ---------------------------------------------------------------- validation


def clean_title(title: str) -> str:
    """Trim and validate a task title."""
    title = " ".join(title.split())
    if not title:
        raise UserError("A task needs a title.")
    if len(title) > MAX_TITLE:
        raise UserError(f"Titles can be at most {MAX_TITLE} characters.")
    return title


def clean_text(text: str, what: str, *, required: bool = False) -> str:
    """Trim and length-check free text such as notes and comments."""
    text = text.strip()
    if required and not text:
        raise UserError(f"{what} can't be empty.")
    if len(text) > MAX_TEXT:
        raise UserError(f"{what} can be at most {MAX_TEXT} characters.")
    return text


def parse_due(value: str) -> date:
    """Parse a ``YYYY-MM-DD`` due date from a form field."""
    try:
        return date.fromisoformat(value)
    except (TypeError, ValueError):
        raise UserError("Please pick a valid due date.") from None


def check_repeat(value: str) -> str:
    """Validate a repeat setting."""
    if value not in REPEATS:
        raise UserError("Unknown repeat setting.")
    return value


def check_status(value: str) -> str:
    """Validate a status value."""
    if value not in STATUSES:
        raise UserError("Unknown status.")
    return value


# ---------------------------------------------------------------- people


def active_people(conn: sqlite3.Connection) -> list[sqlite3.Row]:
    """All active users, alphabetically."""
    return conn.execute(
        "SELECT * FROM users WHERE is_active = 1 ORDER BY name COLLATE NOCASE"
    ).fetchall()


def get_user(conn: sqlite3.Connection, user_id: int) -> sqlite3.Row | None:
    """Look up any user (active or not) by id."""
    return conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()


def user_by_username(conn: sqlite3.Connection, username: str) -> sqlite3.Row | None:
    """Look up an active user by username (case-insensitive)."""
    return conn.execute(
        "SELECT * FROM users WHERE username = ? AND is_active = 1", (username.strip(),)
    ).fetchone()


def create_user(
    conn: sqlite3.Connection,
    name: str,
    username: str,
    password: str,
    *,
    is_admin: bool = False,
    must_change_password: bool = True,
) -> int:
    """Insert a user and return their id."""
    name = " ".join(name.split())
    username = username.strip().lower()
    if not name or len(name) > 60:
        raise UserError("Please enter a name (up to 60 characters).")
    if not USERNAME_RE.match(username):
        raise UserError("Usernames are 2-32 characters: lowercase letters, digits, . _ or -.")
    existing = conn.execute(
        "SELECT id, is_active FROM users WHERE username = ?", (username,)
    ).fetchone()
    if existing and existing["is_active"]:
        raise UserError(f"The username “{username}” is already taken.")
    if existing:
        # Someone removed earlier is coming back: restore their account (and history).
        with conn:
            conn.execute(
                """UPDATE users SET name = ?, password_hash = ?, is_admin = ?, is_active = 1,
                                    must_change_password = ? WHERE id = ?""",
                (
                    name,
                    auth.hash_password(password),
                    int(is_admin),
                    int(must_change_password),
                    existing["id"],
                ),
            )
        return existing["id"]
    with conn:
        cur = conn.execute(
            """INSERT INTO users (name, username, password_hash, is_admin, must_change_password,
                                  created_at) VALUES (?, ?, ?, ?, ?, ?)""",
            (
                name,
                username,
                auth.hash_password(password),
                int(is_admin),
                int(must_change_password),
                now_iso(),
            ),
        )
    return cur.lastrowid


def set_password(
    conn: sqlite3.Connection, user_id: int, password: str, *, must_change: bool = False
) -> None:
    """Replace a user's password; a temporary one forces a change at next sign-in."""
    if len(password) < auth.MIN_PASSWORD_LENGTH:
        raise UserError(f"Passwords need at least {auth.MIN_PASSWORD_LENGTH} characters.")
    with conn:
        conn.execute(
            "UPDATE users SET password_hash = ?, must_change_password = ? WHERE id = ?",
            (auth.hash_password(password), int(must_change), user_id),
        )


def reset_password(conn: sqlite3.Connection, user_id: int) -> str:
    """Give a user a new temporary password, sign them out everywhere, and return it."""
    password = auth.temp_password()
    set_password(conn, user_id, password, must_change=True)
    with conn:
        conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
    return password


def set_theme(conn: sqlite3.Connection, user_id: int, theme: str) -> None:
    """Save a user's theme choice."""
    if theme not in ("system", "light", "dark"):
        raise UserError("Unknown theme.")
    with conn:
        conn.execute("UPDATE users SET theme = ? WHERE id = ?", (theme, user_id))


def _active_admin_count(conn: sqlite3.Connection) -> int:
    """Number of active admins."""
    return conn.execute(
        "SELECT COUNT(*) FROM users WHERE is_admin = 1 AND is_active = 1"
    ).fetchone()[0]


def set_admin(conn: sqlite3.Connection, user_id: int, is_admin: bool) -> None:
    """Grant or revoke admin, refusing to remove the last active admin."""
    target = get_user(conn, user_id)
    if not target or not target["is_active"]:
        raise UserError("That person no longer exists.")
    if not is_admin and target["is_admin"] and _active_admin_count(conn) <= 1:
        raise UserError("There must always be at least one admin.")
    with conn:
        conn.execute("UPDATE users SET is_admin = ? WHERE id = ?", (int(is_admin), user_id))


def remove_person(conn: sqlite3.Connection, actor: sqlite3.Row, user_id: int) -> None:
    """Deactivate a user, sign them out, and take them off every open task."""
    target = get_user(conn, user_id)
    if not target or not target["is_active"]:
        raise UserError("That person has already been removed.")
    if target["id"] == actor["id"]:
        raise UserError("You can't remove yourself.")
    if target["is_admin"] and _active_admin_count(conn) <= 1:
        raise UserError("There must always be at least one admin.")
    now = now_iso()
    with conn:
        open_ids = [
            r[0]
            for r in conn.execute(
                """SELECT a.task_id FROM task_assignees a JOIN tasks t ON t.id = a.task_id
                   WHERE a.user_id = ? AND t.status != 'done'""",
                (user_id,),
            )
        ]
        conn.execute("UPDATE users SET is_active = 0 WHERE id = ?", (user_id,))
        conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
        conn.execute("DELETE FROM push_subscriptions WHERE user_id = ?", (user_id,))
        for task_id in open_ids:
            conn.execute(
                "DELETE FROM task_assignees WHERE task_id = ? AND user_id = ?", (task_id, user_id)
            )
            _event(
                conn, task_id, actor["id"], f"removed {target['name']} (no longer on the team)", now
            )


# ---------------------------------------------------------------- reading tasks


def _who_clause(who: str, me: int) -> tuple[str, list]:
    """SQL fragment and params for the board's "Showing" filter."""
    if who == "all":
        return "", []
    if who == "none":
        return "AND NOT EXISTS (SELECT 1 FROM task_assignees a WHERE a.task_id = t.id)", []
    try:
        user_id = me if who == "me" else int(who)
    except ValueError:
        user_id = me
    return (
        "AND EXISTS (SELECT 1 FROM task_assignees a WHERE a.task_id = t.id AND a.user_id = ?)",
        [user_id],
    )


def assignees_for(conn: sqlite3.Connection, task_ids: list[int]) -> dict[int, list[sqlite3.Row]]:
    """Map task id -> its assignees (id, name), ordered by name."""
    result: dict[int, list[sqlite3.Row]] = defaultdict(list)
    if not task_ids:
        return result
    marks = ",".join("?" * len(task_ids))
    rows = conn.execute(
        f"""SELECT a.task_id, u.id, u.name FROM task_assignees a JOIN users u ON u.id = a.user_id
            WHERE a.task_id IN ({marks}) ORDER BY u.name COLLATE NOCASE""",
        task_ids,
    )
    for row in rows:
        result[row["task_id"]].append(row)
    return result


def _comment_counts(conn: sqlite3.Connection, task_ids: list[int]) -> dict[int, int]:
    """Map task id -> number of comments (not events)."""
    if not task_ids:
        return {}
    marks = ",".join("?" * len(task_ids))
    rows = conn.execute(
        f"""SELECT task_id, COUNT(*) FROM updates WHERE kind = 'comment' AND task_id IN ({marks})
            GROUP BY task_id""",
        task_ids,
    )
    return {r[0]: r[1] for r in rows}


def _card(
    row: sqlite3.Row,
    people: list,
    comments: int,
    today: date,
    tz: ZoneInfo,
    mentions: list[int],
    refs: list[int],
) -> dict:
    """Shape a task row into what the card template needs."""
    due = date.fromisoformat(row["due_date"])
    if row["status"] == "done" and row["done_at"]:
        done_on = dates.local_date(row["done_at"], tz)
        label, tone = f"Done {done_on.day} {done_on:%b}", "green"
    else:
        label, tone = dates.due_label(due, today)
    return {
        "id": row["id"],
        "title": row["title"],
        "status": row["status"],
        "due": due,
        "due_label": label,
        "due_tone": tone,
        "repeat": row["repeat"],
        "repeat_label": REPEAT_LABELS[row["repeat"]],
        "assignees": people,
        "comments": comments,
        "mentions": mentions,
        "refs": refs,
    }


def board(
    conn: sqlite3.Connection,
    *,
    who: str,
    me: int,
    today: date,
    tz: ZoneInfo,
    done_days: int = 14,
) -> dict[str, list[dict]]:
    """Cards for the three columns. Open columns sort by due date; Done by most recent."""
    clause, params = _who_clause(who, me)
    cutoff = datetime.combine(today - timedelta(days=done_days), datetime.min.time(), tz)
    rows = conn.execute(
        f"""SELECT t.* FROM tasks t
            WHERE (t.status != 'done' OR t.done_at >= ?) {clause}
            ORDER BY CASE WHEN t.status = 'done' THEN t.done_at END DESC, t.due_date, t.id""",
        [cutoff.isoformat(timespec="seconds"), *params],
    ).fetchall()
    ids = [r["id"] for r in rows]
    people, comments = assignees_for(conn, ids), _comment_counts(conn, ids)
    mentions, refs = _link_maps(conn, ids)
    columns: dict[str, list[dict]] = {s: [] for s in STATUSES}
    for r in rows:
        card = _card(
            r,
            people[r["id"]],
            comments.get(r["id"], 0),
            today,
            tz,
            mentions[r["id"]],
            refs[r["id"]],
        )
        columns[r["status"]].append(card)
    return columns


def summary(conn: sqlite3.Connection, *, who: str, me: int, today: date) -> dict[str, list[dict]]:
    """Open tasks that are overdue, due today, or due within the next few days."""
    clause, params = _who_clause(who, me)
    horizon = today + timedelta(days=dates.SOON_DAYS)
    rows = conn.execute(
        f"""SELECT t.id, t.title, t.due_date, t.repeat FROM tasks t
            WHERE t.status != 'done' AND t.due_date <= ? {clause}
            ORDER BY t.due_date, t.id""",
        [horizon.isoformat(), *params],
    ).fetchall()
    buckets: dict[str, list[dict]] = {"overdue": [], "today": [], "soon": []}
    for r in rows:
        due = date.fromisoformat(r["due_date"])
        buckets[dates.bucket(due, today)].append(
            {"id": r["id"], "title": r["title"], "due": due, "repeat": r["repeat"]}
        )
    return buckets


def get_task(conn: sqlite3.Connection, task_id: int) -> sqlite3.Row | None:
    """Fetch one task row."""
    return conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()


def thread(conn: sqlite3.Connection, task_id: int) -> list[sqlite3.Row]:
    """A task's comments and events, oldest first, with author names."""
    return conn.execute(
        """SELECT u.id AS update_id, u.kind, u.body, u.created_at, u.author_id,
                  a.name AS author_name
           FROM updates u LEFT JOIN users a ON a.id = u.author_id
           WHERE u.task_id = ? ORDER BY u.created_at, u.id""",
        (task_id,),
    ).fetchall()


def series(conn: sqlite3.Connection, task: sqlite3.Row) -> list[sqlite3.Row]:
    """Other occurrences in the same recurring chain, newest due date first."""
    if task["series_id"] is None:
        return []
    return conn.execute(
        """SELECT id, title, due_date, status FROM tasks
           WHERE series_id = ? AND id != ? ORDER BY due_date DESC LIMIT 12""",
        (task["series_id"], task["id"]),
    ).fetchall()


# ---------------------------------------------------------------- writing tasks


def _event(
    conn: sqlite3.Connection, task_id: int, author_id: int | None, body: str, at: str
) -> None:
    """Append an automatic history entry to a task's thread."""
    conn.execute(
        "INSERT INTO updates (task_id, author_id, kind, body, created_at) VALUES (?, ?, 'event', ?, ?)",
        (task_id, author_id, body, at),
    )


def _check_assignees(conn: sqlite3.Connection, ids: list[int]) -> list[int]:
    """De-duplicate assignee ids and make sure each is an active user."""
    unique = list(dict.fromkeys(ids))
    if not unique:
        return []
    marks = ",".join("?" * len(unique))
    found = {
        r[0]
        for r in conn.execute(
            f"SELECT id FROM users WHERE is_active = 1 AND id IN ({marks})", unique
        )
    }
    if len(found) != len(unique):
        raise UserError("One of the selected people no longer exists. Reload the page.")
    return unique


def _names(conn: sqlite3.Connection, ids: list[int]) -> str:
    """Comma-separated names for a list of user ids, in the given order."""
    by_id = {r["id"]: r["name"] for r in active_people(conn)}
    return ", ".join(by_id.get(i, "?") for i in ids)


# ---------------------------------------------------------------- app settings


def get_setting(conn: sqlite3.Connection, key: str, default: str = "") -> str:
    """A small setting the app keeps for itself (for example "auto_update"), or ``default``."""
    row = conn.execute("SELECT value FROM app_settings WHERE key = ?", (key,)).fetchone()
    return row[0] if row else default


def set_setting(conn: sqlite3.Connection, key: str, value: str) -> None:
    """Save a small app setting."""
    with conn:
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES (?, ?) "
            "ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            (key, value),
        )


# ---------------------------------------------------------------- notifications


def _assignees_and_creator(conn: sqlite3.Connection, task_id: int) -> list[int]:
    """Ids of the task's assignees followed by its creator (if it has one)."""
    ids = [
        r[0]
        for r in conn.execute("SELECT user_id FROM task_assignees WHERE task_id = ?", (task_id,))
    ]
    row = conn.execute("SELECT created_by FROM tasks WHERE id = ?", (task_id,)).fetchone()
    if row is not None and row[0] is not None:
        ids.append(row[0])
    return ids


def _notify(
    conn: sqlite3.Connection,
    actor: sqlite3.Row,
    task_id: int,
    title: str,
    body: str,
    now: str,
    *,
    kind: str,
    recipients: list[int] | None = None,
) -> None:
    """Tell people what ``actor`` just did to a task; never the actor themselves.

    ``kind`` is one of ``NOTIFICATION_KINDS``. Each recipient's own settings for that kind decide
    whether they are told at all ("off") and whether it also pops up ("alert") or only lands in
    their inbox ("inbox").

    By default the recipients are the task's current assignees and the person who created it, so
    a task you handed to someone else still tells you what they do with it. Callers pass
    ``recipients`` when someone who is no longer (or not yet) on the task should hear about it
    too. Call this
    inside the same ``with conn:`` block as the change. Read notifications older than a month are
    deleted here, so the table stays small without a background job.
    """
    if recipients is None:
        recipients = _assignees_and_creator(conn, task_id)
    wanted = [uid for uid in dict.fromkeys(recipients) if uid != actor["id"]]
    if wanted:
        marks = ",".join("?" * len(wanted))
        active = [
            r[0]
            for r in conn.execute(
                f"SELECT id FROM users WHERE is_active = 1 AND id IN ({marks})", wanted
            )
        ]
        modes = {
            r[0]: r[1]
            for r in conn.execute(
                f"SELECT user_id, mode FROM notification_settings WHERE kind = ? "
                f"AND user_id IN ({','.join('?' * len(active))})",
                [kind, *active],
            )
        }
        conn.executemany(
            """INSERT INTO notifications
                   (user_id, task_id, task_title, actor_id, body, kind, announce, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            [
                (uid, task_id, title, actor["id"], body, kind, int(modes.get(uid) != "inbox"), now)
                for uid in active
                if modes.get(uid) != "off"
            ],
        )
    cutoff = (datetime.fromisoformat(now) - timedelta(days=NOTIFICATION_KEEP_DAYS)).isoformat(
        timespec="seconds"
    )
    conn.execute("DELETE FROM notifications WHERE read_at IS NOT NULL AND read_at < ?", (cutoff,))


def notification_settings(conn: sqlite3.Connection, user_id: int) -> dict[str, str]:
    """A person's mode for every kind of notification, defaulting to "alert"."""
    modes = dict.fromkeys(NOTIFICATION_KINDS, "alert")
    for row in conn.execute(
        "SELECT kind, mode FROM notification_settings WHERE user_id = ?", (user_id,)
    ):
        if row["kind"] in modes:
            modes[row["kind"]] = row["mode"]
    return modes


def set_notification_settings(
    conn: sqlite3.Connection, user_id: int, changes: dict[str, str]
) -> None:
    """Save a person's modes for some kinds; the default ("alert") is stored as no row."""
    for kind, mode in changes.items():
        if kind not in NOTIFICATION_KINDS or mode not in NOTIFICATION_MODES:
            raise UserError("That notification setting isn't valid. Reload the page.")
    with conn:
        for kind, mode in changes.items():
            if mode == "alert":
                conn.execute(
                    "DELETE FROM notification_settings WHERE user_id = ? AND kind = ?",
                    (user_id, kind),
                )
            else:
                conn.execute(
                    "INSERT INTO notification_settings (user_id, kind, mode) VALUES (?, ?, ?) "
                    "ON CONFLICT (user_id, kind) DO UPDATE SET mode = excluded.mode",
                    (user_id, kind, mode),
                )


def is_sticky(kind: str, body: str) -> bool:
    """Whether a notification stays on screen until dismissed (deadlines, assignments, removals)."""
    return kind in STICKY_KINDS or "due date" in body


# ---------------------------------------------------------------- mentions and references

MENTION_RE = re.compile(r"(?<![\w@])@([A-Za-z0-9._-]{2,32})")
REF_RE = re.compile(r"(?<![\w&])#(\d+)\b")


def _mentioned_ids(conn: sqlite3.Connection, text: str) -> list[int]:
    """Ids of the active people tagged as ``@username`` in ``text``, in the order first written.

    A tag ending a sentence ("thanks @meera.") still finds her: trailing punctuation is dropped
    until a username matches.
    """
    found: list[int] = []
    for match in MENTION_RE.finditer(text):
        name = match.group(1)
        while name:
            row = conn.execute(
                "SELECT id FROM users WHERE is_active = 1 AND username = ?", (name,)
            ).fetchone()
            if row is not None:
                if row[0] not in found:
                    found.append(row[0])
                break
            if name[-1] not in ".-_":
                break
            name = name[:-1]
    return found


def _referenced_ids(conn: sqlite3.Connection, text: str, own_id: int) -> list[int]:
    """Ids of the other tasks that exist and are written as ``#number`` in ``text``."""
    wanted = [int(n) for n in dict.fromkeys(REF_RE.findall(text))]
    wanted = [n for n in wanted if n != own_id]
    if not wanted:
        return []
    marks = ",".join("?" * len(wanted))
    existing = {r[0] for r in conn.execute(f"SELECT id FROM tasks WHERE id IN ({marks})", wanted)}
    return [n for n in wanted if n in existing]


def _task_text(conn: sqlite3.Connection, task_id: int) -> str:
    """A task's notes and all its comments as one piece of text (events are not read)."""
    row = conn.execute("SELECT notes FROM tasks WHERE id = ?", (task_id,)).fetchone()
    comments = conn.execute(
        "SELECT body FROM updates WHERE task_id = ? AND kind = 'comment'", (task_id,)
    )
    return "\n".join([row["notes"] if row else "", *[c["body"] for c in comments]])


def _store_links(conn: sqlite3.Connection, task_id: int) -> list[int]:
    """Re-read a task's text into ``task_mentions`` and ``task_refs``; return the newly referred-to tasks."""
    text = _task_text(conn, task_id)
    mentions, refs = _mentioned_ids(conn, text), _referenced_ids(conn, text, task_id)
    before = {
        r[0]
        for r in conn.execute("SELECT target_id FROM task_refs WHERE source_id = ?", (task_id,))
    }
    conn.execute("DELETE FROM task_mentions WHERE task_id = ?", (task_id,))
    conn.executemany(
        "INSERT INTO task_mentions (task_id, user_id) VALUES (?, ?)",
        [(task_id, u) for u in mentions],
    )
    conn.execute("DELETE FROM task_refs WHERE source_id = ?", (task_id,))
    conn.executemany(
        "INSERT INTO task_refs (source_id, target_id) VALUES (?, ?)", [(task_id, t) for t in refs]
    )
    return [t for t in refs if t not in before]


def _announce_refs(
    conn: sqlite3.Connection,
    actor: sqlite3.Row,
    source_id: int,
    source_title: str,
    targets: list[int],
    now: str,
) -> None:
    """Tell each newly referred-to task: a line in its thread, and a notification for the people on it."""
    for target_id in targets:
        target = conn.execute("SELECT title FROM tasks WHERE id = ?", (target_id,)).fetchone()
        body = f"referred to this in #{source_id} “{source_title}”"
        _event(conn, target_id, actor["id"], body, now)
        _notify(
            conn,
            actor,
            target_id,
            target["title"],
            f"referred to this task in #{source_id} “{source_title}”",
            now,
            kind="referenced",
        )


def _excerpt(body: str) -> str:
    """A comment shortened to one notification line."""
    return body if len(body) <= 120 else body[:119].rstrip() + "…"


def mentioned_in(conn: sqlite3.Connection, task_id: int) -> list[sqlite3.Row]:
    """The tasks whose notes or comments refer to this one, oldest first."""
    return conn.execute(
        """SELECT t.id, t.title, t.status FROM task_refs r JOIN tasks t ON t.id = r.source_id
           WHERE r.target_id = ? ORDER BY t.id""",
        (task_id,),
    ).fetchall()


def _link_maps(
    conn: sqlite3.Connection, task_ids: list[int]
) -> tuple[dict[int, list[int]], dict[int, list[int]]]:
    """For the board: task id -> tagged people, and task id -> tasks it refers to."""
    mentions: dict[int, list[int]] = defaultdict(list)
    refs: dict[int, list[int]] = defaultdict(list)
    if not task_ids:
        return mentions, refs
    marks = ",".join("?" * len(task_ids))
    for r in conn.execute(
        f"SELECT task_id, user_id FROM task_mentions WHERE task_id IN ({marks}) ORDER BY user_id",
        task_ids,
    ):
        mentions[r["task_id"]].append(r["user_id"])
    for r in conn.execute(
        f"SELECT source_id, target_id FROM task_refs WHERE source_id IN ({marks}) ORDER BY target_id",
        task_ids,
    ):
        refs[r["source_id"]].append(r["target_id"])
    return mentions, refs


# ---------------------------------------------------------------- push (devices and sending)


def save_push_subscription(
    conn: sqlite3.Connection, user_id: int, endpoint: str, p256dh: str, auth: str
) -> None:
    """Remember a device for a person; a device that signs in as someone else moves to them."""
    with conn:
        conn.execute(
            """INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, created_at)
               VALUES (?, ?, ?, ?, ?)
               ON CONFLICT (endpoint) DO UPDATE SET
                   user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth""",
            (user_id, endpoint, p256dh, auth, now_iso()),
        )


def delete_push_subscription(
    conn: sqlite3.Connection, endpoint: str, user_id: int | None = None
) -> None:
    """Forget a device. With ``user_id`` only that person's own device can be removed."""
    sql, args = "DELETE FROM push_subscriptions WHERE endpoint = ?", [endpoint]
    if user_id is not None:
        sql, args = sql + " AND user_id = ?", [endpoint, user_id]
    with conn:
        conn.execute(sql, args)


def push_subscriptions_for(conn: sqlite3.Connection, user_id: int) -> list[sqlite3.Row]:
    """A person's devices, as ``endpoint``, ``p256dh`` and ``auth``."""
    return conn.execute(
        "SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ? ORDER BY id",
        (user_id,),
    ).fetchall()


def has_push_subscription(conn: sqlite3.Connection, user_id: int, endpoint: str) -> bool:
    """Whether this device is saved for this person."""
    return (
        conn.execute(
            "SELECT 1 FROM push_subscriptions WHERE user_id = ? AND endpoint = ?",
            (user_id, endpoint),
        ).fetchone()
        is not None
    )


def set_push_details(conn: sqlite3.Connection, user_id: int, details: bool) -> None:
    """Choose whether the person's banners show the task's title (True) or stay generic."""
    with conn:
        conn.execute("UPDATE users SET push_details = ? WHERE id = ?", (int(details), user_id))


def notifications_to_push(conn: sqlite3.Connection, limit: int = 200) -> list[sqlite3.Row]:
    """Notifications not yet handled for push, oldest first, with what a banner needs."""
    return conn.execute(
        """SELECT n.id, n.user_id, n.task_id, n.kind, n.body, n.announce, n.created_at,
                  COALESCE(t.title, n.task_title) AS title, a.name AS actor_name,
                  u.is_active, u.push_details
           FROM notifications n
           JOIN users u ON u.id = n.user_id
           LEFT JOIN users a ON a.id = n.actor_id
           LEFT JOIN tasks t ON t.id = n.task_id
           WHERE n.pushed_at IS NULL
           ORDER BY n.id LIMIT ?""",
        (limit,),
    ).fetchall()


def mark_pushed(conn: sqlite3.Connection, ids: list[int]) -> None:
    """Record that these notifications were handled, so they are never pushed again."""
    now = now_iso()
    with conn:
        conn.executemany(
            "UPDATE notifications SET pushed_at = ? WHERE id = ?", [(now, i) for i in ids]
        )


def push_details(conn: sqlite3.Connection, user_id: int) -> bool:
    """Whether this person's banners show task titles."""
    row = conn.execute("SELECT push_details FROM users WHERE id = ?", (user_id,)).fetchone()
    return bool(row[0]) if row else True


def notifications_for(
    conn: sqlite3.Connection,
    user_id: int,
    *,
    after: int = 0,
    unread_only: bool = False,
    announce_only: bool = False,
) -> list[sqlite3.Row]:
    """A person's notifications, newest first (at most 50), optionally only newer than ``after``.

    ``announce_only`` leaves out the "inbox only" ones, which never pop up or send desktop alerts.
    """
    return conn.execute(
        f"""SELECT n.id, n.task_id, n.body, n.kind, n.announce, n.created_at, n.read_at,
                   a.name AS actor_name,
                   COALESCE(t.title, n.task_title) AS title, t.due_date, t.status
            FROM notifications n
            LEFT JOIN tasks t ON t.id = n.task_id
            LEFT JOIN users a ON a.id = n.actor_id
            WHERE n.user_id = ? AND n.id > ?{" AND n.read_at IS NULL" if unread_only else ""}
                  {" AND n.announce = 1" if announce_only else ""}
            ORDER BY n.id DESC LIMIT 50""",
        (user_id, after),
    ).fetchall()


def notification_counts(conn: sqlite3.Connection, user_id: int) -> tuple[int, int]:
    """Return ``(unread count, newest notification id)`` for the bell."""
    row = conn.execute(
        """SELECT COUNT(*) FILTER (WHERE read_at IS NULL), COALESCE(MAX(id), 0)
           FROM notifications WHERE user_id = ?""",
        (user_id,),
    ).fetchone()
    return row[0], row[1]


def set_notification_read(
    conn: sqlite3.Connection, user_id: int, notification_id: int | None, *, read: bool
) -> None:
    """Mark one of my notifications (or all of them, when the id is None) read or unread."""
    where, args = "user_id = ?", [user_id]
    if notification_id is not None:
        where, args = where + " AND id = ?", [user_id, notification_id]
    with conn:
        conn.execute(
            f"UPDATE notifications SET read_at = ? WHERE {where}",
            [now_iso() if read else None, *args],
        )


def dismiss_notifications(
    conn: sqlite3.Connection, user_id: int, notification_id: int | None
) -> None:
    """Delete one of my notifications, or every one I've already read when the id is None."""
    if notification_id is None:
        sql, args = "DELETE FROM notifications WHERE user_id = ? AND read_at IS NOT NULL", [user_id]
    else:
        sql, args = (
            "DELETE FROM notifications WHERE user_id = ? AND id = ?",
            [user_id, notification_id],
        )
    with conn:
        conn.execute(sql, args)


def create_task(
    conn: sqlite3.Connection,
    actor: sqlite3.Row,
    *,
    title: str,
    due: str,
    notes: str = "",
    repeat: str = "none",
    assignee_ids: list[int] | None = None,
) -> int:
    """Create a task with its assignees and a "created this" event; return its id."""
    title = clean_title(title)
    notes = clean_text(notes, "Notes")
    due_date = parse_due(due)
    repeat = check_repeat(repeat)
    ids = _check_assignees(conn, assignee_ids or [])
    now = now_iso()
    with conn:
        cur = conn.execute(
            """INSERT INTO tasks (title, notes, due_date, repeat, repeat_day, created_by,
                                  created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                title,
                notes,
                due_date.isoformat(),
                repeat,
                due_date.day if repeat != "none" else None,
                actor["id"],
                now,
                now,
            ),
        )
        task_id = cur.lastrowid
        conn.execute("UPDATE tasks SET series_id = ? WHERE id = ?", (task_id, task_id))
        conn.executemany(
            "INSERT INTO task_assignees (task_id, user_id, added_at) VALUES (?, ?, ?)",
            [(task_id, uid, now) for uid in ids],
        )
        parts = ["created this"]
        if ids:
            parts.append(f"assigned {_names(conn, ids)}")
        if repeat != "none":
            parts.append(f"repeats {repeat}")
        _event(conn, task_id, actor["id"], " · ".join(parts), now)
        _notify(conn, actor, task_id, title, "assigned you a new task", now, kind="assigned")
        new_refs = _store_links(conn, task_id)
        # Someone already given the task is told it was assigned; only the others hear about the tag.
        tagged = [u for u in _mentioned_ids(conn, notes) if u not in ids]
        if tagged:
            _notify(
                conn, actor, task_id, title, "mentioned you in the notes", now,
                kind="mentioned", recipients=tagged,
            )  # fmt: skip
        _announce_refs(conn, actor, task_id, title, new_refs, now)
    return task_id


def _require_task(conn: sqlite3.Connection, task_id: int) -> sqlite3.Row:
    """Fetch a task or raise a friendly error if it was deleted."""
    task = get_task(conn, task_id)
    if task is None:
        raise UserError("That task no longer exists.")
    return task


def update_task(
    conn: sqlite3.Connection,
    actor: sqlite3.Row,
    task_id: int,
    *,
    title: str | None = None,
    notes: str | None = None,
    due: str | None = None,
    repeat: str | None = None,
    today: date,
) -> None:
    """Change any of title / notes / due date / repeat, logging an event per real change."""
    task = _require_task(conn, task_id)
    changes: dict[str, object] = {}
    events: list[str] = []

    if title is not None and (new := clean_title(title)) != task["title"]:
        changes["title"] = new
        events.append(f"renamed this from “{task['title']}”")
    if notes is not None and (new := clean_text(notes, "Notes")) != task["notes"]:
        changes["notes"] = new
        events.append("edited the notes")

    new_repeat = check_repeat(repeat) if repeat is not None else task["repeat"]
    new_due = parse_due(due) if due is not None else date.fromisoformat(task["due_date"])
    if new_due.isoformat() != task["due_date"]:
        changes["due_date"] = new_due.isoformat()
        old = date.fromisoformat(task["due_date"])
        events.append(
            f"changed the due date from {dates.short_date(old, today)} to "
            f"{dates.short_date(new_due, today)}"
        )
        if new_repeat != "none":
            changes["repeat_day"] = new_due.day
    if new_repeat != task["repeat"]:
        changes["repeat"] = new_repeat
        if new_repeat == "none":
            changes["repeat_day"] = None
            events.append("stopped this repeating")
        else:
            changes.setdefault("repeat_day", task["repeat_day"] or new_due.day)
            events.append(f"set this to repeat {new_repeat}")

    if not changes:
        return
    now = now_iso()
    changes["updated_at"] = now
    sets = ", ".join(f"{k} = ?" for k in changes)
    with conn:
        conn.execute(f"UPDATE tasks SET {sets} WHERE id = ?", [*changes.values(), task_id])
        for body in events:
            _event(conn, task_id, actor["id"], body, now)
        title_now = changes.get("title", task["title"])
        tagged: list[int] = []
        new_refs: list[int] = []
        if "notes" in changes:
            new_refs = _store_links(conn, task_id)
            before = set(_mentioned_ids(conn, task["notes"]))
            tagged = [u for u in _mentioned_ids(conn, changes["notes"]) if u not in before]
        recipients = _assignees_and_creator(conn, task_id)
        if events == ["edited the notes"]:
            recipients = [u for u in recipients if u not in tagged]  # the tag says it all
        _notify(
            conn, actor, task_id, title_now, " · ".join(events), now,
            kind="changed", recipients=recipients,
        )  # fmt: skip
        if tagged:
            _notify(
                conn, actor, task_id, title_now, "mentioned you in the notes", now,
                kind="mentioned", recipients=tagged,
            )  # fmt: skip
        _announce_refs(conn, actor, task_id, title_now, new_refs, now)


def set_assignees(
    conn: sqlite3.Connection, actor: sqlite3.Row, task_id: int, assignee_ids: list[int]
) -> None:
    """Replace a task's assignees, logging who was added and removed."""
    _require_task(conn, task_id)
    wanted = _check_assignees(conn, assignee_ids)
    current = [
        r[0]
        for r in conn.execute("SELECT user_id FROM task_assignees WHERE task_id = ?", (task_id,))
    ]
    added = [i for i in wanted if i not in current]
    removed = [i for i in current if i not in wanted]
    if not added and not removed:
        return
    names = {r["id"]: r["name"] for r in conn.execute("SELECT id, name FROM users")}
    parts = [f"added {names[i]}" for i in added] + [f"removed {names[i]}" for i in removed]
    now = now_iso()
    with conn:
        conn.executemany(
            "INSERT INTO task_assignees (task_id, user_id, added_at) VALUES (?, ?, ?)",
            [(task_id, i, now) for i in added],
        )
        conn.executemany(
            "DELETE FROM task_assignees WHERE task_id = ? AND user_id = ?",
            [(task_id, i) for i in removed],
        )
        conn.execute("UPDATE tasks SET updated_at = ? WHERE id = ?", (now, task_id))
        _event(conn, task_id, actor["id"], " · ".join(parts), now)
        title = _require_task(conn, task_id)["title"]
        _notify(
            conn,
            actor,
            task_id,
            title,
            "assigned you to this task",
            now,
            kind="assigned",
            recipients=added,
        )
        _notify(
            conn,
            actor,
            task_id,
            title,
            "removed you from this task",
            now,
            kind="removed",
            recipients=removed,
        )
        # Everyone who was already on the task hears who joined or left.
        # The creator hears it too, even when they are not on the task.
        kept = [i for i in wanted if i not in added]
        creator = _require_task(conn, task_id)["created_by"]
        if creator is not None:
            kept.append(creator)
        _notify(
            conn, actor, task_id, title, " · ".join(parts), now, kind="changed", recipients=kept
        )


def move_task(
    conn: sqlite3.Connection, actor: sqlite3.Row, task_id: int, status: str, today: date
) -> int | None:
    """Change a task's status. Returns the id of a newly created next occurrence, if any."""
    task = _require_task(conn, task_id)
    status = check_status(status)
    if status == task["status"]:
        return None
    if status == "done":
        body = "marked this Done"
    elif task["status"] == "done":
        body = f"reopened this (moved to {STATUS_LABELS[status]})"
    else:
        body = f"moved this to {STATUS_LABELS[status]}"
    now = now_iso()
    with conn:
        conn.execute(
            "UPDATE tasks SET status = ?, done_at = ?, updated_at = ? WHERE id = ?",
            (status, now if status == "done" else None, now, task_id),
        )
        _event(conn, task_id, actor["id"], body, now)
        _notify(conn, actor, task_id, task["title"], body, now, kind="moved")
        if status == "done" and task["repeat"] != "none":
            return _spawn_next(conn, task, now, today)
    return None


def _spawn_next(conn: sqlite3.Connection, task: sqlite3.Row, now: str, today: date) -> int | None:
    """Create the next occurrence of a recurring task (caller holds the transaction)."""
    if conn.execute("SELECT 1 FROM tasks WHERE prev_task_id = ?", (task["id"],)).fetchone():
        return None  # reopened and closed again: the next one already exists
    due = date.fromisoformat(task["due_date"])
    nxt = next_due(due, task["repeat"], task["repeat_day"])
    cur = conn.execute(
        """INSERT INTO tasks (title, notes, due_date, repeat, repeat_day, series_id, prev_task_id,
                              created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (
            task["title"],
            task["notes"],
            nxt.isoformat(),
            task["repeat"],
            task["repeat_day"],
            task["series_id"] or task["id"],
            task["id"],
            task["created_by"],
            now,
            now,
        ),
    )
    new_id = cur.lastrowid
    conn.execute(
        """INSERT INTO task_assignees (task_id, user_id, added_at)
           SELECT ?, a.user_id, ? FROM task_assignees a JOIN users u ON u.id = a.user_id
           WHERE a.task_id = ? AND u.is_active = 1""",
        (new_id, now, task["id"]),
    )
    _event(
        conn,
        task["id"],
        None,
        f"Next occurrence created: #{new_id}, due {dates.short_date(nxt, today)}",
        now,
    )
    _event(
        conn,
        new_id,
        None,
        f"Continued from #{task['id']} (due {dates.short_date(due, today)}) · repeats {task['repeat']}",
        now,
    )
    _store_links(
        conn, new_id
    )  # the notes came along, so their tags and references do too (silently)
    return new_id


def add_comment(conn: sqlite3.Connection, actor: sqlite3.Row, task_id: int, body: str) -> None:
    """Post a comment / progress update on a task."""
    task = _require_task(conn, task_id)
    body = clean_text(body, "An update", required=True)
    now = now_iso()
    with conn:
        conn.execute(
            "INSERT INTO updates (task_id, author_id, kind, body, created_at) VALUES (?, ?, 'comment', ?, ?)",
            (task_id, actor["id"], body, now),
        )
        conn.execute("UPDATE tasks SET updated_at = ? WHERE id = ?", (now, task_id))
        new_refs = _store_links(conn, task_id)
        tagged = _mentioned_ids(conn, body)
        excerpt = _excerpt(body)
        # Someone tagged hears it once, as a mention, even if they are on the task too.
        others = [u for u in _assignees_and_creator(conn, task_id) if u not in tagged]
        _notify(
            conn, actor, task_id, task["title"], f"commented: {excerpt}", now,
            kind="comment", recipients=others,
        )  # fmt: skip
        if tagged:
            _notify(
                conn, actor, task_id, task["title"], f"mentioned you: {excerpt}", now,
                kind="mentioned", recipients=tagged,
            )  # fmt: skip
        _announce_refs(conn, actor, task_id, task["title"], new_refs, now)


def delete_task(conn: sqlite3.Connection, actor: sqlite3.Row, task_id: int) -> None:
    """Permanently delete a task and its thread (for cleaning up mistakes).

    The assignees are told first; their notification outlives the task, keeping its title.
    """
    task = get_task(conn, task_id)
    with conn:
        if task is not None:
            _notify(
                conn, actor, task_id, task["title"], "deleted this task", now_iso(), kind="deleted"
            )
        conn.execute("DELETE FROM tasks WHERE id = ?", (task_id,))
