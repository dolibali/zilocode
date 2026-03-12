import { For, type Component } from "solid-js"
import type { ManagedSession, ManagedWorktree } from "../../src/types/messages"

export const WorktreeList: Component<{
  worktrees: ManagedWorktree[]
  sessions: ManagedSession[]
  selectedWorktreeId: string | undefined
  onSelect: (worktreeId: string | undefined) => void
  onDelete: (worktreeId: string) => void
}> = (props) => {
  const countSessions = (worktreeId: string): number => props.sessions.filter((session) => session.worktreeId === worktreeId).length

  return (
    <aside class="worktree-list">
      <button
        class={`worktree-item ${props.selectedWorktreeId === undefined ? "active" : ""}`}
        onClick={() => props.onSelect(undefined)}
      >
        <span>Local Sessions</span>
      </button>

      <For each={props.worktrees}>
        {(worktree) => (
          <div class={`worktree-item ${worktree.id === props.selectedWorktreeId ? "active" : ""}`}>
            <button class="worktree-main" onClick={() => props.onSelect(worktree.id)}>
              <span>{worktree.label || worktree.branch}</span>
              <span class="worktree-sub">{countSessions(worktree.id)} sessions</span>
            </button>
            <button class="danger tiny" onClick={() => props.onDelete(worktree.id)}>
              Delete
            </button>
          </div>
        )}
      </For>
    </aside>
  )
}
