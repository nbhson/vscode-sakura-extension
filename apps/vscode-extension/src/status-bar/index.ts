import * as vscode from "vscode";
import type { CompanionManager } from "../companion-manager";

const STATE_ICON: Record<string, string> = {
  sleep: "💤",
  work: "⚙️",
  confused: "❓",
  celebrate: "🎉",
  run: "🏃",
  dragged: "🫠",
  petted: "💗",
  hang: "🪝",
  climb: "🧗",
  fall: "🍂",
  land: "💫",
};

export function registerStatusBar(context: vscode.ExtensionContext, manager: CompanionManager) {
  const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 90);
  item.command = "codePet.menu";
  context.subscriptions.push(item);
  item.show();

  const refresh = () => {
    const name = vscode.workspace
      .getConfiguration("codePet")
      .get<string>("character.name", "Sakura");
    const icon = STATE_ICON[manager.state] ?? "🌸";
    item.text = `${icon} ${name}`;
    item.tooltip = manager.connected
      ? `CodePet — ${name} (${manager.state}) — click để mở menu`
      : "CodePet — companion chưa kết nối (click để thử lại)";
  };

  context.subscriptions.push(
    vscode.commands.registerCommand("codePet.menu", async () => {
      const connected = manager.connected;
      type Choice = vscode.QuickPickItem & { run?: () => ThenLike };
      interface ThenLike { then: unknown }
      const items: Choice[] = [
        { label: "$(eye) Ẩn / Hiện Sakura", run: () => vscode.commands.executeCommand("codePet.toggle") },
        { label: "$(clock) Ngủ / Dậy", run: () => vscode.commands.executeCommand(connected && manager.state === "sleep" ? "codePet.wake" : "codePet.sleep") },
        { label: "$(tag) Đổi tên…", run: () => vscode.commands.executeCommand("codePet.rename") },
        { label: "$(smiley) Gửi cảm xúc…", run: () => vscode.commands.executeCommand("codePet.emote") },
        { label: "$(zap) Mở Companion", run: () => vscode.commands.executeCommand("codePet.openCompanion") },
        { label: "$(gear) Settings", run: () => vscode.commands.executeCommand("workbench.action.openSettings", "codePet") },
      ];
      const pick = await vscode.window.showQuickPick(items, {
        placeHolder: connected ? `🌸 Sakura đang ${manager.state}` : "🌸 Companion chưa kết nối",
      });
      void pick?.run?.();
    }),
  );

  refresh();
  return { item, refresh };
}
