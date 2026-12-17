# Daily reminders: implementation plan

Source: GitHub issue 11, "Reminders". The app should send each person a reminder automatically, with nothing to set up, listing all of their tasks for the day whether they made them or someone else assigned them. There must be a way to turn it off, and a way to choose what time of day it arrives.

## Decisions

- **One reminder per person per day, per-person time.** Default 09:00 IST. Each person picks their own time from a list of hours and half-hours (stored as `HH:MM`, minutes `00` or `30` only), and their own days of the week (default all seven).
- **On by default, off in one tap.** The reminder is a new notification kind, `reminder`, so it appears in the existing notification settings with the same three modes: "Alert and bell" (default), "Bell only", "Nothing". "Nothing" is the off switch. No new on/off column and no new settings screen.
- **What it lists.** Open tasks (not Done) the person is an assignee of that are due today or overdue. Who created the task does not matter, which covers "assigned by self or by others". The message lists today's tasks first, then the overdue ones, each group capped at five with "and N more".
- **No tasks, no reminder.** A day with nothing due or overdue sends nothing (the day is still marked as handled). A day the person has switched off sends nothing either.
- **It reuses the notification pipeline.** The reminder is a row in `notifications`, so it shows in the bell and goes out through the existing Web Push loop and the service worker. There is no second delivery path.
- **No new dependencies, no new services.** One small asyncio loop in the app process, like the nightly backup and the push loop.

## Data (migration 6 → 7 in `db.py`)

```sql
ALTER TABLE users ADD COLUMN reminder_time TEXT NOT NULL DEFAULT '09:00';
ALTER TABLE users ADD COLUMN reminder_days TEXT NOT NULL DEFAULT '0123456';  -- weekdays to remind on, Monday=0 ... Sunday=6
ALTER TABLE users ADD COLUMN reminder_sent_on TEXT;  -- IST date of the last reminder handled
```

`notifications.task_id` and `actor_id` are already nullable, so a reminder is stored with `task_id = NULL`, `actor_id = NULL`, `kind = 'reminder'`, `task_title` = a headline such as "Today: 3 tasks", and `body` = the task titles, one per line, today's first and then an "Overdue" group. Update `docs/data-model.md` and `schema.sql` is left alone (migrations only).

## Backend

1. **`store.py`**
   - Add `"reminder": ("A daily reminder", "A morning list of your tasks due today.")` to `NOTIFICATION_KINDS`. It then appears in `/meta` and the settings UI by itself.
   - `set_reminder_schedule(conn, user_id, hhmm, days)`: validates that the time is `HH:00` or `HH:30` and that `days` is a non-empty set of 0-6 (raises `UserError`; to stop reminders entirely use the "Nothing" mode), saves both, and clears `reminder_sent_on` if the new time is still ahead of now today, so moving the reminder later after it already fired sends it again at the new time.
   - `reminders_due(conn, now)`: active users whose `reminder_days` include today's weekday (`today.weekday()`), whose `reminder_time` has passed in IST today and whose `reminder_sent_on` is not today.
   - `tasks_for_reminder(conn, user_id, today)`: the person's open tasks due today and, separately, those overdue. All SQL stays in `store.py`.
   - `send_reminder(conn, user, tasks, today, now)`: in one `with conn:` block, honour the person's `reminder` mode (`off` → nothing, `inbox` → `announce = 0`), insert the notification, and set `reminder_sent_on = today`. The "mark handled" write and the notification insert must be the same transaction so a crash never double-sends or loses one.
   - Never call `date.today()`; take `today` and `now` from the injected clock.
