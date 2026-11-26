// The sidebar of the computer layout: the three views, Help and the account menu. Who's tasks to show is a
// filter, so it stays in the top bar beside the search box.
// It folds down to a rail of icons (toggleSidebar); a phone has the bottom bar instead.
import { setTab, sidebarCollapsed, tab, toggleSidebar, unread } from "../state";
import type { View } from "../util";
import { UserMenu } from "./Chrome";
import { Icon, type IconName } from "./Icon";
import { toggleCommands } from "./CommandMenu";
import { Kbd } from "./Kbd";
import { CountBadge } from "./Notifications";

const VIEW_ITEMS: { view: View; label: string; icon: IconName; keys: string[] }[] = [
  { view: "overview", label: "Overview", icon: "overview", keys: ["G", "O"] },
  { view: "board", label: "Board", icon: "board", keys: ["G", "B"] },
  { view: "inbox", label: "Inbox", icon: "inbox", keys: ["G", "I"] },
];

function ViewItem({ view, label, icon, keys }: (typeof VIEW_ITEMS)[number]) {
  const count = view === "inbox" ? unread.value : 0;
  return (
    <button
      type="button"
      class="side-item"
      aria-current={tab.value === view ? "page" : undefined}
      title={sidebarCollapsed.value ? `${label}${count ? ` (${count} unread)` : ""}` : undefined}
      onClick={() => setTab(view)}
    >
      <Icon name={icon} size={17} />
      <span class="nav-label">{label}</span>
      <CountBadge count={count} class="side-badge" />
      <span class="side-keys">
        <Kbd keys={keys} />
      </span>
    </button>
  );
}

export function Sidebar() {
  const collapsed = sidebarCollapsed.value;
  return (
    <aside class="sidebar" aria-label="Main">
      <div class="side-top">
        <span class="brand">Tasks</span>
        <button
          type="button"
          class="iconbtn collapse-btn"
          aria-label={collapsed ? "Open the sidebar" : "Fold the sidebar"}
          aria-expanded={!collapsed}
          aria-keyshortcuts="Control+\ Meta+\"
          title={collapsed ? "Open the sidebar" : "Fold the sidebar"}
          onClick={toggleSidebar}
        >
          <Icon name="panel" size={17} />
        </button>
      </div>
      <button
        type="button"
        class="side-item side-cmd"
        aria-keyshortcuts="Control+K Meta+K"
        title={collapsed ? "Search and commands" : undefined}
        onClick={toggleCommands}
      >
        <Icon name="bolt" size={17} />
        <span class="nav-label">Search and commands</span>
        <span class="side-keys shown">
          <Kbd keys={["Mod", "K"]} />
        </span>
      </button>
      <div class="side-scroll">
        <nav aria-label="Views">
          {VIEW_ITEMS.map((item) => (
            <ViewItem key={item.view} {...item} />
          ))}
        </nav>
      </div>
      <div class="side-foot">
        <a class="side-item" href="/help" target="_blank" rel="noopener" title={collapsed ? "Help" : undefined}>
          <Icon name="help" size={17} />
          <span class="nav-label">Help</span>
        </a>
        <UserMenu />
      </div>
    </aside>
  );
}
