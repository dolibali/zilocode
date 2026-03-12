import * as fs from "node:fs"
import * as path from "node:path"
import simpleGit, { type SimpleGit } from "simple-git"

export interface CreateWorktreeResult {
  branch: string
  path: string
  parentBranch: string
  remote?: string
}

function sanitizeBranchName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9/_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-/]+|[-/]+$/g, "")
}

export class WorktreeManager {
  private readonly root: string
  private readonly dir: string
  private readonly git: SimpleGit

  private static locks = new Map<string, Promise<void>>()

  constructor(
    root: string,
    private readonly log: (msg: string) => void,
  ) {
    this.root = root
    this.dir = path.join(root, ".zilocode", "worktrees")
    this.git = simpleGit(root)
  }

  private withGitLock<T>(fn: () => Promise<T>): Promise<T> {
    // 参考: kilocode/packages/kilo-vscode/src/agent-manager/WorktreeManager.ts:117
    const key = this.root
    const previous = WorktreeManager.locks.get(key) ?? Promise.resolve()
    const result = previous.then(fn)
    const barrier = result.then(
      () => {},
      () => {},
    )
    WorktreeManager.locks.set(key, barrier)
    return result
  }

  async createWorktree(params: {
    baseBranch?: string
    branchName?: string
    existingBranch?: string
  }): Promise<CreateWorktreeResult> {
    return this.withGitLock(() => this.createWorktreeImpl(params))
  }

  private async createWorktreeImpl(params: {
    baseBranch?: string
    branchName?: string
    existingBranch?: string
  }): Promise<CreateWorktreeResult> {
    const isRepo = await this.git.checkIsRepo()
    if (!isRepo) {
      throw new Error("Current workspace is not a git repository")
    }

    await fs.promises.mkdir(this.dir, { recursive: true })

    const defaultBranch = await this.defaultBranch()
    const parentBranch = params.existingBranch ?? params.baseBranch ?? defaultBranch

    let branch =
      params.existingBranch ??
      sanitizeBranchName(params.branchName || "") ??
      `agent-${new Date().toISOString().replace(/[:.]/g, "-")}`
    if (!branch) {
      branch = `agent-${Date.now()}`
    }

    const safeDirName = branch.replace(/\//g, "-")
    let worktreePath = path.join(this.dir, safeDirName)

    if (fs.existsSync(worktreePath)) {
      await this.removeWorktreeImpl(worktreePath)
    }

    try {
      const args = params.existingBranch
        ? ["worktree", "add", worktreePath, branch]
        : ["worktree", "add", "-b", branch, worktreePath, `${parentBranch}^{commit}`]
      await this.git.raw(args)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (!message.includes("already exists") || params.existingBranch) {
        throw new Error(`Failed to create worktree: ${message}`)
      }

      branch = `${branch}-${Date.now()}`
      worktreePath = path.join(this.dir, branch.replace(/\//g, "-"))
      const retryArgs = ["worktree", "add", "-b", branch, worktreePath, `${parentBranch}^{commit}`]
      await this.git.raw(retryArgs)
    }

    this.log(`Created worktree at ${worktreePath} (branch=${branch}, parent=${parentBranch})`)
    return {
      branch,
      path: worktreePath,
      parentBranch,
    }
  }

  async removeWorktree(worktreePath: string): Promise<void> {
    return this.withGitLock(() => this.removeWorktreeImpl(worktreePath))
  }

  private async removeWorktreeImpl(worktreePath: string): Promise<void> {
    const clean = await this.git.raw(["worktree", "remove", worktreePath]).then(
      () => true,
      () => false,
    )
    if (clean) {
      this.log(`Removed worktree: ${worktreePath}`)
      return
    }

    const forced = await this.git.raw(["worktree", "remove", "--force", worktreePath]).then(
      () => true,
      () => false,
    )
    if (forced) {
      this.log(`Force removed worktree: ${worktreePath}`)
      return
    }

    if (fs.existsSync(worktreePath)) {
      if (!this.isManagedPath(worktreePath)) {
        this.log(`Refusing to delete unmanaged path: ${worktreePath}`)
        return
      }

      await fs.promises.rm(worktreePath, { recursive: true, force: true })
      this.log(`Deleted orphaned worktree directory: ${worktreePath}`)
    }
  }

  async defaultBranch(): Promise<string> {
    const candidates = ["main", "master"]

    for (const name of candidates) {
      const exists = await this.git.raw(["show-ref", "--verify", `refs/heads/${name}`]).then(
        () => true,
        () => false,
      )
      if (exists) {
        return name
      }
    }

    const branch = (await this.git.revparse(["--abbrev-ref", "HEAD"]).catch(() => "HEAD")).trim()
    if (branch && branch !== "HEAD") {
      return branch
    }

    return "main"
  }

  private isManagedPath(target: string): boolean {
    const root = path.resolve(this.dir)
    const child = path.resolve(target)
    const rel = path.relative(root, child)
    if (!rel || rel === ".") {
      return false
    }
    if (rel.startsWith("..") || path.isAbsolute(rel)) {
      return false
    }
    return true
  }
}
