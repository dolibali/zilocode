import * as fs from "node:fs"
import * as path from "node:path"
import type { ManagedSession, ManagedWorktree } from "../types/messages"

interface StateFile {
  worktrees: Record<string, Omit<ManagedWorktree, "id">>
  sessions: Record<string, Omit<ManagedSession, "id">>
}

const STATE_DIR = ".zilocode"
const STATE_FILE = "agent-manager.json"

let counter = 0
function generateId(prefix: string): string {
  return `${prefix}-${Date.now()}-${++counter}`
}

export class WorktreeStateManager {
  private readonly file: string

  private worktrees = new Map<string, ManagedWorktree>()
  private sessions = new Map<string, ManagedSession>()

  private saving: Promise<void> | undefined
  private pendingSave = false

  constructor(
    private readonly root: string,
    private readonly log: (msg: string) => void,
  ) {
    this.file = path.join(root, STATE_DIR, STATE_FILE)
  }

  getWorktrees(): ManagedWorktree[] {
    return [...this.worktrees.values()]
  }

  getWorktree(id: string): ManagedWorktree | undefined {
    return this.worktrees.get(id)
  }

  getSessions(worktreeId?: string): ManagedSession[] {
    const all = [...this.sessions.values()]
    if (worktreeId === undefined) {
      return all
    }
    return all.filter((session) => session.worktreeId === worktreeId)
  }

  getSession(id: string): ManagedSession | undefined {
    return this.sessions.get(id)
  }

  directoryFor(sessionId: string): string | undefined {
    const session = this.sessions.get(sessionId)
    if (!session?.worktreeId) {
      return undefined
    }
    return this.worktrees.get(session.worktreeId)?.path
  }

  addWorktree(params: {
    branch: string
    path: string
    parentBranch: string
    remote?: string
    label?: string
  }): ManagedWorktree {
    const id = generateId("wt")
    const worktree: ManagedWorktree = {
      id,
      branch: params.branch,
      path: params.path,
      parentBranch: params.parentBranch,
      remote: params.remote,
      createdAt: new Date().toISOString(),
      label: params.label,
    }

    this.worktrees.set(id, worktree)
    void this.save()
    return worktree
  }

  removeWorktree(id: string): ManagedSession[] {
    const removed = this.worktrees.delete(id)
    if (!removed) {
      return []
    }

    const orphaned: ManagedSession[] = []
    for (const session of this.sessions.values()) {
      if (session.worktreeId !== id) {
        continue
      }

      session.worktreeId = null
      orphaned.push(session)
    }

    void this.save()
    return orphaned
  }

  addSession(id: string, worktreeId: string | null): ManagedSession {
    const session: ManagedSession = {
      id,
      worktreeId,
      createdAt: new Date().toISOString(),
    }
    this.sessions.set(id, session)
    void this.save()
    return session
  }

  moveSession(id: string, worktreeId: string | null): void {
    const session = this.sessions.get(id)
    if (!session) {
      return
    }

    session.worktreeId = worktreeId
    void this.save()
  }

  removeSession(id: string): void {
    this.sessions.delete(id)
    void this.save()
  }

  async load(): Promise<void> {
    try {
      const content = await fs.promises.readFile(this.file, "utf8")
      const data = JSON.parse(content) as StateFile

      this.worktrees.clear()
      this.sessions.clear()

      for (const [id, worktree] of Object.entries(data.worktrees ?? {})) {
        this.worktrees.set(id, { id, ...worktree })
      }

      for (const [id, session] of Object.entries(data.sessions ?? {})) {
        this.sessions.set(id, { id, ...session })
      }

      this.log(`Loaded state: ${this.worktrees.size} worktrees, ${this.sessions.size} sessions`)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== "ENOENT") {
        this.log(`Failed to load state: ${String(error)}`)
      }
    }
  }

  async flush(): Promise<void> {
    if (this.saving) {
      await this.saving
    }
  }

  async save(): Promise<void> {
    if (this.saving) {
      // 参考: kilocode/packages/kilo-vscode/src/agent-manager/WorktreeStateManager.ts:344
      this.pendingSave = true
      await this.saving
      if (this.saving) {
        await this.saving
      }
      return
    }

    this.saving = this.writeToDisk()
    try {
      await this.saving
    } finally {
      this.saving = undefined
    }

    if (this.pendingSave) {
      this.pendingSave = false
      await this.save()
    }
  }

  private async writeToDisk(): Promise<void> {
    const data: StateFile = {
      worktrees: {},
      sessions: {},
    }

    for (const [id, worktree] of this.worktrees.entries()) {
      const { id: _, ...rest } = worktree
      data.worktrees[id] = rest
    }

    for (const [id, session] of this.sessions.entries()) {
      const { id: _, ...rest } = session
      data.sessions[id] = rest
    }

    const dir = path.dirname(this.file)
    await fs.promises.mkdir(dir, { recursive: true })
    await fs.promises.writeFile(this.file, JSON.stringify(data, null, 2), "utf8")
  }
}
