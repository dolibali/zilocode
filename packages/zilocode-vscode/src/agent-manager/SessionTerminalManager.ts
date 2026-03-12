import * as vscode from "vscode"
import type { WorktreeStateManager } from "./WorktreeStateManager"

export class SessionTerminalManager implements vscode.Disposable {
  private terminals = new Map<string, { terminal: vscode.Terminal; cwd: string }>()

  constructor(
    private readonly output: vscode.OutputChannel,
    private readonly workspacePath: () => string | undefined,
  ) {}

  showTerminal(sessionId: string, state: WorktreeStateManager | undefined): void {
    const worktreePath = state?.directoryFor(sessionId)
    const cwd = worktreePath ?? this.workspacePath()

    if (!cwd) {
      this.output.appendLine(`[SessionTerminalManager] No CWD for session ${sessionId}`)
      return
    }

    const existing = this.terminals.get(sessionId)
    if (existing && existing.terminal.exitStatus === undefined && existing.cwd === cwd) {
      existing.terminal.show(false)
      return
    }

    if (existing) {
      existing.terminal.dispose()
      this.terminals.delete(sessionId)
    }

    const name = worktreePath ? `Agent: ${sessionId.slice(0, 8)}` : "Agent: local"
    const terminal = vscode.window.createTerminal({ name, cwd })
    this.terminals.set(sessionId, { terminal, cwd })
    terminal.show(false)
  }

  dispose(): void {
    for (const { terminal } of this.terminals.values()) {
      terminal.dispose()
    }
    this.terminals.clear()
  }
}
