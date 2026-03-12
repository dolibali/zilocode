import { createMemo, createSignal, onCleanup, onMount } from "solid-js"
import { ChatView } from "../src/components/ChatView"
import { PermissionDialog } from "../src/components/PermissionDialog"
import { useSession, SessionProvider } from "../src/context/session"
import { useVSCode, VSCodeProvider } from "../src/context/vscode"
import type { AgentManagerStatePayload, ExtensionMessage, WorktreeStats } from "../src/types/messages"
import { NewWorktreeDialog } from "./components/NewWorktreeDialog"
import { SessionTabs } from "./components/SessionTabs"
import { WorktreeList } from "./components/WorktreeList"
import "../src/styles/chat.css"
import "./agent-manager.css"

const emptyState: AgentManagerStatePayload = {
  worktrees: [],
  sessions: [],
}

const AgentManagerContent = () => {
  const vscode = useVSCode()
  const session = useSession()

  const [state, setState] = createSignal<AgentManagerStatePayload>(emptyState)
  const [selectedWorktreeID, setSelectedWorktreeID] = createSignal<string>()
  const [stats, setStats] = createSignal<Record<string, WorktreeStats>>({})
  const [setupMessage, setSetupMessage] = createSignal<string>("")
  const [showDialog, setShowDialog] = createSignal(false)

  const sessionsInScope = createMemo(() => {
    const worktreeID = selectedWorktreeID()
    const all = state().sessions
    if (!worktreeID) {
      return all.filter((item) => item.worktreeId === null)
    }

    return all.filter((item) => item.worktreeId === worktreeID)
  })

  const currentStatus = createMemo(() => {
    const id = session.currentSessionID()
    if (!id) {
      return "idle"
    }
    return session.statusBySession()[id] ?? "idle"
  })

  onMount(() => {
    const unsubscribe = vscode.onMessage((message: ExtensionMessage) => {
      if (message.type === "agentManager.state") {
        setState(message.state)
        if (!selectedWorktreeID() && message.state.worktrees.length > 0) {
          setSelectedWorktreeID(message.state.worktrees[0].id)
        }
        return
      }

      if (message.type === "agentManager.worktreeStats") {
        const next: Record<string, WorktreeStats> = {}
        for (const stat of message.stats) {
          next[stat.worktreeId] = stat
        }
        setStats(next)
        return
      }

      if (message.type === "agentManager.worktreeSetup") {
        setSetupMessage(message.message)
      }
    })

    vscode.postMessage({ type: "webviewReady" })
    vscode.postMessage({ type: "agentManager.requestState" })
    vscode.postMessage({ type: "loadSessions" })

    onCleanup(() => {
      unsubscribe()
    })
  })

  return (
    <div class="agent-layout">
      <header class="status-bar">
        <span class={`dot ${session.connectionState()}`} />
        <span>Agent Manager</span>
        <button class="primary" onClick={() => setShowDialog(true)}>
          + Worktree
        </button>
        <button onClick={() => vscode.postMessage({ type: "agentManager.requestState" })}>Refresh</button>
      </header>

      <div class="agent-main">
        <WorktreeList
          worktrees={state().worktrees}
          sessions={state().sessions}
          selectedWorktreeId={selectedWorktreeID()}
          onSelect={(worktreeId) => setSelectedWorktreeID(worktreeId)}
          onDelete={(worktreeId) => vscode.postMessage({ type: "agentManager.deleteWorktree", worktreeId })}
        />

        <section class="agent-chat-column">
          <SessionTabs
            sessions={sessionsInScope()}
            currentSessionID={session.currentSessionID()}
            onSelect={(sessionID) => session.selectSession(sessionID)}
            onShowTerminal={(sessionID) => vscode.postMessage({ type: "agentManager.showTerminal", sessionID })}
          />

          <div class="setup-message">{setupMessage()}</div>

          <ChatView
            messages={session.messages()}
            status={currentStatus()}
            onSend={(text) => session.sendMessage(text)}
            onCancel={() => session.cancelSession()}
          />
        </section>
      </div>

      <PermissionDialog
        permission={session.permissions()[0]}
        onRespond={(permissionID, allowed) => session.respondToPermission(permissionID, allowed)}
      />

      <NewWorktreeDialog
        open={showDialog()}
        onClose={() => setShowDialog(false)}
        onCreate={(baseBranch, branchName) =>
          vscode.postMessage({ type: "agentManager.createWorktree", baseBranch, branchName })
        }
      />
    </div>
  )
}

export default function AgentManagerApp() {
  return (
    <VSCodeProvider>
      <SessionProvider>
        <AgentManagerContent />
      </SessionProvider>
    </VSCodeProvider>
  )
}
