/* @refresh reload */
import { render } from "solid-js/web"
import AgentManagerApp from "./AgentManagerApp"

const root = document.getElementById("root")
if (!root) {
  throw new Error("Root element not found")
}

render(() => <AgentManagerApp />, root)
