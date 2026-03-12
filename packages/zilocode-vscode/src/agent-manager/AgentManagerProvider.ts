import * as vscode from "vscode"
import { buildWebviewHtml } from "../utils"
import type { KiloConnectionService } from "../services/cli-backend"
import { SidebarProvider } from "../sidebar-provider"
import type { AgentManagerStatePayload, ManagedWorktree, WebviewMessage } from "../types/messages"
import { GitStatsPoller } from "./GitStatsPoller"
import { SessionTerminalManager } from "./SessionTerminalManager"
import { WorktreeManager } from "./WorktreeManager"
import { WorktreeStateManager } from "./WorktreeStateManager"

export class AgentManagerProvider implements vscode.Disposable {
  public static readonly viewType = "zilocode.AgentManagerPanel"

  private panel: vscode.WebviewPanel | undefined
  private provider: SidebarProvider | undefined
  private state: WorktreeStateManager | undefined
  private worktrees: WorktreeManager | undefined

  private readonly terminalManager: SessionTerminalManager
  private readonly statsPoller: GitStatsPoller

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly connectionService: KiloConnectionService,
    private readonly output: vscode.OutputChannel,
  ) {
    this.terminalManager = new SessionTerminalManager(output, () => this.getWorkspaceRoot())
    this.statsPoller = new GitStatsPoller({
      getWorktrees: () => this.state?.getWorktrees() ?? [],
      onStats: (stats) => {
        this.postToWebview({ type: "agentManager.worktreeStats", stats })
      },
      log: (msg) => this.output.appendLine(`[GitStatsPoller] ${msg}`),
    })
  }

  openPanel(): void {
    if (this.panel) {
      this.panel.reveal(vscode.ViewColumn.One)
      return
    }

    this.panel = vscode.window.createWebviewPanel(AgentManagerProvider.viewType, "Agent Manager", vscode.ViewColumn.One, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [this.extensionUri],
    })

    this.panel.webview.html = this.getHtml(this.panel.webview)

    this.provider = new SidebarProvider(this.extensionUri, this.connectionService, this.output)
    this.provider.attachToWebview(this.panel.webview, {
      // 参考: kilocode/packages/kilo-vscode/src/agent-manager/AgentManagerProvider.ts:131
      onBeforeMessage: (msg) => this.onBeforeMessage(msg),
    })

    void this.initializeState()

    this.panel.onDidDispose(() => {
      this.statsPoller.stop()
      this.provider?.dispose()
      this.provider = undefined
      this.panel = undefined
    })
  }

  showTerminalForCurrentSession(): void {
    const sessionId = this.provider?.getCurrentSessionId()
    if (!sessionId) {
      return
    }

    this.terminalManager.showTerminal(sessionId, this.state)
  }

  dispose(): void {
    this.statsPoller.stop()
    this.terminalManager.dispose()
    this.provider?.dispose()
    this.panel?.dispose()
  }

  private async initializeState(): Promise<void> {
    const state = this.getStateManager()
    if (!state) {
      this.pushState({ worktrees: [], sessions: [] })
      return
    }

    await state.load()

    for (const worktree of state.getWorktrees()) {
      for (const session of state.getSessions(worktree.id)) {
        this.provider?.setSessionDirectory(session.id, worktree.path)
        this.provider?.trackSession(session.id)
      }
    }

    this.pushState({
      worktrees: state.getWorktrees(),
      sessions: state.getSessions(),
    })

    if (state.getSessions().length > 0) {
      this.provider?.refreshSessions()
    }

    this.statsPoller.setEnabled(true)
  }

  private async onBeforeMessage(msg: Record<string, unknown>): Promise<Record<string, unknown> | null> {
    const message = msg as WebviewMessage

    if (message.type === "agentManager.requestState") {
      this.pushCurrentState()
      return null
    }

    if (message.type === "agentManager.createWorktree") {
      await this.onCreateWorktree(message.baseBranch, message.branchName)
      return null
    }

    if (message.type === "agentManager.deleteWorktree") {
      await this.onDeleteWorktree(message.worktreeId)
      return null
    }

    if (message.type === "agentManager.showTerminal") {
      this.terminalManager.showTerminal(message.sessionID, this.state)
      return null
    }

    return msg
  }

  private async onCreateWorktree(baseBranch?: string, branchName?: string): Promise<void> {
    const manager = this.getWorktreeManager()
    const state = this.getStateManager()

    if (!manager || !state) {
      this.postToWebview({
        type: "agentManager.worktreeSetup",
        status: "error",
        message: "Open a git repository first",
      })
      return
    }

    this.postToWebview({
      type: "agentManager.worktreeSetup",
      status: "creating",
      message: "Creating worktree...",
    })

    try {
      const created = await manager.createWorktree({ baseBranch, branchName })
      const worktree = state.addWorktree({
        branch: created.branch,
        path: created.path,
        parentBranch: created.parentBranch,
        remote: created.remote,
      })

      const client = this.connectionService.getClient()
      const { data: session } = await client.session.create(
        {
          directory: created.path,
          platform: "agent-manager",
        },
        { throwOnError: true },
      )

      state.addSession(session.id, worktree.id)
      this.provider?.setSessionDirectory(session.id, created.path)
      this.provider?.trackSession(session.id)
      this.provider?.registerSession(session)

      this.pushCurrentState()
      this.provider?.refreshSessions()

      this.postToWebview({
        type: "agentManager.worktreeSetup",
        status: "ready",
        message: `Worktree ${created.branch} is ready`,
      })
    } catch (error) {
      this.postToWebview({
        type: "agentManager.worktreeSetup",
        status: "error",
        message: String(error),
      })
    }
  }

  private async onDeleteWorktree(worktreeId: string): Promise<void> {
    const manager = this.getWorktreeManager()
    const state = this.getStateManager()

    if (!manager || !state) {
      return
    }

    const worktree = state.getWorktree(worktreeId)
    if (!worktree) {
      return
    }

    try {
      await manager.removeWorktree(worktree.path)
    } catch (error) {
      this.output.appendLine(`[AgentManager] removeWorktree failed: ${String(error)}`)
    }

    const orphaned = state.removeWorktree(worktreeId)
    for (const session of orphaned) {
      this.provider?.clearSessionDirectory(session.id)
    }

    this.pushCurrentState()
  }

  private getHtml(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "agent-manager.js"))
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "agent-manager.css"))

    return buildWebviewHtml(webview, {
      scriptUri,
      styleUri,
      title: "Agent Manager",
    })
  }

  private pushCurrentState(): void {
    const state = this.state
    if (!state) {
      this.pushState({ worktrees: [], sessions: [] })
      return
    }

    this.pushState({
      worktrees: state.getWorktrees(),
      sessions: state.getSessions(),
    })
  }

  private pushState(state: AgentManagerStatePayload): void {
    this.postToWebview({ type: "agentManager.state", state })
  }

  private postToWebview(message: { type: string; [key: string]: unknown }): void {
    if (!this.panel) {
      return
    }

    void this.panel.webview.postMessage(message)
  }

  private getWorkspaceRoot(): string | undefined {
    const folder = vscode.workspace.workspaceFolders?.[0]
    return folder?.uri.fsPath
  }

  private getWorktreeManager(): WorktreeManager | undefined {
    if (this.worktrees) {
      return this.worktrees
    }

    const root = this.getWorkspaceRoot()
    if (!root) {
      return undefined
    }

    this.worktrees = new WorktreeManager(root, (msg) => this.output.appendLine(`[WorktreeManager] ${msg}`))
    return this.worktrees
  }

  private getStateManager(): WorktreeStateManager | undefined {
    if (this.state) {
      return this.state
    }

    const root = this.getWorkspaceRoot()
    if (!root) {
      return undefined
    }

    this.state = new WorktreeStateManager(root, (msg) => this.output.appendLine(`[WorktreeState] ${msg}`))
    return this.state
  }
}
