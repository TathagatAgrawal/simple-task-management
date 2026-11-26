// A shortcut drawn as key caps, written for this computer (⌘ on a Mac, Ctrl on Windows).
import { keyLabels } from "../keys";

/** The keys of one shortcut as small key caps. Decorative by default, because the control names its own shortcut. */
export function Kbd({ keys, spoken }: { keys: readonly string[]; spoken?: boolean }) {
  return (
    <span class="keys" aria-hidden={spoken ? undefined : "true"}>
      {keyLabels(keys).map((label, i) => (
        <kbd key={i}>{label}</kbd>
      ))}
    </span>
  );
}
