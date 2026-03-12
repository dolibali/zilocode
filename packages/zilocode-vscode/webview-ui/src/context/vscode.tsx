import { createContext, onCleanup, type ParentComponent, useContext } from "solid-js"
import type { ExtensionMessage, VSCodeApi, WebviewMessage } from "../types/messages"

declare global {
  function acquireVsCodeApi(): VSCodeApi
}

let vscodeApi: VSCodeApi | undefined

function getVSCodeApi(): VSCodeApi {
  if (vscodeApi) {
    return vscodeApi
  }

  if (typeof acquireVsCodeApi === "function") {
    vscodeApi = acquireVsCodeApi()
    return vscodeApi
  }

  // Fallback for browser testing outside VS Code.
  vscodeApi = {
    postMessage(message: WebviewMessage) {
      console.log("[mock vscode] postMessage", message)
    },
    getState() {
      return undefined
    },
    setState() {
      // no-op
    },
  }
  return vscodeApi
}

interface VSCodeContextValue {
  postMessage: (message: WebviewMessage) => void
  onMessage: (handler: (message: ExtensionMessage) => void) => () => void
  getState: <T>() => T | undefined
  setState: <T>(state: T) => void
}

const VSCodeContext = createContext<VSCodeContextValue>()

export const VSCodeProvider: ParentComponent = (props) => {
  const api = getVSCodeApi()
  const handlers = new Set<(message: ExtensionMessage) => void>()

  const listener = (event: MessageEvent) => {
    const message = event.data as ExtensionMessage
    for (const handler of handlers) {
      handler(message)
    }
  }

  window.addEventListener("message", listener)
  onCleanup(() => {
    window.removeEventListener("message", listener)
    handlers.clear()
  })

  const value: VSCodeContextValue = {
    postMessage(message) {
      api.postMessage(message)
    },
    onMessage(handler) {
      handlers.add(handler)
      return () => handlers.delete(handler)
    },
    getState() {
      return api.getState()
    },
    setState(state) {
      api.setState(state)
    },
  }

  return <VSCodeContext.Provider value={value}>{props.children}</VSCodeContext.Provider>
}

export function useVSCode(): VSCodeContextValue {
  const context = useContext(VSCodeContext)
  if (!context) {
    throw new Error("useVSCode must be used inside VSCodeProvider")
  }
  return context
}
