import { For, createSignal, type Component } from "solid-js"
import type { SessionStatusType, WebviewMessageItem } from "../types/messages"
import { MessagePart } from "./MessagePart"

export const ChatView: Component<{
  messages: WebviewMessageItem[]
  status: SessionStatusType
  onSend: (text: string) => void
  onCancel: () => void
}> = (props) => {
  const [draft, setDraft] = createSignal("")

  const submit = (): void => {
    const text = draft().trim()
    if (!text) {
      return
    }
    props.onSend(text)
    setDraft("")
  }

  return (
    <section class="chat-view">
      <header class="chat-header">
        <span>Session status: {props.status}</span>
        <button onClick={() => props.onCancel()} disabled={props.status !== "busy"}>
          Cancel
        </button>
      </header>

      <div class="message-list">
        <For each={props.messages}>
          {(message) => (
            <article class={`message ${message.role}`}>
              <div class="message-meta">
                <span>{message.role}</span>
                <time>{new Date(message.createdAt).toLocaleTimeString()}</time>
              </div>
              <div class="message-parts">
                <For each={message.parts}>{(part) => <MessagePart part={part as Record<string, unknown>} />}</For>
              </div>
            </article>
          )}
        </For>
      </div>

      <div class="chat-input-row">
        <textarea
          value={draft()}
          onInput={(event) => setDraft(event.currentTarget.value)}
          placeholder="Type a message..."
          rows={3}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
              submit()
            }
          }}
        />
        <button class="primary" onClick={() => submit()}>
          Send
        </button>
      </div>
    </section>
  )
}
