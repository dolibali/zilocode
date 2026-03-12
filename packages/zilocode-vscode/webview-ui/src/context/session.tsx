import { createContext, createMemo, createSignal, onCleanup, onMount, type Accessor, type ParentComponent, useContext } from "solid-js"
import { createStore, produce } from "solid-js/store"
import { useVSCode } from "./vscode"
import type {
  ConnectionState,
  ExtensionMessage,
  PermissionRequestMessage,
  SessionInfo,
  SessionStatusType,
  WebviewMessageItem,
} from "../types/messages"

interface SessionContextValue {
  connectionState: Accessor<ConnectionState>
  sessions: Accessor<SessionInfo[]>
  currentSessionID: Accessor<string | undefined>
  messages: Accessor<WebviewMessageItem[]>
  statusBySession: Accessor<Record<string, SessionStatusType>>
  permissions: Accessor<PermissionRequestMessage[]>
  sendMessage: (text: string) => void
  cancelSession: () => void
  createSession: (text?: string) => void
  selectSession: (sessionID: string) => void
  respondToPermission: (permissionID: string, allowed: boolean) => void
  refreshSessions: () => void
}

const SessionContext = createContext<SessionContextValue>()

function upsertSession(list: SessionInfo[], next: SessionInfo): SessionInfo[] {
  const index = list.findIndex((session) => session.id === next.id)
  if (index === -1) {
    return [next, ...list]
  }

  const clone = list.slice()
  clone[index] = next
  return clone
}

