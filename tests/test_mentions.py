"""Tests for @mentions and #task references in notes and comments."""

from conftest import move, new_task

from simple_task_management import store


def _kinds(conn):
    """Every notification as ``(recipient username, kind, task id)``, oldest first."""
    return [
        (r["username"], r["kind"], r["task_id"])
        for r in conn.execute(
            "SELECT u.username, n.kind, n.task_id FROM notifications n "
            "JOIN users u ON u.id = n.user_id ORDER BY n.id"
        )
    ]


def _clear(conn):
    """Forget the notifications so far, so a test sees only what comes next."""
    conn.execute("DELETE FROM notifications")
    conn.commit()


def _comment(client, task_id, body):
    """Post a comment through the API."""
    response = client.post(f"/api/tasks/{task_id}/updates", json={"body": body})
    assert response.status_code in (200, 201), response.text


def test_a_mention_notifies_someone_who_is_not_on_the_task(asha, conn, users):
    """Tagging a person tells them, even though they are not an assignee."""
    task = new_task(asha, assignee_ids=[users["asha"]])
    _comment(asha, task, "Please look at this @meera")
    assert _kinds(conn) == [("meera", "mentioned", task)]
    body = conn.execute("SELECT body FROM notifications").fetchone()[0]
    assert body == "mentioned you: Please look at this @meera"


def test_a_tagged_assignee_hears_once_not_twice(asha, conn, users):
    """Someone on the task who is also tagged gets the mention instead of the generic comment."""
    task = new_task(asha, assignee_ids=[users["asha"], users["ravi"], users["meera"]])
    _clear(conn)
    _comment(asha, task, "@ravi can you check")
    assert sorted(_kinds(conn)) == [("meera", "comment", task), ("ravi", "mentioned", task)]


def test_tagging_yourself_notifies_nobody(asha, conn, users):
    """You are never told about your own tag."""
    task = new_task(asha)
    _comment(asha, task, "note to self @asha")
    assert _kinds(conn) == []


def test_tags_find_people_at_the_end_of_a_sentence_and_ignore_the_rest(asha, conn, users):
    """Trailing punctuation is fine; an email address, an unknown name and a removed person are not tags."""
    task = new_task(asha)
    store.remove_person(
        conn, conn.execute("SELECT * FROM users WHERE username='asha'").fetchone(), users["meera"]
    )
    _comment(asha, task, "Thanks @ravi. Write to ravi@example.com and @nobody and @meera")
    assert _kinds(conn) == [("ravi", "mentioned", task)]


def test_a_note_tag_notifies_only_when_it_is_new(asha, conn, users):
    """Saving the notes again with the same tag does nothing; a second tag tells only that person."""
    task = new_task(asha)
    asha.patch(f"/api/tasks/{task}", json={"notes": "Ask @meera"})
    assert _kinds(conn) == [("meera", "mentioned", task)]
    _clear(conn)
    asha.patch(f"/api/tasks/{task}", json={"notes": "Ask @meera about this"})
    assert _kinds(conn) == []
    asha.patch(f"/api/tasks/{task}", json={"notes": "Ask @meera and @ravi"})
    assert _kinds(conn) == [("ravi", "mentioned", task)]


def test_a_tagged_assignee_gets_the_mention_instead_of_edited_notes(asha, conn, users):
    """An assignee tagged in an edit of the notes is not also told the notes were edited."""
    task = new_task(asha, assignee_ids=[users["ravi"], users["meera"]])
    _clear(conn)
    asha.patch(f"/api/tasks/{task}", json={"notes": "@ravi first"})
    assert sorted(_kinds(conn)) == [("meera", "changed", task), ("ravi", "mentioned", task)]


def test_a_task_made_with_notes_tells_the_tagged_but_not_the_assigned(asha, conn, users):
    """At creation, an assignee hears "assigned"; someone only tagged hears the mention."""
    task = new_task(asha, assignee_ids=[users["ravi"]], notes="Ask @ravi and @meera")
    assert sorted(_kinds(conn)) == [("meera", "mentioned", task), ("ravi", "assigned", task)]


def test_a_reference_adds_a_line_and_a_notification_to_the_other_task(asha, conn, users):
    """Writing #2 in task 1 puts a "referred to this" line in task 2 and tells the people on it."""
    one = new_task(asha, title="Board minutes", assignee_ids=[users["asha"]])
    two = new_task(asha, title="GSTR-3B", assignee_ids=[users["ravi"]])
    _clear(conn)
    _comment(asha, one, f"Blocked until #{two}")
    assert _kinds(conn) == [("ravi", "referenced", two)]
    events = [u["body"] for u in store.thread(conn, two) if u["kind"] == "event"]
    assert events[-1] == f"referred to this in #{one} “Board minutes”"
    assert [(r["id"], r["title"]) for r in store.mentioned_in(conn, two)] == [
        (one, "Board minutes")
    ]


