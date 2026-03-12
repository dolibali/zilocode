import { For, type Component } from "solid-js"
import type { SessionInfo, SessionStatusType } from "../types/messages"

export const SessionList: Component<{
  sessions: SessionInfo[]
  currentSessionID: string | undefined
  statusBySession: Record<string, SessionStatusType>
  onSelect: (sessionID: string) => void
  onNewSession: () => void
}> = (props) => {
  return (
    <aside class="session-list">
      <button class="primary" onClick={() => props.onNewSession()}>
        + New Session
      </button>

      <For each={props.sessions}>
        {(session) => (
          <button
            class={`session-item ${session.id === props.currentSessionID ? "active" : ""}`}
            onClick={() => props.onSelect(session.id)}
          >
            <span class="session-title">{session.title?.trim() || "Untitled"}</span>
            <span class={`session-status ${props.statusBySession[session.id] ?? "idle"}`}>
              {props.statusBySession[session.id] ?? "idle"}
            </span>
          </button>
        )}
      </For>
    </aside>
  )
}
