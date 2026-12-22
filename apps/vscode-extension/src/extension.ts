import * as vscode from "vscode";
import { CompanionManager } from "./companion-manager";
import { registerStatusBar } from "./status-bar";
import { registerEventListeners } from "./events";
import { registerCommands } from "./commands";

let output: vscode.OutputChannel | undefined;

export function activate(context: vscode.ExtensionContext) {
  output = vscode.window.createOutputChannel("CodePet");
  context.subscriptions.push(output);
  log("CodePet extension activating…");

  const cfg = () => vscode.workspace.getConfiguration("codePet");
  if (!cfg().get<boolean>("enabled", true)) {
    log("codePet.enabled = false — doing nothing.");
    return;
  }

  const manager = new CompanionManager(context, log);
  context.subscriptions.push(manager);

  const statusBar = registerStatusBar(context, manager);
  registerCommands(context, manager, () => statusBar.refresh());
  registerEventListeners(context, manager, log);

  if (cfg().get<boolean>("companion.autoStart", true)) {
    void manager.ensureRunning();
  }
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("codePet")) manager.pushSettings();
    }),
  );
  manager.onStatus(() => statusBar.refresh());
  statusBar.refresh();
}

export function deactivate() {
  output = undefined;
}

function log(message: string) {
  const line = `[${new Date().toISOString().slice(11, 19)}] ${message}`;
  output?.appendLine(line);
}
