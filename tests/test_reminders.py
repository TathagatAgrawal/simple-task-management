"""Tests for the daily reminder: who gets one, what it lists, when, and how it is set."""

import json
from datetime import timedelta

import pytest
from conftest import NOW, TODAY

from simple_task_management import push, reminders, store

SAT_10AM = NOW.astimezone(store.ZoneInfo("Asia/Kolkata"))  # Saturday 14 Nov 2026, 10:00 IST


def _user(conn, user_id):
    """The user's row."""
    return store.get_user(conn, user_id)


def _task(conn, users, *, title, due=TODAY, assignees=("ravi",), by="asha", status="todo"):
    """Create a task for the named people, optionally already moved to ``status``."""
    task_id = store.create_task(
        conn,
        _user(conn, users[by]),
        title=title,
        due=due.isoformat(),
        assignee_ids=[users[a] for a in assignees],
    )
    if status != "todo":
        conn.execute("UPDATE tasks SET status = ? WHERE id = ?", (status, task_id))
        conn.commit()
    return task_id


def _reminders(conn, user_id):
    """The reminder notifications a person has."""
    return conn.execute(
        "SELECT * FROM notifications WHERE user_id = ? AND kind = 'reminder' ORDER BY id",
        (user_id,),
    ).fetchall()


def test_a_reminder_lists_tasks_due_today_whoever_created_them(conn, users):
    """Ravi hears about a task he made for himself and one Asha gave him."""
    _task(conn, users, title="Own task", by="ravi")
    _task(conn, users, title="Given task", by="asha")
    assert reminders.run_once(conn, SAT_10AM) == 1
    (row,) = _reminders(conn, users["ravi"])
    assert row["task_title"] == "Today: 2 tasks"
    assert row["body"].splitlines() == ["Own task", "Given task"]
    assert row["task_id"] is None and row["actor_id"] is None and row["announce"] == 1


def test_overdue_tasks_follow_todays_in_the_same_reminder(conn, users):
    """Late tasks are named after today's, with how late they are."""
    _task(conn, users, title="Due now")
    _task(conn, users, title="Late one", due=TODAY - timedelta(days=3))
    _task(conn, users, title="Slightly late", due=TODAY - timedelta(days=1))
    reminders.run_once(conn, SAT_10AM)
    (row,) = _reminders(conn, users["ravi"])
    assert row["task_title"] == "Today: 1 task · 2 overdue"
    assert row["body"].splitlines() == [
        "Due now",
        "Overdue: Late one (3 days), Slightly late (1 day)",
    ]


def test_only_overdue_tasks_still_send_a_reminder(conn, users):
    """With nothing due today the headline counts the overdue ones."""
    _task(conn, users, title="Late", due=TODAY - timedelta(days=2))
    reminders.run_once(conn, SAT_10AM)
    assert _reminders(conn, users["ravi"])[0]["task_title"] == "1 task overdue"


def test_done_future_and_other_peoples_tasks_are_left_out(conn, users):
    """Only the person's own open tasks that are due today or late count."""
    _task(conn, users, title="Finished", status="done")
    _task(conn, users, title="Tomorrow", due=TODAY + timedelta(days=1))
    _task(conn, users, title="Meera's", assignees=("meera",))
    reminders.run_once(conn, SAT_10AM)
    assert _reminders(conn, users["ravi"]) == []
    assert [r["task_title"] for r in _reminders(conn, users["meera"])] == ["Today: 1 task"]


def test_a_long_list_is_cut_with_a_count_of_the_rest(conn, users):
    """Each group names five tasks and then says how many more there are."""
    for i in range(7):
        _task(conn, users, title=f"Today {i}")
    for i in range(6):
        _task(conn, users, title=f"Late {i}", due=TODAY - timedelta(days=1))
    reminders.run_once(conn, SAT_10AM)
    lines = _reminders(conn, users["ravi"])[0]["body"].splitlines()
    assert lines[:5] == [f"Today {i}" for i in range(5)]
    assert lines[5] == "and 2 more today"
    assert lines[6].endswith(", and 1 more") and lines[6].count("Late") == 5


def test_a_day_with_nothing_due_sends_nothing_but_is_marked_handled(conn, users):
    """No notification, and the person is not looked at again that day."""
    assert reminders.run_once(conn, SAT_10AM) == 0
    assert store.reminders_due(conn, SAT_10AM) == []
    assert _user(conn, users["ravi"])["reminder_sent_on"] == TODAY.isoformat()