export const SessionProvider: ParentComponent = (props) => {
  const vscode = useVSCode()

  const [connectionState, setConnectionState] = createSignal<ConnectionState>("connecting")
  const [sessions, setSessions] = createSignal<SessionInfo[]>([])
  const [currentSessionID, setCurrentSessionID] = createSignal<string>()
  const [permissions, setPermissions] = createSignal<PermissionRequestMessage[]>([])

  const [statusMap, setStatusMap] = createStore<Record<string, SessionStatusType>>({})
  const [messagesBySession, setMessagesBySession] = createStore<Record<string, WebviewMessageItem[]>>({})

  const messages = createMemo(() => {
    const sessionID = currentSessionID()
    if (!sessionID) {
      return []
    }
    return messagesBySession[sessionID] ?? []
  })

  const removePermission = (permissionID: string): void => {
    setPermissions((queue) => queue.filter((item) => item.id !== permissionID))
  }

  const onMessage = (message: ExtensionMessage): void => {
    switch (message.type) {
      case "connectionState":
        setConnectionState(message.state)
        return

      case "sessionsLoaded": {
        const sorted = [...message.sessions].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
        setSessions(sorted)
        if (!currentSessionID() && sorted.length > 0) {
          setCurrentSessionID(sorted[0].id)
          vscode.postMessage({ type: "loadMessages", sessionID: sorted[0].id })
        }
        return
      }

      case "sessionCreated":
      case "sessionUpdated": {
        setSessions((previous) => upsertSession(previous, message.session))
        if (!currentSessionID()) {
          setCurrentSessionID(message.session.id)
        }
        return
      }

      case "messagesLoaded":
        setMessagesBySession(message.sessionID, message.messages)
        return

      case "messageCreated": {
        const created = message.message
        setMessagesBySession(
          created.sessionID,
          produce((items) => {
            const existing = items.findIndex((item) => item.id === created.id)
            if (existing === -1) {
              items.push(created)
            } else {
              items[existing] = { ...items[existing], ...created }
            }
          }),
        )
        return
      }

      case "partUpdated": {
        const part = message.part
        setMessagesBySession(
          message.sessionID,
          produce((items) => {
            let messageIndex = items.findIndex((item) => item.id === message.messageID)
            if (messageIndex === -1) {
              items.push({
                id: message.messageID,
                sessionID: message.sessionID,
                role: "assistant",
                createdAt: new Date().toISOString(),
                parts: [],
              })
              messageIndex = items.length - 1
            }

            const messageItem = items[messageIndex]
            const partId = (part as { id?: string }).id
            if (!partId) {
              messageItem.parts.push(part)
              return
            }

            const partIndex = messageItem.parts.findIndex((entry) => (entry as { id?: string }).id === partId)
            if (partIndex === -1) {
              messageItem.parts.push(part)
            } else {
              messageItem.parts[partIndex] = part
            }
          }),
        )
        return
      }

      case "partDelta": {
        setMessagesBySession(
          message.sessionID,
          produce((items) => {
            let messageIndex = items.findIndex((item) => item.id === message.messageID)
            if (messageIndex === -1) {
              items.push({
                id: message.messageID,
                sessionID: message.sessionID,
                role: "assistant",
                createdAt: new Date().toISOString(),
                parts: [],
              })
              messageIndex = items.length - 1
            }

            const entry = items[messageIndex]
            let partIndex = entry.parts.findIndex((part) => (part as { id?: string }).id === message.partID)
            if (partIndex === -1) {
              entry.parts.push({
                id: message.partID,
                type: "text",
                text: message.textDelta,
              } as unknown as WebviewMessageItem["parts"][number])
              partIndex = entry.parts.length - 1
              return
            }

            const currentPart = entry.parts[partIndex] as { type?: string; text?: string }
            if (currentPart.type !== "text") {
              return
            }
            currentPart.text = `${currentPart.text ?? ""}${message.textDelta}`
          }),
        )
        return
      }

      case "sessionStatus":
        setStatusMap(message.sessionID, message.status)
        return

      case "permissionRequest":
        setPermissions((current) => {
          if (current.some((item) => item.id === message.permission.id)) {
            return current
          }
          return [...current, message.permission]
        })
        return

      case "permissionResolved":
      case "permissionError":
        removePermission(message.permissionID)
        return

      case "workspaceDirectoryChanged":
      case "agentManager.state":
      case "agentManager.worktreeStats":
      case "agentManager.worktreeSetup":
      case "error":
        return

      default: {
        const _never: never = message
        throw new Error(`Unhandled extension message: ${_never}`)
      }
    }
  }

  onMount(() => {
    const unsubscribe = vscode.onMessage(onMessage)
    vscode.postMessage({ type: "webviewReady" })
    vscode.postMessage({ type: "loadSessions" })

    onCleanup(() => {
      unsubscribe()
    })
  })

  const sendMessage = (text: string): void => {
    const trimmed = text.trim()
    if (!trimmed) {
      return
    }

    const sessionID = currentSessionID()
    if (!sessionID) {
      vscode.postMessage({ type: "newSession", text: trimmed })
      return
    }

    vscode.postMessage({ type: "sendMessage", sessionID, text: trimmed })
  }

  const cancelSession = (): void => {
    const sessionID = currentSessionID()
    if (!sessionID) {
      return
    }

    vscode.postMessage({ type: "cancelSession", sessionID })
  }

  const createSession = (text?: string): void => {
    vscode.postMessage({ type: "newSession", text })
  }

  const selectSession = (sessionID: string): void => {
    setCurrentSessionID(sessionID)
    vscode.postMessage({ type: "selectSession", sessionID })
  }

  const respondToPermission = (permissionID: string, allowed: boolean): void => {
    const sessionID = currentSessionID()
    vscode.postMessage({ type: "respondToPermission", permissionID, sessionID, allowed })
    removePermission(permissionID)
  }

  const refreshSessions = (): void => {
    vscode.postMessage({ type: "loadSessions" })
  }

  const value: SessionContextValue = {
    connectionState,
    sessions,
    currentSessionID,
    messages,
    statusBySession: () => statusMap,
    permissions,
    sendMessage,
    cancelSession,
    createSession,
    selectSession,
    respondToPermission,
    refreshSessions,
  }

  return <SessionContext.Provider value={value}>{props.children}</SessionContext.Provider>
}

export function useSession(): SessionContextValue {
  const context = useContext(SessionContext)
  if (!context) {
    throw new Error("useSession must be used inside SessionProvider")
  }
  return context
}