2. **`reminders.py`** (new module): `async def loop(settings, hub, clock)` that wakes every 60 seconds, runs one pass in a thread (`asyncio.to_thread`) with its own connection, and calls `hub.publish("notifications")` when a reminder was written so the push loop sends it at once. Failures are logged and never raised, like `Pusher._pass`. A pass also runs at startup, so a PC that was off at 09:00 sends the reminder when it comes back the same day.
3. **`app.py`**: start the loop in `lifespan` next to the backup and push tasks, passing the clock so tests can drive `run_once` directly.
4. **`push.py`**
   - `_payload`: for `kind == "reminder"` always use the real title and body (it is the person's own list, but still respect `push_details`: when it is 0, show "You have tasks due today" and no titles). Today a missing actor would render "Someone ..."; branch on kind instead.
   - Use `tag = "reminder-<date>"` so a repeat replaces the earlier banner rather than stacking.
   - `run_once` drops notifications older than `PUSH_MAX_AGE_MINUTES` (10). A reminder from a PC that woke at 09:40 would be silently dropped, so exempt `reminder` from the age check as long as it was created today.
5. **`api.py`**
   - `GET /api/me` (or the existing user payload) includes `reminder_time` and `reminder_days`.
   - `PUT /api/me/reminder-schedule` with `{"time": "HH:MM", "days": [0, 1, 2, 3, 4, 5, 6]}` returns `204` with `HX-Trigger: tasks-changed`, per the app's mutating-endpoint convention. The on/off choice needs no new endpoint: it is `PATCH /api/me/notification-settings` with `{"reminder": "off"}`.
   - Update `schemas.py` for the new field and keep the HTML-facing routes in step if any page region shows it.

## Client (`web/`, then rebuild `static/dist/app.js`)

- `Notifications.tsx` already lists every kind from `/meta` with a mode picker, so "A daily reminder" shows up with no code. Next to that row add a time dropdown (hours and half-hours, 00:00 to 23:30, labelled like "9:00 am") and seven day toggles (Mon to Sun) bound to `reminder_time` and `reminder_days`, shown only while the mode is not "Nothing". The last selected day cannot be switched off (the server rejects an empty set; "Nothing" is the off switch).
- Regenerate `web/src/api/schema.d.ts` for the new endpoint and field.
- `sw.js`: a reminder has no `task_id`, so clicking it should open the board filtered to my tasks due today; confirm what the current click handler does with `task_id: null` (the "Alerts are working" test message already has none) and adjust only if needed.
- Phone layout: the time dropdown and day toggles sit in the same settings sheet; check the `max-width: 640px` block and `board.js` phone section.

## Tests (each with a docstring, fixed clock, no real time)

- `tests/test_reminders.py`:
  - a person with two tasks due today (one created by themselves, one by someone else) gets one reminder listing both
  - overdue open tasks are listed after today's; Done tasks, other people's tasks, and tasks due tomorrow are not listed
  - more than five in a group shows "and N more"
  - nothing due or overdue → no notification, but `reminder_sent_on` is set
  - a weekday not in `reminder_days` sends nothing; one that is sends it (use explicit dates for a Monday and a Sunday)
  - a second pass the same day sends nothing; the next IST day sends again
  - before the person's time nothing is sent; after it, it is
  - mode `off` sends nothing, `inbox` creates a row with `announce = 0`
  - inactive users get nothing
  - a late start (clock after the time) still sends once
  - changing the time to later after it fired re-arms it; to earlier does not
  - invalid times (`25:00`, `9am`, `09:15`) and empty or out-of-range day sets are rejected
- `tests/test_push.py`: a reminder pushes with the right title/body and tag, honours `push_details = 0`, and is pushed even when older than ten minutes if created today.
- `tests/test_api.py`: `PUT /me/reminder-schedule` validates and persists; `/meta` lists the `reminder` kind.
- `tests/test_help.py`: the manual mentions the reminder if the help page is updated.
- Web: a unit test in `web/src` for the half-hour list and day-toggle handling if any logic lives in `util.ts`.

## Docs to update in the same change

- `docs/data-model.md`: the three new `users` columns and the `reminder` kind.
- `docs/architecture.md`: the new `reminders.py` module and the loop in `lifespan`.
- `src/simple_task_management/templates/help.html`: a short "Daily reminder" section (what it lists, how to change the time and days, how to turn it off), plus a retaken screenshot via `web/scripts/help-screenshots.mjs` if the settings sheet changes.
- `README.md` (root): one line under what staff can expect.
- `docs/README.md`: link this plan in the reading table.

## Build order

1. Migration, `store.py` functions and their tests (pure logic, no loop yet).
2. `reminders.py` loop and `app.py` wiring, with `run_once` tests.
3. `push.py` changes and tests.
4. API endpoint, schema and tests.
5. Client time input, rebuild `dist/app.js`, check desktop and phone widths.
6. Docs, then `uv run ruff check .`, `uv run ruff format --check .`, `uv run pytest`.

## Risks and edge cases

- **Missed runs.** The loop is level-triggered (a person is due if their time has passed and `reminder_sent_on` is not today), so an outage or restart never loses a day.
- **Daylight saving.** IST has none, so a plain `HH:MM` compare against the IST clock is safe.
- **Push needs setup.** A reminder reaches a closed phone only if that person turned on alerts on the device. Everyone still gets it in the bell and the open board.
- **Quiet days.** Sending nothing on an empty day avoids a daily "nothing due" that people would learn to ignore.

## Decisions on the open questions

Settled with the issue's author: overdue tasks are listed in the reminder; each person chooses which days of the week they get it; hours and half-hours are enough for the time.