def test_a_second_pass_the_same_day_sends_nothing_but_the_next_day_does(conn, users):
    """One reminder a day."""
    _task(conn, users, title="Recurring concern", due=TODAY - timedelta(days=5))
    assert reminders.run_once(conn, SAT_10AM) == 1
    assert reminders.run_once(conn, SAT_10AM + timedelta(hours=1)) == 0
    assert reminders.run_once(conn, SAT_10AM + timedelta(days=1)) == 1
    assert len(_reminders(conn, users["ravi"])) == 2


def test_nothing_is_sent_before_the_persons_time(conn, users):
    """09:00 is the default; at 08:59 nobody is due, at 09:00 they are."""
    _task(conn, users, title="Task")
    early = SAT_10AM.replace(hour=8, minute=59)
    assert reminders.run_once(conn, early) == 0
    assert _user(conn, users["ravi"])["reminder_sent_on"] is None
    assert reminders.run_once(conn, SAT_10AM.replace(hour=9, minute=0)) == 1


def test_a_late_start_still_sends_the_days_reminder_once(conn, users):
    """A PC that was off all morning sends it as soon as it is back."""
    _task(conn, users, title="Task")
    assert reminders.run_once(conn, SAT_10AM.replace(hour=15)) == 1
    assert reminders.run_once(conn, SAT_10AM.replace(hour=15, minute=1)) == 0


def test_only_the_chosen_weekdays_get_a_reminder(conn, users):
    """Ravi skips Saturday (5) and Sunday (6); Meera keeps every day."""
    _task(conn, users, title="Task", assignees=("ravi", "meera"))
    store.set_reminder_schedule(conn, users["ravi"], "09:00", [0, 1, 2, 3, 4], SAT_10AM)
    reminders.run_once(conn, SAT_10AM)
    assert _reminders(conn, users["ravi"]) == []
    assert len(_reminders(conn, users["meera"])) == 1
    monday = SAT_10AM + timedelta(days=2)
    assert monday.weekday() == 0
    _task(conn, users, title="Monday task", due=monday.date())
    reminders.run_once(conn, monday)
    assert len(_reminders(conn, users["ravi"])) == 1


def test_the_nothing_mode_sends_no_reminder_and_bell_only_does_not_announce(conn, users):
    """Ravi turns reminders off; Meera keeps them in the bell only."""
    _task(conn, users, title="Task", assignees=("ravi", "meera"))
    store.set_notification_settings(conn, users["ravi"], {"reminder": "off"})
    store.set_notification_settings(conn, users["meera"], {"reminder": "inbox"})
    reminders.run_once(conn, SAT_10AM)
    assert _reminders(conn, users["ravi"]) == []
    assert _reminders(conn, users["meera"])[0]["announce"] == 0


def test_people_who_left_get_nothing(conn, users):
    """A deactivated person is skipped."""
    _task(conn, users, title="Task")
    conn.execute("UPDATE users SET is_active = 0 WHERE id = ?", (users["ravi"],))
    conn.commit()
    assert reminders.run_once(conn, SAT_10AM) == 0


def test_moving_the_time_later_after_it_fired_arms_it_again(conn, users):
    """Later than now sends again at the new time; earlier does not."""
    _task(conn, users, title="Task")
    reminders.run_once(conn, SAT_10AM)
    store.set_reminder_schedule(conn, users["ravi"], "08:00", list(range(7)), SAT_10AM)
    assert reminders.run_once(conn, SAT_10AM) == 0
    store.set_reminder_schedule(conn, users["ravi"], "17:30", list(range(7)), SAT_10AM)
    assert reminders.run_once(conn, SAT_10AM) == 0
    assert reminders.run_once(conn, SAT_10AM.replace(hour=17, minute=30)) == 1
    assert len(_reminders(conn, users["ravi"])) == 2


@pytest.mark.parametrize("time", ["25:00", "9am", "09:15", "9:00", ""])
def test_bad_times_are_rejected(conn, users, time):
    """Only HH:00 and HH:30 are accepted."""
    with pytest.raises(store.UserError):
        store.set_reminder_schedule(conn, users["ravi"], time, [1], SAT_10AM)


