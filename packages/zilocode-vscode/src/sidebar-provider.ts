import type { Event, Session } from "@kilocode/sdk/v2/client"
import * as vscode from "vscode"
import { mapSSEEventToWebviewMessage, messageToWebview, sessionToWebview } from "./connection-utils"
import type { KiloConnectionService } from "./services/cli-backend"
import type { ExtensionMessage, SessionInfo, WebviewMessage } from "./types/messages"
import { buildWebviewHtml } from "./utils"

type MessageInterceptor = (msg: Record<string, unknown>) => Promise<Record<string, unknown> | null>

export class SidebarProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  public static readonly viewType = "zilocode.sidebarView"

  private webview: vscode.Webview | null = null
  private isWebviewReady = false
  private trackedSessionIds = new Set<string>()
  private sessionDirectories = new Map<string, string>()
  private currentSessionId: string | undefined
  private pendingSessionRefresh = false

  private unsubscribeEvent: (() => void) | null = null
  private unsubscribeState: (() => void) | null = null
  private webviewMessageDisposable: vscode.Disposable | null = null

  private onBeforeMessage: MessageInterceptor | null = null

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly connectionService: KiloConnectionService,
    private readonly output: vscode.OutputChannel,
  ) {}

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.isWebviewReady = false
    this.webview = webviewView.webview

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this.extensionUri],
    }

    webviewView.webview.html = this.getSidebarHtml(webviewView.webview)

    this.setupWebviewMessageHandler(webviewView.webview)
    this.initializeConnection()
  }

  attachToWebview(
    webview: vscode.Webview,
    options?: {
      onBeforeMessage?: MessageInterceptor
    },
  ): void {
    this.isWebviewReady = false
    this.webview = webview
    this.onBeforeMessage = options?.onBeforeMessage ?? null
    this.setupWebviewMessageHandler(webview)
    this.initializeConnection()
  }

  public registerSession(session: Session): void {
    this.currentSessionId = session.id
    this.trackedSessionIds.add(session.id)
    this.postMessage({
      type: "sessionCreated",
      session: sessionToWebview(session),
    })
  }

  public trackSession(sessionId: string): void {
    this.trackedSessionIds.add(sessionId)
  }

  public setSessionDirectory(sessionId: string, directory: string): void {
    this.sessionDirectories.set(sessionId, directory)
  }

  public clearSessionDirectory(sessionId: string): void {
    this.sessionDirectories.delete(sessionId)
  }

  public refreshSessions(): void {
    void this.handleLoadSessions()
  }

  public getCurrentSessionId(): string | undefined {
    return this.currentSessionId
  }

  public postMessage(message: ExtensionMessage): void {
    if (!this.webview) {
      return
    }
    void this.webview.postMessage(message)
  }

  dispose(): void {
    this.unsubscribeEvent?.()
    this.unsubscribeState?.()
    this.webviewMessageDisposable?.dispose()
    this.unsubscribeEvent = null
    this.unsubscribeState = null
    this.webviewMessageDisposable = null
    this.webview = null
    this.isWebviewReady = false
    this.onBeforeMessage = null
    this.pendingSessionRefresh = false
  }

  private getSidebarHtml(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "webview.js"))
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "webview.css"))
    return buildWebviewHtml(webview, {
      scriptUri,
      styleUri,
      title: "Zilocode",
    })
  }

  private setupWebviewMessageHandler(webview: vscode.Webview): void {
    this.webviewMessageDisposable?.dispose()
    this.webviewMessageDisposable = webview.onDidReceiveMessage(async (incoming) => {
      let message: Record<string, unknown> = incoming

      if (this.onBeforeMessage) {
        try {
          const result = await this.onBeforeMessage(message)
          if (result === null) {
            return
          }
          message = result
        } catch (error) {
          this.output.appendLine(`[SidebarProvider] Message interceptor failed: ${String(error)}`)
          return
        }
      }

      await this.onMessage(message as WebviewMessage)
    })
  }

  private initializeConnection(): void {
    if (!this.unsubscribeEvent) {
      this.unsubscribeEvent = this.connectionService.onEvent((event) => this.handleSSEEvent(event))
    }

    if (!this.unsubscribeState) {
      this.unsubscribeState = this.connectionService.onStateChange((state) => {
        this.postMessage({ type: "connectionState", state })
        if (state === "connected") {
          void this.flushPendingSessionRefresh("state-connected")
        }
      })
    }

    void this.connectionService.connect(this.getWorkspaceDirectory()).catch((error) => {
      this.output.appendLine(`[SidebarProvider] Failed to connect backend: ${String(error)}`)
      this.postMessage({ type: "error", message: `Failed to connect backend: ${String(error)}` })
    })
  }

  private async onMessage(message: WebviewMessage): Promise<void> {
    switch (message.type) {
      case "webviewReady": {
        this.isWebviewReady = true
        this.postMessage({
          type: "connectionState",
          state: this.connectionService.getConnectionState(),
        })
        await this.handleLoadSessions()
        break
      }

      case "loadSessions": {
        await this.handleLoadSessions()
        break
      }

      case "loadMessages": {
        this.currentSessionId = message.sessionID
        this.trackedSessionIds.add(message.sessionID)
        await this.handleLoadMessages(message.sessionID)
        break
      }

      case "newSession": {
        await this.handleNewSession(message.text, message.directory, message.parentID)
        break
      }

      case "sendMessage": {
        await this.handleSendMessage(message.text, message.sessionID)
        break
      }

      case "cancelSession": {
        await this.handleAbort(message.sessionID)
        break
      }

      case "selectSession": {
        this.currentSessionId = message.sessionID
        this.trackedSessionIds.add(message.sessionID)
        this.postMessage({
          type: "workspaceDirectoryChanged",
          directory: this.getWorkspaceDirectory(message.sessionID),
        })
        await this.handleLoadMessages(message.sessionID)
        break
      }

      case "respondToPermission": {
        await this.handlePermissionResponse(message)
        break
      }

      case "deleteSession": {
        await this.handleDeleteSession(message.sessionID)
        break
      }

      case "agentManager.requestState":
      case "agentManager.createWorktree":
      case "agentManager.deleteWorktree":
      case "agentManager.showTerminal": {
        // These are consumed by AgentManagerProvider through onBeforeMessage.
        break
      }

      default: {
        const _exhaustive: never = message
        throw new Error(`Unhandled webview message: ${_exhaustive}`)
      }
    }
  }

  private async handleNewSession(text?: string, directory?: string, parentID?: string): Promise<void> {
    const client = this.connectionService.getClient()
    const workspaceDirectory = directory ?? this.getWorkspaceDirectory()

    const { data: session } = await client.session.create(
      {
        directory: workspaceDirectory,
        parentID,
      },
      { throwOnError: true },
    )

    this.currentSessionId = session.id
    this.trackedSessionIds.add(session.id)
    this.setSessionDirectory(session.id, workspaceDirectory)

    this.postMessage({
      type: "sessionCreated",
      session: sessionToWebview(session),
    })

    this.postMessage({
      type: "workspaceDirectoryChanged",
      directory: workspaceDirectory,
    })

    if (text && text.trim().length > 0) {
      await client.session.prompt(
        {
          sessionID: session.id,
          directory: workspaceDirectory,
          parts: [{ type: "text", text }],
        },
        { throwOnError: true },
      )
    }

    await this.handleLoadSessions()
  }

  private async handleSendMessage(text: string, sessionID?: string): Promise<void> {
    if (!text.trim()) {
      return
    }

    let targetSessionId = sessionID ?? this.currentSessionId

    if (!targetSessionId) {
      await this.handleNewSession()
      targetSessionId = this.currentSessionId
    }

    if (!targetSessionId) {
      throw new Error("No active session available")
    }

    this.trackedSessionIds.add(targetSessionId)

    const client = this.connectionService.getClient()
    const directory = this.getWorkspaceDirectory(targetSessionId)
    await client.session.prompt(
      {
        sessionID: targetSessionId,
        directory,
        parts: [{ type: "text", text }],
      },
      { throwOnError: true },
    )
  }

  private async handleAbort(sessionID?: string): Promise<void> {
    const targetSessionId = sessionID ?? this.currentSessionId
    if (!targetSessionId) {
      return
    }

    const client = this.connectionService.getClient()
    await client.session.abort(
      {
        sessionID: targetSessionId,
        directory: this.getWorkspaceDirectory(targetSessionId),
      },
      { throwOnError: true },
    )
  }

  private async handleDeleteSession(sessionID: string): Promise<void> {
    const client = this.connectionService.getClient()
    await client.session.delete(
      {
        sessionID,
        directory: this.getWorkspaceDirectory(sessionID),
      },
      { throwOnError: true },
    )

    this.trackedSessionIds.delete(sessionID)
    this.sessionDirectories.delete(sessionID)
    if (this.currentSessionId === sessionID) {
      this.currentSessionId = undefined
    }

    await this.handleLoadSessions()
  }

  private async handlePermissionResponse(message: Extract<WebviewMessage, { type: "respondToPermission" }>): Promise<void> {
    const client = this.connectionService.getClient()
    const reply = message.allowed ? (message.always ? "always" : "once") : "reject"

    try {
      await client.permission.reply(
        {
          requestID: message.permissionID,
          directory: this.getWorkspaceDirectory(message.sessionID),
          reply,
        },
        { throwOnError: true },
      )
    } catch (error) {
      this.postMessage({
        type: "permissionError",
        permissionID: message.permissionID,
        message: String(error),
      })
    }
  }

  private async handleLoadSessions(): Promise<void> {
    const client = this.getClientIfConnected()
    if (!client) {
      this.pendingSessionRefresh = true
      return
    }

    this.pendingSessionRefresh = false

    const workspaceDirectory = this.getWorkspaceDirectory()
    const { data: rootSessions } = await client.session.list(
      {
        directory: workspaceDirectory,
        roots: true,
      },
      { throwOnError: true },
    )

    const merged = [...rootSessions]
    const seen = new Set(rootSessions.map((session) => session.id))

    const extraDirectories = new Set(this.sessionDirectories.values())
    for (const directory of extraDirectories) {
      const { data: sessions } = await client.session
        .list({ directory, roots: true }, { throwOnError: true })
        .catch(() => ({ data: [] as Session[] }))

      for (const session of sessions) {
        if (seen.has(session.id)) {
          continue
        }
        seen.add(session.id)
        merged.push(session)
      }
    }

    const sessions = merged
      .map((session) => sessionToWebview(session))
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))

    this.postMessage({ type: "sessionsLoaded", sessions })

    if (!this.currentSessionId && sessions.length > 0) {
      this.currentSessionId = sessions[0].id
      this.trackedSessionIds.add(sessions[0].id)
      await this.handleLoadMessages(sessions[0].id)
    }
  }

  private async handleLoadMessages(sessionID: string): Promise<void> {
    const client = this.connectionService.getClient()
    const directory = this.getWorkspaceDirectory(sessionID)

    const { data: messagesData } = await client.session.messages(
      {
        sessionID,
        directory,
      },
      { throwOnError: true },
    )

    const messages = messagesData.map((message) => {
      this.connectionService.recordMessageSessionId(message.info.id, message.info.sessionID)
      return messageToWebview({
        ...message.info,
        parts: message.parts,
      })
    })

    this.postMessage({
      type: "messagesLoaded",
      sessionID,
      messages,
    })
  }

  private handleSSEEvent(event: Event): void {
    const sessionID = this.connectionService.resolveEventSessionId(event)

    if (event.type === "session.created") {
      const created = event.properties.info
      const parentID = created.parentID
      if (parentID && this.trackedSessionIds.has(parentID)) {
        // 参考: kilocode/packages/kilo-vscode/src/KiloProvider.ts:1944
        this.trackedSessionIds.add(created.id)
      }
    }

    if (!sessionID && (event.type === "message.part.updated" || event.type === "message.part.delta")) {
      return
    }

    if (sessionID && !this.trackedSessionIds.has(sessionID)) {
      return
    }

    const mapped = mapSSEEventToWebviewMessage(event, sessionID)
    if (mapped) {
      this.postMessage(mapped)
    }
  }

  private getClientIfConnected() {
    try {
      return this.connectionService.getClient()
    } catch {
      return null
    }
  }

  private async flushPendingSessionRefresh(reason: string): Promise<void> {
    if (!this.pendingSessionRefresh) {
      return
    }
    this.output.appendLine(`[SidebarProvider] Flushing deferred session refresh: ${reason}`)
    await this.handleLoadSessions()
  }

  private getWorkspaceDirectory(sessionID?: string): string {
    if (sessionID) {
      const mapped = this.sessionDirectories.get(sessionID)
      if (mapped) {
        return mapped
      }
    }

    const folder = vscode.workspace.workspaceFolders?.[0]
    if (folder) {
      return folder.uri.fsPath
    }

    return this.extensionUri.fsPath
  }
}

export function mapSessionsToQuickPickItems(sessions: SessionInfo[]): vscode.QuickPickItem[] {
  return sessions.map((session) => ({
    label: session.title?.trim() || "Untitled Session",
    description: session.id,
    detail: `${session.updatedAt}${session.parentID ? ` · child of ${session.parentID}` : ""}`,
  }))
}
