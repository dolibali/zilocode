import { ChildProcess, spawn } from "node:child_process"
import * as crypto from "node:crypto"
import * as fs from "node:fs"
import * as path from "node:path"
import * as vscode from "vscode"
import { parseServerPort } from "./server-utils"

export interface ServerInstance {
  port: number
  password: string
  process: ChildProcess
}

export class ServerManager implements vscode.Disposable {
  private instance: ServerInstance | null = null
  private startupPromise: Promise<ServerInstance> | null = null

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly output: vscode.OutputChannel,
  ) {}

  async getServer(): Promise<ServerInstance> {
    if (this.instance) {
      return this.instance
    }

    if (this.startupPromise) {
      return this.startupPromise
    }

    this.startupPromise = this.startServer()
    try {
      this.instance = await this.startupPromise
      return this.instance
    } finally {
      this.startupPromise = null
    }
  }

  private getCliPath(): string {
    // 参考: kilocode/packages/kilo-vscode/src/services/cli-backend/server-manager.ts:120
    const binName = process.platform === "win32" ? "kilo.exe" : "kilo"
    return path.join(this.context.extensionPath, "bin", binName)
  }

  private async startServer(): Promise<ServerInstance> {
    const password = crypto.randomBytes(32).toString("hex")
    const cliPath = this.getCliPath()
    const dataHome = path.join(this.context.globalStorageUri.fsPath, "xdg-data")
    fs.mkdirSync(dataHome, { recursive: true })

    if (!fs.existsSync(cliPath)) {
      throw new Error(`CLI binary not found: ${cliPath}`)
    }

    this.output.appendLine(`[ServerManager] Starting CLI server: ${cliPath} serve --port 0`)

    const serverProcess = spawn(cliPath, ["serve", "--port", "0"], {
      env: {
        ...process.env,
        KILO_SERVER_USERNAME: "kilo",
        KILO_SERVER_PASSWORD: password,
        KILO_CLIENT: "vscode",
        KILO_TELEMETRY_LEVEL: "off",
        XDG_DATA_HOME: process.env.XDG_DATA_HOME ?? dataHome,
      },
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
      windowsHide: true,
    })

    return new Promise<ServerInstance>((resolve, reject) => {
      let done = false

      const settleError = (error: Error): void => {
        if (done) {
          return
        }
        done = true
        ServerManager.killProcess(serverProcess)
        reject(error)
      }

      const settleSuccess = (port: number): void => {
        if (done) {
          return
        }
        done = true
        this.output.appendLine(`[ServerManager] Server listening on port ${port}`)
        resolve({ port, password, process: serverProcess })
      }

      serverProcess.stdout?.on("data", (buffer: Buffer) => {
        const text = buffer.toString()
        this.output.appendLine(`[server stdout] ${text.trimEnd()}`)
        const port = parseServerPort(text)
        if (port !== null) {
          settleSuccess(port)
        }
      })

      serverProcess.stderr?.on("data", (buffer: Buffer) => {
        const text = buffer.toString().trimEnd()
        if (text.length > 0) {
          this.output.appendLine(`[server stderr] ${text}`)
        }
      })

      serverProcess.on("error", (error) => {
        settleError(error instanceof Error ? error : new Error(String(error)))
      })

      serverProcess.on("exit", (code, signal) => {
        if (this.instance?.process === serverProcess) {
          this.instance = null
        }
        if (!done) {
          settleError(new Error(`CLI exited before startup (code=${code ?? "null"}, signal=${signal ?? "null"})`))
        }
      })

      const timeout = setTimeout(() => {
        settleError(new Error("CLI server startup timeout (30s)"))
      }, 30_000)
      timeout.unref()

      const clear = (): void => clearTimeout(timeout)
      serverProcess.once("exit", clear)
      serverProcess.once("error", clear)
    })
  }

  private static killProcess(proc: ChildProcess, signal: NodeJS.Signals = "SIGTERM"): void {
    if (proc.pid === undefined) {
      return
    }

    try {
      if (process.platform !== "win32") {
        // 参考: kilocode/packages/kilo-vscode/src/services/cli-backend/server-manager.ts:146
        process.kill(-proc.pid, signal)
      } else {
        proc.kill(signal)
      }
    } catch {
      // Ignore if process is already gone.
    }
  }

  dispose(): void {
    if (!this.instance) {
      return
    }

    const proc = this.instance.process
    this.instance = null

    ServerManager.killProcess(proc, "SIGTERM")
    const forceKillTimer = setTimeout(() => {
      if (proc.exitCode === null) {
        ServerManager.killProcess(proc, "SIGKILL")
      }
    }, 5_000)

    forceKillTimer.unref()
    proc.on("exit", () => clearTimeout(forceKillTimer))
  }
}
