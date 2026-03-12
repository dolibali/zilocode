import { createMemo } from "solid-js"
import { SessionList } from "./components/SessionList"
import { ChatView } from "./components/ChatView"
import { PermissionDialog } from "./components/PermissionDialog"
import { useSession, SessionProvider } from "./context/session"
import { VSCodeProvider } from "./context/vscode"
import "./styles/chat.css"

const AppContent = () => {
  const session = useSession()

  const currentStatus = createMemo(() => {
    const current = session.currentSessionID()
    if (!current) {
      return "idle"
    }

    return session.statusBySession()[current] ?? "idle"
  })

  return (
    <div class="layout">
      <header class="status-bar">
        <span class={`dot ${session.connectionState()}`} />
        <span>Connection: {session.connectionState()}</span>
        <button onClick={() => session.refreshSessions()}>Refresh</button>
      </header>

      <div class="content">
        <SessionList
          sessions={session.sessions()}
          currentSessionID={session.currentSessionID()}
          statusBySession={session.statusBySession()}
          onSelect={(sessionID) => session.selectSession(sessionID)}
          onNewSession={() => session.createSession()}
        />

        <ChatView
          messages={session.messages()}
          status={currentStatus()}
          onSend={(text) => session.sendMessage(text)}
          onCancel={() => session.cancelSession()}
        />
      </div>

      <PermissionDialog
        permission={session.permissions()[0]}
        onRespond={(permissionID, allowed) => session.respondToPermission(permissionID, allowed)}
      />
    </div>
  )
}

export default function App() {
  return (
    <VSCodeProvider>
      <SessionProvider>
        <AppContent />
      </SessionProvider>
    </VSCodeProvider>
  )
}