@pytest.mark.parametrize("days", [[], [7], [-1], [1.5], ["1"]])
def test_bad_day_lists_are_rejected(conn, users, days):
    """At least one weekday from 0 to 6 is needed."""
    with pytest.raises(store.UserError):
        store.set_reminder_schedule(conn, users["ravi"], "09:00", days, SAT_10AM)


def test_the_schedule_api_saves_and_reports_the_choice(asha, conn, users):
    """PUT then GET /me shows the new time and days; bad input is a 4xx with a message."""
    response = asha.put("/api/me/reminder-schedule", json={"time": "09:30", "days": [4, 0, 0, 2]})
    assert response.status_code == 204
    me = asha.get("/api/me").json()
    assert me["reminder_time"] == "09:30" and me["reminder_days"] == [0, 2, 4]
    bad = asha.put("/api/me/reminder-schedule", json={"time": "09:10", "days": [1]})
    assert 400 <= bad.status_code < 500 and bad.json()["error"]


def test_a_new_person_defaults_to_nine_every_day(asha):
    """Nobody has to set anything up."""
    me = asha.get("/api/me").json()
    assert me["reminder_time"] == "09:00" and me["reminder_days"] == list(range(7))


def test_meta_offers_the_reminder_kind_and_the_bell_shows_it_without_an_actor(
    asha, ravi, conn, users
):
    """The settings list names it; the bell entry reads as the headline plus the task lines."""
    kinds = {k["kind"] for k in asha.get("/api/meta").json()["notification_kinds"]}
    assert "reminder" in kinds
    _task(conn, users, title="GST return")
    reminders.run_once(conn, SAT_10AM)
    (item,) = [n for n in ravi.get("/api/notifications").json() if n["kind"] == "reminder"]
    assert item["text"] == "Today: 1 task" and item["detail"] == "GST return"
    assert item["actor"] == "" and item["task_id"] is None and item["sticky"] is True


class Recorder:
    """A stand-in for the push service."""

    def __init__(self):
        """Start empty."""
        self.sent = []

    def __call__(self, subscription, payload):
        """Remember a message."""
        self.sent.append(json.loads(payload))


def _reminder_messages(recorder):
    """Only the reminder banners among what was pushed (creating a task pushes one too)."""
    return [m for m in recorder.sent if m["tag"].startswith("reminder-")]


def _subscribe(conn, user_id):
    """Give a person a device and a recorder."""
    store.save_push_subscription(conn, user_id, "https://push.example/r", "k", "a")


def test_a_reminder_is_pushed_with_its_headline_and_a_daily_tag(app, conn, users):
    """The banner carries the count and the task lines, and replaces yesterday's."""
    rec = app.state.pusher.send = Recorder()
    _subscribe(conn, users["ravi"])
    _task(conn, users, title="GST return")
    reminders.run_once(conn, SAT_10AM)
    app.state.pusher.run_once(conn, now=NOW + timedelta(minutes=1))
    (message,) = _reminder_messages(rec)
    assert message["title"] == "Today: 1 task" and message["body"] == "GST return"
    assert message["tag"] == "reminder-2026-11-14" and message["sticky"] is True
    assert message["kind"] == "reminder" and message["task_id"] is None  # the tap opens "due soon"


def test_a_reminder_is_still_pushed_hours_late(app, conn, users):
    """A PC that woke up at noon still sends the morning's reminder."""
    rec = app.state.pusher.send = Recorder()
    _subscribe(conn, users["ravi"])
    _task(conn, users, title="GST return")
    reminders.run_once(conn, SAT_10AM)
    app.state.pusher.run_once(conn, now=NOW + timedelta(hours=3))
    assert len(_reminder_messages(rec)) == 1


def test_a_reminder_hides_task_names_when_the_person_asked_for_generic_banners(app, conn, users):
    """With names off the lock screen says only that tasks are due."""
    rec = app.state.pusher.send = Recorder()
    _subscribe(conn, users["ravi"])
    store.set_push_details(conn, users["ravi"], False)
    _task(conn, users, title="Secret client")
    reminders.run_once(conn, SAT_10AM)
    app.state.pusher.run_once(conn, now=NOW)
    (message,) = _reminder_messages(rec)
    assert message["title"] == push.GENERIC_TITLE
    assert message["body"] == push.REMINDER_BODY
    assert "Secret" not in json.dumps(message)
