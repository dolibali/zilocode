import * as vscode from "vscode"
import { createKiloClient, type Event, type KiloClient } from "@kilocode/sdk/v2/client"
import { resolveEventSessionId as resolveEventSessionIdPure } from "./connection-utils"
import { SdkSSEAdapter } from "./sdk-sse-adapter"
import { ServerManager } from "./server-manager"
import type { ServerConfig } from "./types"

export type ConnectionState = "connecting" | "connected" | "disconnected" | "error"

type EventListener = (event: Event) => void
type StateListener = (state: ConnectionState) => void
type EventFilter = (event: Event) => boolean

const HEALTH_POLL_INTERVAL_MS = 10_000

export class KiloConnectionService implements vscode.Disposable {
  private readonly serverManager: ServerManager

  private client: KiloClient | null = null
  private sseClient: SdkSSEAdapter | null = null
  private serverInfo: { port: number } | null = null
  private serverConfig: ServerConfig | null = null

  private state: ConnectionState = "disconnected"
  private connectPromise: Promise<void> | null = null
  private healthPollTimer: ReturnType<typeof setInterval> | null = null

  private readonly eventListeners = new Set<EventListener>()
  private readonly stateListeners = new Set<StateListener>()
  private readonly messageSessionIdsByMessageId = new Map<string, string>()

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly output: vscode.OutputChannel,
  ) {
    this.serverManager = new ServerManager(context, output)
  }

  async connect(workspaceDir: string): Promise<void> {
    if (this.connectPromise) {
      return this.connectPromise
    }

    if (this.state === "connected") {
      return
    }

    this.setState("connecting")

    this.connectPromise = this.doConnect(workspaceDir)
    try {
      await this.connectPromise
    } catch (error) {
      this.setState("error")
      throw error
    } finally {
      this.connectPromise = null
    }
  }

  getClient(): KiloClient {
    if (!this.client) {
      throw new Error("Not connected")
    }
    return this.client
  }

  getServerInfo(): { port: number } | null {
    return this.serverInfo
  }

  getServerConfig(): ServerConfig | null {
    return this.serverConfig
  }

  getConnectionState(): ConnectionState {
    return this.state
  }

  onEvent(listener: EventListener): () => void {
    this.eventListeners.add(listener)
    return () => this.eventListeners.delete(listener)
  }

  onEventFiltered(filter: EventFilter, listener: EventListener): () => void {
    const wrapped: EventListener = (event) => {
      if (!filter(event)) {
        return
      }
      listener(event)
    }

    return this.onEvent(wrapped)
  }

  onStateChange(listener: StateListener): () => void {
    this.stateListeners.add(listener)
    return () => this.stateListeners.delete(listener)
  }

  recordMessageSessionId(messageId: string, sessionId: string): void {
    if (!messageId || !sessionId) {
      return
    }
    this.messageSessionIdsByMessageId.set(messageId, sessionId)
  }

  resolveEventSessionId(event: Event): string | undefined {
    return resolveEventSessionIdPure(
      event,
      (messageId) => this.messageSessionIdsByMessageId.get(messageId),
      (messageId, sessionId) => this.recordMessageSessionId(messageId, sessionId),
    )
  }

  dispose(): void {
    this.stopHealthPoll()
    this.sseClient?.dispose()
    this.serverManager.dispose()

    this.eventListeners.clear()
    this.stateListeners.clear()
    this.messageSessionIdsByMessageId.clear()

    this.client = null
    this.sseClient = null
    this.serverInfo = null
    this.serverConfig = null
    this.state = "disconnected"
  }

  private setState(state: ConnectionState): void {
    this.state = state
    for (const listener of this.stateListeners) {
      listener(state)
    }
  }

  private startHealthPoll(baseUrl: string, password: string): void {
    this.stopHealthPoll()

    this.healthPollTimer = setInterval(async () => {
      if (this.state !== "connected") {
        return
      }

      const healthy = await this.checkHealth(baseUrl, password)
      if (!healthy && this.state === "connected") {
        this.output.appendLine("[ConnectionService] Health check failed, forcing SSE reconnect")
        this.sseClient?.disconnect()
      }
    }, HEALTH_POLL_INTERVAL_MS)

    this.healthPollTimer.unref?.()
  }

  private stopHealthPoll(): void {
    if (!this.healthPollTimer) {
      return
    }

    clearInterval(this.healthPollTimer)
    this.healthPollTimer = null
  }

  private async checkHealth(baseUrl: string, password: string): Promise<boolean> {
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 3_000)
      const response = await fetch(`${baseUrl}/global/health`, {
        headers: {
          Authorization: `Basic ${Buffer.from(`kilo:${password}`).toString("base64")}`,
        },
        signal: controller.signal,
      })
      clearTimeout(timer)
      return response.ok
    } catch {
      return false
    }
  }

  private async doConnect(_workspaceDir: string): Promise<void> {
    this.stopHealthPoll()
    this.sseClient?.dispose()

    const server = await this.serverManager.getServer()
    this.serverInfo = { port: server.port }

    const baseUrl = `http://127.0.0.1:${server.port}`
    const authHeader = `Basic ${Buffer.from(`kilo:${server.password}`).toString("base64")}`
    this.serverConfig = { baseUrl, password: server.password }

    this.client = createKiloClient({
      baseUrl,
      headers: {
        Authorization: authHeader,
      },
    })

    this.sseClient = new SdkSSEAdapter(this.client)

    let didConnect = false
    let resolveConnected: (() => void) | undefined
    let rejectConnected: ((error: Error) => void) | undefined

    const connectedPromise = new Promise<void>((resolve, reject) => {
      resolveConnected = resolve
      rejectConnected = reject
    })

    this.sseClient.onEvent((event) => {
      for (const listener of this.eventListeners) {
        listener(event)
      }
    })

    this.sseClient.onError((error) => {
      this.output.appendLine(`[ConnectionService] SSE error: ${error.message}`)
      this.setState("error")
      rejectConnected?.(error)
      rejectConnected = undefined
      resolveConnected = undefined
    })

    this.sseClient.onStateChange((state) => {
      if (state === "connected") {
        didConnect = true
        this.setState("connected")
        resolveConnected?.()
        resolveConnected = undefined
        rejectConnected = undefined
        return
      }

      if (state === "connecting") {
        this.setState("connecting")
        return
      }

      if (state === "disconnected") {
        this.setState("disconnected")
        if (!didConnect) {
          rejectConnected?.(new Error("SSE disconnected before initial connect"))
          rejectConnected = undefined
          resolveConnected = undefined
        }
      }
    })

    this.sseClient.connect()
    await connectedPromise

    this.output.appendLine(`[ConnectionService] Connected to server on port ${server.port}`)
    this.startHealthPoll(baseUrl, server.password)
  }
}
