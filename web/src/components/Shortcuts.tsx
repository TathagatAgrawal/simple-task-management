// The keyboard shortcuts sheet: opened with "?" or from the account menu, with a box to filter it.
import { useSignal } from "@preact/signals";
import { filterShortcuts, SHORTCUT_GROUPS } from "../keys";
import { CloseButton } from "./Modal";
import { Kbd } from "./Kbd";

export function ShortcutsSheet() {
  const query = useSignal("");
  const groups = filterShortcuts(SHORTCUT_GROUPS, query.value);
  return (
    <div id="shortcuts">
      <h2 id="shortcuts-title">Keyboard shortcuts</h2>
      <input
        type="search"
        class="shortcuts-filter"
        placeholder="Find a shortcut"
        aria-label="Find a shortcut"
        value={query.value}
        onInput={(e) => (query.value = e.currentTarget.value)}
        autofocus
      />
      <p class="muted small">
        The single keys only work when you aren't typing in a box, so they never get in the way of writing.
      </p>
      {groups.map((group) => (
        <section key={group.title} class="shortcut-group" aria-label={group.title}>
          <h3 class="nset-section">{group.title}</h3>
          <ul class="shortcut-list">
            {group.items.map((item) => (
              <li key={item.what + item.keys.join("")}>
                <span class="shortcut-what">
                  {item.what}
                  {item.when && <span class="muted small"> · {item.when}</span>}
                </span>
                <Kbd keys={item.keys} spoken />
              </li>
            ))}
          </ul>
        </section>
      ))}
      {!groups.length && <p class="muted">No shortcut matches “{query.value}”.</p>}
      <CloseButton label="Done" />
    </div>
  );
}
