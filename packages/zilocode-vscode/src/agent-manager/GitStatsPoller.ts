import simpleGit from "simple-git"
import type { ManagedWorktree, WorktreeStats } from "../types/messages"

interface GitStatsPollerOptions {
  getWorktrees: () => ManagedWorktree[]
  onStats: (stats: WorktreeStats[]) => void
  intervalMs?: number
  log: (msg: string) => void
}

export class GitStatsPoller {
  private timer: ReturnType<typeof setTimeout> | undefined
  private active = false
  private busy = false
  private lastHash: string | undefined

  private readonly intervalMs: number

  constructor(private readonly options: GitStatsPollerOptions) {
    this.intervalMs = options.intervalMs ?? 5_000
  }

  setEnabled(enabled: boolean): void {
    if (enabled) {
      if (this.active) {
        return
      }
      this.start()
      return
    }

    this.stop()
  }

  stop(): void {
    this.active = false
    this.busy = false
    this.lastHash = undefined
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = undefined
    }
  }

  private start(): void {
    this.stop()
    this.active = true
    void this.poll()
  }

  private schedule(delay: number): void {
    if (!this.active) {
      return
    }

    this.timer = setTimeout(() => {
      void this.poll()
    }, delay)
    this.timer.unref?.()
  }

  private async poll(): Promise<void> {
    if (!this.active || this.busy) {
      return
    }

    this.busy = true
    try {
      await this.fetch()
    } finally {
      this.busy = false
      this.schedule(this.intervalMs)
    }
  }

  private async fetch(): Promise<void> {
    const worktrees = this.options.getWorktrees()
    if (worktrees.length === 0) {
      if (this.lastHash !== "") {
        this.lastHash = ""
        this.options.onStats([])
      }
      return
    }

    const stats = (
      await Promise.all(
        worktrees.map(async (worktree) => {
          const git = simpleGit(worktree.path)
          const base = worktree.remote ? `${worktree.remote}/${worktree.parentBranch}` : worktree.parentBranch

          try {
            const diff = await git.diffSummary([`${base}...HEAD`])
            const counts = await git.raw(["rev-list", "--left-right", "--count", `${base}...HEAD`])
            const [behindRaw, aheadRaw] = counts.trim().split(/\s+/)

            return {
              worktreeId: worktree.id,
              files: diff.files.length,
              additions: diff.insertions,
              deletions: diff.deletions,
              ahead: Number.parseInt(aheadRaw ?? "0", 10) || 0,
              behind: Number.parseInt(behindRaw ?? "0", 10) || 0,
            } satisfies WorktreeStats
          } catch (error) {
            this.options.log(`Failed to poll stats for worktree ${worktree.id}: ${String(error)}`)
            return {
              worktreeId: worktree.id,
              files: 0,
              additions: 0,
              deletions: 0,
              ahead: 0,
              behind: 0,
            } satisfies WorktreeStats
          }
        }),
      )
    ).sort((left, right) => left.worktreeId.localeCompare(right.worktreeId))

    const hash = stats
      .map((entry) => `${entry.worktreeId}:${entry.files}:${entry.additions}:${entry.deletions}:${entry.ahead}:${entry.behind}`)
      .join("|")

    if (hash === this.lastHash) {
      return
    }

    this.lastHash = hash
    this.options.onStats(stats)
  }
}
