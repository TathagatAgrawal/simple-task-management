// "Whose tasks": the scope row under the header on a computer, and the sheet behind the header pill on a phone.
import { MINE, EVERYONE, toggleUnassigned, togglePerson, scopeLabel } from "../scope";
import { removeKey } from "../query";
import { board, hasAssigneeFilter, modal, people, scope, scopedBoard, search, setScope, setSearch, summary } from "../state";
import { Avatar } from "./bits";
import { Icon } from "./Icon";
import { CloseButton } from "./Modal";

const count = (b: { todo: unknown[]; doing: unknown[]; done: unknown[] } | null) => (b ? b.todo.length + b.doing.length + b.done.length : 0);
const firstName = (name: string) => name.split(" ")[0]!;

/** The header's scope choices: Mine or Everyone, a toggle for each person (several at once), and Unassigned. */
export function ScopeRow() {
  if (hasAssigneeFilter.value) {
    return (
      <div class="scope-row">
        <p class="scope-hint scope-note">
          <Icon name="search" size={14} /> The search box is choosing whose tasks to show.
          <button type="button" class="linkbtn" onClick={() => setSearch(removeKey(search.value, "assignee"))}>
            Use the buttons instead
          </button>
        </p>
      </div>
    );
  }
  const s = scope.value;
  const shown = count(scopedBoard.value);
  const all = count(board.value);
  const data = summary.value;
  const hidden = data ? Math.max(0, data.firm_overdue - data.overdue.length) : 0;
  return (
    <div class="scope-row">
      <div class="scope-main" role="group" aria-label="Whose tasks">
        <div class="seg-c" role="group" aria-label="Mine or everyone">
          <button type="button" aria-pressed={s.mode === "mine"} onClick={() => setScope(MINE)} aria-keyshortcuts="m">
            Mine
          </button>
          <button type="button" aria-pressed={s.mode === "everyone"} onClick={() => setScope(EVERYONE)} aria-keyshortcuts="m">
            Everyone
          </button>
        </div>
        {people.value.map((p) => (
          <button
            key={p.id}
            type="button"
            class="avt"
            aria-pressed={s.mode === "custom" && s.people.includes(p.id)}
            title={`Show ${firstName(p.name)}'s tasks (pick more than one)`}
            onClick={() => setScope(togglePerson(s, p.id))}
          >
            <Avatar id={p.id} name={p.name} /> {firstName(p.name)}
          </button>
        ))}
        <button
          type="button"
          class="avt avt-ico"
          aria-pressed={s.mode === "custom" && s.unassigned}
          title="Show tasks nobody has been given"
          onClick={() => setScope(toggleUnassigned(s))}
        >
          <Icon name="circle" size={14} /> Unassigned
        </button>
        <span class="scope-end">
          {s.mode !== "everyone" && !search.value.trim() && (
            <span class="scope-count" aria-live="polite">
              Showing {shown} of {all} tasks
            </span>
          )}
          {s.mode !== "mine" && (
            <button type="button" class="linkbtn" onClick={() => setScope(MINE)}>
              Back to mine
            </button>
          )}
        </span>
      </div>
      {hidden > 0 && (
        <p class="scope-hint">
          <Icon name="alert" size={14} /> {hidden} more {hidden === 1 ? "is" : "are"} overdue for other people.
          <button type="button" class="linkbtn" onClick={() => setScope(EVERYONE)}>
            Show everyone
          </button>
        </p>
      )}
    </div>
  );
}

/** The phone's header pill: what is being shown, and a tap to change it. */
export function ScopePill() {
  const names = Object.fromEntries(people.value.map((p) => [p.id, firstName(p.name)]));
  return (
    <button type="button" class="scope-pill" aria-haspopup="dialog" onClick={() => (modal.value = "scope")}>
      {scopeLabel(scope.value, names)} <Icon name="chevron" size={14} />
    </button>
  );
}

/** The phone's sheet of the same choices: Mine, each person, Unassigned and Everyone, with ticks. */
export function ScopeSheet() {
  const s = scope.value;
  const row = (label: string, on: boolean, onClick: () => void, lead: preact.ComponentChildren) => (
    <button type="button" class="scope-opt" aria-pressed={on} onClick={onClick}>
      {lead}
      <span class="scope-opt-label">{label}</span>
      {on && <Icon name="check" size={18} />}
    </button>
  );
  return (
    <div id="scope-sheet">
      <h2 id="scope-title">Whose tasks</h2>
      {row("Mine", s.mode === "mine", () => setScope(MINE), <Icon name="user" size={18} />)}
      {people.value.map((p) =>
        row(p.name, s.mode === "custom" && s.people.includes(p.id), () => setScope(togglePerson(s, p.id)), <Avatar id={p.id} name={p.name} />),
      )}
      {row("Unassigned", s.mode === "custom" && s.unassigned, () => setScope(toggleUnassigned(s)), <Icon name="circle" size={18} />)}
      {row("Everyone", s.mode === "everyone", () => setScope(EVERYONE), <Icon name="users" size={18} />)}
      <CloseButton label="Done" />
    </div>
  );
}
