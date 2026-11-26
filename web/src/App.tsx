// The whole page: sign-in, set-password, or the board, depending on who's signed in.
import { Login, SetPassword } from "./components/Auth";
import { BoardView, Summary } from "./components/Board";
import { AlertsView, Banner, CardActions, MeView, TabBar, TopBar, UndoBar } from "./components/Chrome";
import { CardMenu } from "./components/CardMenu";
import { CommandMenu } from "./components/CommandMenu";
import { ConfirmDialog } from "./components/Confirm";
import { PasswordForm, PeopleDialog, UpdatesDialog } from "./components/Dialogs";
import { Modal } from "./components/Modal";
import { NewTask } from "./components/QuickAdd";
import { ScopeRow, ScopeSheet } from "./components/Scope";
import { Sidebar } from "./components/Sidebar";
import { BellPanel, NotificationSettings, Toasts } from "./components/Notifications";
import { FilterBar } from "./components/Search";
import { ShortcutsSheet } from "./components/Shortcuts";
import { showsAsPage, TaskDrawer, TaskPage } from "./components/TaskDrawer";
import { me, modal, openTaskId, sidebarCollapsed } from "./state";

export function App() {
  const user = me.value;
  let page = null;
  if (user === null) page = <Login />;
  else if (user && user.must_change_password) page = <SetPassword name={user.name} />;
  else if (user) {
    page = (
      <>
        <div class={`shell${sidebarCollapsed.value ? " collapsed" : ""}`}>
          <Sidebar />
          <div class={`shell-main${showsAsPage() ? " on-task" : ""}`}>
            <TopBar />
            <ScopeRow />
            <FilterBar />
            <BellPanel />
            <Toasts />
            <main>
              <Summary />
              <BoardView />
              <AlertsView />
              <MeView />
            </main>
            {showsAsPage() && <TaskPage />}
          </div>
        </div>
        <TabBar />
        <UndoBar />
        {openTaskId.value === null && <CardMenu />}
        <CardActions />
        <TaskDrawer />
        <Modal name="new-task" variant="quick" labelledBy="new-task-title">
          <NewTask />
        </Modal>
        <Modal name="password" labelledBy="password-title">
          <PasswordForm />
        </Modal>
        <Modal name="commands" variant="cmd" labelledBy="commands-title">
          <CommandMenu />
        </Modal>
        <Modal name="scope" labelledBy="scope-title">
          <ScopeSheet />
        </Modal>
        <Modal name="shortcuts" labelledBy="shortcuts-title">
          <ShortcutsSheet />
        </Modal>
        <Modal name="notif-settings" labelledBy="notif-settings-title">
          <NotificationSettings />
          <div class="row end">
            <CloseDone />
          </div>
        </Modal>
        {user.is_admin && (
          <Modal name="people" wide labelledBy="people-title">
            <PeopleDialog />
          </Modal>
        )}
        {user.is_admin && (
          <Modal name="updates" wide labelledBy="updates-title">
            <UpdatesDialog />
          </Modal>
        )}
        <ConfirmDialog />
      </>
    );
  }
  return (
    <>
      <Banner />
      {page}
    </>
  );
}

function CloseDone() {
  return (
    <button class="btn" type="button" onClick={() => (modal.value = null)}>
      Done
    </button>
  );
}
