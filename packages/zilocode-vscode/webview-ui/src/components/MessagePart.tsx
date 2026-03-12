import { Match, Switch, type Component } from "solid-js"

export const MessagePart: Component<{ part: Record<string, unknown> }> = (props) => {
  const type = () => String(props.part.type ?? "unknown")

  return (
    <Switch fallback={<pre class="part-generic">{JSON.stringify(props.part, null, 2)}</pre>}>
      <Match when={type() === "text"}>
        <div class="part-text">{String(props.part.text ?? "")}</div>
      </Match>

      <Match when={type() === "tool"}>
        <div class="part-tool">
          <div class="part-tool-header">{String(props.part.tool ?? "tool")}</div>
          <pre class="part-tool-body">{JSON.stringify(props.part.state ?? {}, null, 2)}</pre>
        </div>
      </Match>

      <Match when={type() === "reasoning"}>
        <details class="part-reasoning">
          <summary>Thinking</summary>
          <div>{String(props.part.text ?? "")}</div>
        </details>
      </Match>
    </Switch>
  )
}
