import { Show, type Component } from "solid-js"
import type { PermissionRequestMessage } from "../types/messages"

export const PermissionDialog: Component<{
  permission: PermissionRequestMessage | undefined
  onRespond: (permissionID: string, allowed: boolean) => void
}> = (props) => {
  return (
    <Show when={props.permission}>
      {(permission) => (
        <div class="permission-overlay">
          <div class="permission-dialog">
            <h3>Permission Required</h3>
            <p>
              Tool: <strong>{permission().toolName}</strong>
            </p>
            <pre>{JSON.stringify(permission().args, null, 2)}</pre>
            <div class="permission-actions">
              <button class="primary" onClick={() => props.onRespond(permission().id, true)}>
                Allow
              </button>
              <button class="danger" onClick={() => props.onRespond(permission().id, false)}>
                Deny
              </button>
            </div>
          </div>
        </div>
      )}
    </Show>
  )
}
