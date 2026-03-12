import type { Event, Session } from "@kilocode/sdk/v2/client"
import type { ExtensionMessage, SessionInfo, WebviewMessageItem } from "./types/messages"

export function sessionToWebview(session: Session): SessionInfo {
  return {
    id: session.id,
    title: session.title,
    parentID: session.parentID,
    createdAt: new Date(session.time.created).toISOString(),
    updatedAt: new Date(session.time.updated).toISOString(),
    directory: session.directory,
  }
}

export function messageToWebview(info: {
  id: string
  sessionID: string
  role: "user" | "assistant"
  time: { created: number }
  modelID?: string
  providerID?: string
  error?: unknown
  parts?: unknown
}): WebviewMessageItem {
  return {
    id: info.id,
    sessionID: info.sessionID,
    role: info.role,
    createdAt: new Date(info.time.created).toISOString(),
    parts: Array.isArray(info.parts) ? (info.parts as WebviewMessageItem["parts"]) : [],
    modelID: info.modelID,
    providerID: info.providerID,
    error: info.error,
  }
}

export function mapSSEEventToWebviewMessage(event: Event, sessionID: string | undefined): ExtensionMessage | null {
  switch (event.type) {
    case "message.part.updated": {
      if (!sessionID) {
        return null
      }

      const part = event.properties.part as { messageID?: string }
      return {
        type: "partUpdated",
        sessionID,
        messageID: part.messageID ?? "",
        part: event.properties.part,
      }
    }

    case "message.part.delta": {
      if (!sessionID) {
        return null
      }

      return {
        type: "partDelta",
        sessionID: event.properties.sessionID,
        messageID: event.properties.messageID,
        partID: event.properties.partID,
        textDelta: event.properties.delta,
      }
    }

    case "message.updated": {
      return {
        type: "messageCreated",
        message: messageToWebview({
          ...event.properties.info,
          parts: [],
        }),
      }
    }

    case "session.created":
      return {
        type: "sessionCreated",
        session: sessionToWebview(event.properties.info),
      }

    case "session.updated":
      return {
        type: "sessionUpdated",
        session: sessionToWebview(event.properties.info),
      }

    case "session.turn.open":
      return {
        type: "sessionStatus",
        sessionID: event.properties.sessionID,
        status: "busy",
      }

    case "session.turn.close":
    case "session.idle":
      return {
        type: "sessionStatus",
        sessionID: event.properties.sessionID,
        status: "idle",
      }

    case "session.status": {
      const status = event.properties.status
      if (status.type === "retry") {
        return {
          type: "sessionStatus",
          sessionID: event.properties.sessionID,
          status: "retry",
          attempt: status.attempt,
          message: status.message,
          next: status.next,
        }
      }

      return {
        type: "sessionStatus",
        sessionID: event.properties.sessionID,
        status: status.type,
      }
    }

    case "permission.asked":
      return {
        type: "permissionRequest",
        permission: {
          id: event.properties.id,
          sessionID: event.properties.sessionID,
          toolName: event.properties.permission,
          patterns: event.properties.patterns ?? [],
          args: event.properties.metadata,
          message: `Permission required: ${event.properties.permission}`,
          tool: event.properties.tool,
        },
      }

    case "permission.replied":
      return {
        type: "permissionResolved",
        permissionID: event.properties.requestID,
      }

    default:
      return null
  }
}
