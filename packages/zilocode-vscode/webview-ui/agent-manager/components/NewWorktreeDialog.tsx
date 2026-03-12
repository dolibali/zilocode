import { Show, createSignal, type Component } from "solid-js"

export const NewWorktreeDialog: Component<{
  open: boolean
  onClose: () => void
  onCreate: (baseBranch?: string, branchName?: string) => void
}> = (props) => {
  const [baseBranch, setBaseBranch] = createSignal("")
  const [branchName, setBranchName] = createSignal("")

  const create = (): void => {
    props.onCreate(baseBranch().trim() || undefined, branchName().trim() || undefined)
    setBaseBranch("")
    setBranchName("")
    props.onClose()
  }

  return (
    <Show when={props.open}>
      <div class="permission-overlay">
        <div class="permission-dialog">
          <h3>New Worktree</h3>
          <label class="field">
            <span>Base branch (optional)</span>
            <input value={baseBranch()} onInput={(event) => setBaseBranch(event.currentTarget.value)} />
          </label>
          <label class="field">
            <span>Branch name (optional)</span>
            <input value={branchName()} onInput={(event) => setBranchName(event.currentTarget.value)} />
          </label>
          <div class="permission-actions">
            <button onClick={() => props.onClose()}>Cancel</button>
            <button class="primary" onClick={() => create()}>
              Create
            </button>
          </div>
        </div>
      </div>
    </Show>
  )
}
