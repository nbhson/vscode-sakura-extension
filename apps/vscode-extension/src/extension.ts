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
  onboarding(context);
}

/** M6-07: lời chào + gợi ý nhanh lần đầu cài (globalState, chỉ hiện 1 lần). */
function onboarding(context: vscode.ExtensionContext) {
  const KEY = "codePet.onboarded";
  if (context.globalState.get<boolean>(KEY)) return;
  void context.globalState.update(KEY, true);
  setTimeout(() => {
    void vscode.window
      .showInformationMessage(
        "🌸 Sakura đã chuyển vào VS Code của bạn! Nhìn xuống góc màn hình nhé — để chuột yên 30s là cổ đu lên con trỏ luôn.",
        "Đổi tên…",
        "Gửi cảm xúc…",
        "Cho ngủ đông",
      )
      .then((choice) => {
        if (choice === "Đổi tên…") void vscode.commands.executeCommand("codePet.rename");
        else if (choice === "Gửi cảm xúc…") void vscode.commands.executeCommand("codePet.emote");
        else if (choice === "Cho ngủ đông") void vscode.commands.executeCommand("codePet.sleep");
      });
  }, 4_000);
}

export function deactivate() {
  output = undefined;
}

function log(message: string) {
  const line = `[${new Date().toISOString().slice(11, 19)}] ${message}`;
  output?.appendLine(line);
}
