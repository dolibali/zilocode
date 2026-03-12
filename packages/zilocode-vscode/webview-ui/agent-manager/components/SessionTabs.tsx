import { For, type Component } from "solid-js"
import type { ManagedSession } from "../../src/types/messages"

export const SessionTabs: Component<{
  sessions: ManagedSession[]
  currentSessionID: string | undefined
  onSelect: (sessionID: string) => void
  onShowTerminal: (sessionID: string) => void
}> = (props) => {
  return (
    <div class="session-tabs">
      <For each={props.sessions}>
        {(session) => (
          <div class={`session-tab ${session.id === props.currentSessionID ? "active" : ""}`}>
            <button class="session-tab-main" onClick={() => props.onSelect(session.id)}>
              {session.id.slice(0, 8)}
            </button>
            <button class="tiny" onClick={() => props.onShowTerminal(session.id)}>
              Terminal
            </button>
          </div>
        )}
      </For>
    </div>
  )
}
