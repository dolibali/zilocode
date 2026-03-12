import * as vscode from "vscode"
import { AgentManagerProvider } from "./agent-manager"
import { SidebarProvider } from "./sidebar-provider"
import { KiloConnectionService } from "./services/cli-backend"

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel("Zilocode")
  output.appendLine("Zilocode extension activated")

  const connectionService = new KiloConnectionService(context, output)

  const sidebarProvider = new SidebarProvider(context.extensionUri, connectionService, output)
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(SidebarProvider.viewType, sidebarProvider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
  )

  const agentManagerProvider = new AgentManagerProvider(context.extensionUri, connectionService, output)
  context.subscriptions.push(agentManagerProvider)

  context.subscriptions.push(
    vscode.commands.registerCommand("zilocode.agentManager.open", () => {
      agentManagerProvider.openPanel()
    }),
  )

  const workspaceDir = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? context.extensionPath
  void connectionService.connect(workspaceDir).catch((error) => {
    output.appendLine(`[activate] Initial connection failed: ${String(error)}`)
  })

  context.subscriptions.push({
    dispose: () => {
      sidebarProvider.dispose()
      connectionService.dispose()
      output.dispose()
    },
  })
}

export function deactivate(): void {
  // no-op: VS Code disposes subscriptions registered in activate().
}
