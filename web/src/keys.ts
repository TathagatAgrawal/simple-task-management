// Keyboard shortcut labels that follow the operating system, and the one list the shortcuts sheet is drawn from.

/** Labels for the named keys on a Mac, where shortcuts use symbols. */
const MAC_LABELS: Record<string, string> = {
  Mod: "⌘",
  Shift: "⇧",
  Alt: "⌥",
  Enter: "↵",
  Esc: "esc",
  Backspace: "⌫",
  Tab: "⇥",
  Up: "↑",
  Down: "↓",
  Left: "←",
  Right: "→",
};

/** Labels for the named keys on Windows and Linux, where shortcuts use words. */
const OTHER_LABELS: Record<string, string> = {
  Mod: "Ctrl",
  Shift: "Shift",
  Alt: "Alt",
  Enter: "Enter",
  Esc: "Esc",
  Backspace: "Backspace",
  Tab: "Tab",
  Up: "↑",
  Down: "↓",
  Left: "←",
  Right: "→",
};

type NavigatorLike = { platform?: string; userAgent?: string; userAgentData?: { platform?: string } };

/** True when the browser is running on an Apple operating system (macOS, iPadOS or iOS). */
export function detectMac(nav: NavigatorLike | undefined): boolean {
  if (!nav) return false;
  const platform = nav.userAgentData?.platform || nav.platform || nav.userAgent || "";
  return /mac|iphone|ipad|ipod/i.test(platform);
}

/** Decided once, when the page loads: every label on the page agrees about it. */
export const IS_MAC = detectMac(typeof navigator === "undefined" ? undefined : navigator);

/**
 * One key as it should be written for this computer: "Mod" is ⌘ or Ctrl, "Enter" is ↵ or Enter, and a
 * single letter is shown in capitals. Anything else (such as "[" or "/") is shown as it is.
 */
export function keyLabel(token: string, mac: boolean = IS_MAC): string {
  const named = (mac ? MAC_LABELS : OTHER_LABELS)[token];
  if (named) return named;
  return token.length === 1 ? token.toUpperCase() : token;
}

/** A shortcut as the list of labels to draw, one per key cap. */
export function keyLabels(keys: readonly string[], mac: boolean = IS_MAC): string[] {
  return keys.map((k) => keyLabel(k, mac));
}

/** A shortcut as one piece of text, for tooltips and spoken hints: "Ctrl+Enter" or "⌘↵". */
export function keysText(keys: readonly string[], mac: boolean = IS_MAC): string {
  return keyLabels(keys, mac).join(mac ? "" : "+");
}

/** The view a "G then letter" shortcut goes to: G O (Overview), G B (Board), G I (Inbox). */
export function goTarget(key: string): "overview" | "board" | "inbox" | null {
  const k = key.toLowerCase();
  return k === "o" ? "overview" : k === "b" ? "board" : k === "i" ? "inbox" : null;
}

export type Shortcut = {
  keys: readonly string[];
  /** What the keys do. */
  what: string;
  /** Where they work, when that isn't "anywhere". */
  when?: string;
};

export type ShortcutGroup = { title: string; items: readonly Shortcut[] };

/** Every shortcut the board has, in the order the sheet shows them. Add new ones here and they appear everywhere. */
export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  {
    title: "Anywhere on the board",
    items: [
      { keys: ["Mod", "K"], what: "Open the command menu", when: "Find a task or run any action" },
      { keys: ["N"], what: "Start a new task" },
      { keys: ["/"], what: "Go to the search box" },
      { keys: ["M"], what: "Switch between my tasks and everyone's" },
      { keys: ["?"], what: "Show this list of shortcuts" },
      { keys: ["Z"], what: "Undo the last change", when: "While the Undo bar is showing" },
      { keys: ["Esc"], what: "Close the open task, window or list", when: "Or clear the search box" },
    ],
  },
  {
    title: "Move around",
    items: [
      { keys: ["G", "O"], what: "Go to the Overview", when: "Press G, then O" },
      { keys: ["G", "B"], what: "Go to the Board" },
      { keys: ["G", "I"], what: "Go to the Inbox" },
      { keys: ["Mod", "\\"], what: "Fold or open the sidebar" },
    ],
  },
  {
    title: "On a card",
    items: [
      { keys: ["Tab"], what: "Move to the next card", when: "Shift+Tab goes back" },
      { keys: ["Up"], what: "Move to the card above", when: "Down, Left and Right work too" },
      { keys: ["Enter"], what: "Open the task" },
      { keys: ["S"], what: "Change its status", when: "Then 1, 2 or 3" },
      { keys: ["A"], what: "Assign people to it" },
      { keys: ["D"], what: "Set its due date", when: "Then 1 to 4 for today, tomorrow, next Monday, in a week" },
      { keys: ["Mod", "Enter"], what: "Mark it done" },
      { keys: ["["], what: "Move it to the previous column" },
      { keys: ["]"], what: "Move it to the next column", when: "The Undo bar stays for a few seconds" },
    ],
  },
  {
    title: "Adding a task",
    items: [
      { keys: ["Enter"], what: "Create it", when: "Type @person, a date such as fri or 15 dec, and monthly" },
      { keys: ["Shift", "Enter"], what: "Create it and add another" },
      { keys: ["Mod", "Enter"], what: "Open the full form with what you typed" },
      { keys: ["Tab"], what: "Pick the person after @" },
    ],
  },
  {
    title: "In an open task",
    items: [
      { keys: ["S"], what: "Change its status", when: "Also D for due date, A to assign, R for repeat" },
      { keys: ["E"], what: "Edit the notes" },
      { keys: ["J"], what: "Open the next task in the column", when: "K opens the previous one" },
      { keys: ["Enter"], what: "Save the title", when: "While editing the title" },
      { keys: ["Mod", "Enter"], what: "Post your update", when: "In the update box" },
    ],
  },
];

/** The groups with only the shortcuts that match what someone typed in the sheet's filter box. */
export function filterShortcuts(groups: readonly ShortcutGroup[], query: string, mac: boolean = IS_MAC): ShortcutGroup[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...groups];
  return groups
    .map((group) => ({
      title: group.title,
      items: group.items.filter((item) => {
        const haystack = `${group.title} ${item.what} ${item.when ?? ""} ${keysText(item.keys, mac)}`.toLowerCase();
        return words.every((w) => haystack.includes(w));
      }),
    }))
    .filter((group) => group.items.length > 0);
}
