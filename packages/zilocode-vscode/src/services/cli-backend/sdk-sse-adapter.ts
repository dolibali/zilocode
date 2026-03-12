import type { Event, GlobalEvent, KiloClient } from "@kilocode/sdk/v2/client"

export type SSEEventHandler = (event: Event) => void
export type SSEErrorHandler = (error: Error) => void
export type SSEState = "connecting" | "connected" | "disconnected"
export type SSEStateHandler = (state: SSEState) => void

export class SdkSSEAdapter {
  private readonly eventHandlers = new Set<SSEEventHandler>()
  private readonly errorHandlers = new Set<SSEErrorHandler>()
  private readonly stateHandlers = new Set<SSEStateHandler>()

  private abortController: AbortController | null = null
  private heartbeatTimer: ReturnType<typeof setTimeout> | null = null

  private static readonly HEARTBEAT_TIMEOUT_MS = 15_000
  private static readonly RECONNECT_DELAY_MS = 250

  constructor(private readonly client: KiloClient) {}

  connect(): void {
    if (this.abortController) {
      return
    }

    this.abortController = new AbortController()
    this.notifyState("connecting")

    void this.consumeLoop(this.abortController.signal).catch((error) => {
      this.notifyError(error instanceof Error ? error : new Error(String(error)))
    })
  }

  disconnect(): void {
    this.abortController?.abort()
    this.abortController = null
    this.clearHeartbeat()
  }

  dispose(): void {
    this.disconnect()
    this.eventHandlers.clear()
    this.errorHandlers.clear()
    this.stateHandlers.clear()
  }

  onEvent(handler: SSEEventHandler): () => void {
    this.eventHandlers.add(handler)
    return () => this.eventHandlers.delete(handler)
  }

  onError(handler: SSEErrorHandler): () => void {
    this.errorHandlers.add(handler)
    return () => this.errorHandlers.delete(handler)
  }

  onStateChange(handler: SSEStateHandler): () => void {
    this.stateHandlers.add(handler)
    return () => this.stateHandlers.delete(handler)
  }

  private async consumeLoop(signal: AbortSignal): Promise<void> {
    // 参考: kilocode/packages/kilo-vscode/src/services/cli-backend/sdk-sse-adapter.ts:115
    while (!signal.aborted) {
      const attempt = new AbortController()
      const onAbort = (): void => attempt.abort()
      signal.addEventListener("abort", onAbort)

      try {
        const stream = await this.client.global.event({ signal: attempt.signal })
        this.notifyState("connected")
        this.resetHeartbeat(attempt)

        for await (const item of stream.stream) {
          if (signal.aborted) {
            break
          }

          this.resetHeartbeat(attempt)
          const payload = (item as GlobalEvent).payload
          this.notifyEvent(payload)
        }
      } catch (error) {
        if (!signal.aborted) {
          this.notifyError(error instanceof Error ? error : new Error(String(error)))
        }
      } finally {
        signal.removeEventListener("abort", onAbort)
        this.clearHeartbeat()
      }

      if (!signal.aborted) {
        this.notifyState("connecting")
        await new Promise((resolve) => setTimeout(resolve, SdkSSEAdapter.RECONNECT_DELAY_MS))
      }
    }

    this.notifyState("disconnected")
  }

  private resetHeartbeat(attempt: AbortController): void {
    // 参考: kilocode/packages/kilo-vscode/src/services/cli-backend/sdk-sse-adapter.ts:177
    this.clearHeartbeat()
    this.heartbeatTimer = setTimeout(() => {
      attempt.abort()
    }, SdkSSEAdapter.HEARTBEAT_TIMEOUT_MS)
    this.heartbeatTimer.unref?.()
  }

  private clearHeartbeat(): void {
    if (!this.heartbeatTimer) {
      return
    }
    clearTimeout(this.heartbeatTimer)
    this.heartbeatTimer = null
  }

  private notifyEvent(event: Event): void {
    for (const handler of this.eventHandlers) {
      try {
        handler(event)
      } catch {
        // Keep adapter alive even when listener crashes.
      }
    }
  }

  private notifyError(error: Error): void {
    for (const handler of this.errorHandlers) {
      try {
        handler(error)
      } catch {
        // Ignore listener errors.
      }
    }
  }

  private notifyState(state: SSEState): void {
    for (const handler of this.stateHandlers) {
      try {
        handler(state)
      } catch {
        // Ignore listener errors.
      }
    }
  }
}
