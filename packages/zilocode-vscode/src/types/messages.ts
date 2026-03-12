import type { Part } from "@kilocode/sdk/v2/client"

export type ConnectionState = "connecting" | "connected" | "disconnected" | "error"

export type SessionStatusType = "idle" | "busy" | "retry"

export interface SessionInfo {
  id: string
  title?: string
  parentID?: string
  createdAt: string
  updatedAt: string
  directory?: string
}

export interface WebviewMessageItem {
  id: string
  sessionID: string
  role: "user" | "assistant"
  createdAt: string
  parts: Part[]
  modelID?: string
  providerID?: string
  error?: unknown
}

export interface PermissionRequestMessage {
  id: string
  sessionID: string
  toolName: string
  patterns: string[]
  args: Record<string, unknown>
  message: string
  tool?: {
    messageID: string
    callID: string
  }
}

export interface ManagedWorktree {
  id: string
  branch: string
  path: string
  parentBranch: string
  remote?: string
  createdAt: string
  label?: string
}

export interface ManagedSession {
  id: string
  worktreeId: string | null
  createdAt: string
}

export interface AgentManagerStatePayload {
  worktrees: ManagedWorktree[]
  sessions: ManagedSession[]
}

export interface WorktreeStats {
  worktreeId: string
  files: number
  additions: number
  deletions: number
  ahead: number
  behind: number
}

export type ExtensionMessage =
  | { type: "connectionState"; state: ConnectionState }
  | { type: "sessionsLoaded"; sessions: SessionInfo[] }
  | { type: "sessionCreated"; session: SessionInfo }
  | { type: "sessionUpdated"; session: SessionInfo }
  | { type: "messagesLoaded"; sessionID: string; messages: WebviewMessageItem[] }
  | { type: "messageCreated"; message: WebviewMessageItem }
  | { type: "partUpdated"; sessionID: string; messageID: string; part: Part }
  | { type: "partDelta"; sessionID: string; messageID: string; partID: string; textDelta: string }
  | { type: "sessionStatus"; sessionID: string; status: SessionStatusType; attempt?: number; message?: string; next?: number }
  | { type: "permissionRequest"; permission: PermissionRequestMessage }
  | { type: "permissionResolved"; permissionID: string }
  | { type: "permissionError"; permissionID: string; message: string }
  | { type: "workspaceDirectoryChanged"; directory: string }
  | { type: "agentManager.state"; state: AgentManagerStatePayload }
  | { type: "agentManager.worktreeStats"; stats: WorktreeStats[] }
  | { type: "agentManager.worktreeSetup"; status: "creating" | "ready" | "error"; message: string }
  | { type: "error"; message: string; sessionID?: string }

export type WebviewMessage =
  | { type: "webviewReady" }
  | { type: "loadSessions" }
  | { type: "loadMessages"; sessionID: string }
  | { type: "newSession"; text?: string; directory?: string; parentID?: string }
  | { type: "sendMessage"; sessionID?: string; text: string }
  | { type: "cancelSession"; sessionID: string }
  | { type: "deleteSession"; sessionID: string }
  | { type: "selectSession"; sessionID: string }
  | { type: "respondToPermission"; permissionID: string; sessionID?: string; allowed: boolean; always?: boolean }
  | { type: "agentManager.requestState" }
  | { type: "agentManager.createWorktree"; baseBranch?: string; branchName?: string }
  | { type: "agentManager.deleteWorktree"; worktreeId: string }
  | { type: "agentManager.showTerminal"; sessionID: string }

export interface VSCodeApi {
  postMessage(message: WebviewMessage): void
  getState<T>(): T | undefined
  setState<T>(state: T): void
}