def test_the_same_reference_again_does_nothing(asha, conn, users):
    """Referring to the same task from the same place a second time adds no line and no notification."""
    one = new_task(asha, assignee_ids=[users["asha"]])
    two = new_task(asha, assignee_ids=[users["ravi"]])
    _comment(asha, one, f"See #{two}")
    _clear(conn)
    lines = len(store.thread(conn, two))
    _comment(asha, one, f"Again, #{two}")
    assert _kinds(conn) == []
    assert len(store.thread(conn, two)) == lines


def test_references_to_nothing_or_to_itself_or_an_entity_are_ignored(asha, conn, users):
    """A number that is no task, the task's own number, and &#39; do not count."""
    one = new_task(asha)
    _comment(asha, one, f"#999 and #{one} and it&#39;s fine")
    assert conn.execute("SELECT COUNT(*) FROM task_refs").fetchone()[0] == 0


def test_notes_references_come_and_go_with_the_notes(asha, conn, users):
    """Taking a reference out of the notes removes it, and putting it back announces it again."""
    one = new_task(asha)
    two = new_task(asha, assignee_ids=[users["ravi"]])
    asha.patch(f"/api/tasks/{one}", json={"notes": f"See #{two}"})
    assert [r["id"] for r in store.mentioned_in(conn, two)] == [one]
    asha.patch(f"/api/tasks/{one}", json={"notes": "Nothing now"})
    assert store.mentioned_in(conn, two) == []
    _clear(conn)
    asha.patch(f"/api/tasks/{one}", json={"notes": f"See #{two} again"})
    assert _kinds(conn) == [("ravi", "referenced", two)]


def test_deleting_a_task_takes_its_references_away(asha, conn, users):
    """References from a deleted task vanish with it."""
    one = new_task(asha)
    two = new_task(asha)
    _comment(asha, one, f"See #{two}")
    asha.delete(f"/api/tasks/{one}")
    assert store.mentioned_in(conn, two) == []


def test_the_task_and_the_board_report_references_and_tags(asha, conn, users):
    """The task shows where it is mentioned; each card lists who it tags and what it refers to."""
    one = new_task(asha, title="Source")
    two = new_task(asha, title="Target")
    _comment(asha, one, f"@meera see #{two}")
    target = asha.get(f"/api/tasks/{two}").json()
    assert target["mentioned_in"] == [{"id": one, "title": "Source", "status": "todo"}]
    cards = {
        c["id"]: c
        for column in asha.get("/api/board", params={"who": "all"}).json().values()
        for c in column
    }
    assert cards[one]["mentions"] == [users["meera"]]
    assert cards[one]["refs"] == [two]
    assert cards[two]["refs"] == []


def test_the_two_new_kinds_default_to_alert_and_can_be_turned_off(asha, ravi, conn, users):
    """Mentions and references are settings like the others, and "off" stops them for that person."""
    settings = store.notification_settings(conn, users["meera"])
    assert settings["mentioned"] == settings["referenced"] == "alert"
    ravi.patch("/api/me/notification-settings", json={"mentioned": "off", "referenced": "off"})
    one = new_task(asha, assignee_ids=[users["asha"]])
    two = new_task(asha, assignee_ids=[users["ravi"]])
    _clear(conn)
    _comment(asha, one, f"@ravi see #{two}")
    assert _kinds(conn) == []


def test_a_mention_stays_on_screen_until_dismissed():
    """Mentions are sticky, like assignments, because someone asked for you."""
    assert store.is_sticky("mentioned", "mentioned you: hello")
    assert not store.is_sticky("referenced", "referred to this task in #1")


def test_the_next_occurrence_keeps_the_links_without_telling_anyone_again(asha, conn, users):
    """A repeating task's notes are copied: the tags and references are indexed but nobody is re-notified."""
    other = new_task(asha, title="Other")
    task = new_task(asha, repeat="monthly", notes=f"@meera see #{other}")
    _clear(conn)
    move(asha, task, "done")
    nxt = conn.execute("SELECT id FROM tasks WHERE prev_task_id = ?", (task,)).fetchone()[0]
    assert (
        conn.execute("SELECT user_id FROM task_mentions WHERE task_id = ?", (nxt,)).fetchone()[0]
        == users["meera"]
    )
    assert [r["id"] for r in store.mentioned_in(conn, other)] == [task, nxt]
    assert all(kind not in ("mentioned", "referenced") for _, kind, _ in _kinds(conn))
