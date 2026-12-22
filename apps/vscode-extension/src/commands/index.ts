import * as vscode from "vscode";
import type { CompanionManager } from "../companion-manager";
import type { Emote } from "@codepet/shared";

export function registerCommands(
  context: vscode.ExtensionContext,
  manager: CompanionManager,
  refreshStatusBar: () => void,
) {
  const cfg = () => vscode.workspace.getConfiguration("codePet");

  const reg = (id: string, fn: (...args: never[]) => unknown) =>
    context.subscriptions.push(
      vscode.commands.registerCommand(id, async (...args) => void (fn as (...a: unknown[]) => unknown)(...args)),
    );

  reg("codePet.toggle", () => {
    const visible = manager.state === "sleep" ? true : undefined;
    // simple toggle: ask companion to flip visibility via state command pair
    manager.send("command.visibility", { visible: visible ?? true });
    refreshStatusBar();
  });

  reg("codePet.sleep", () => {
    manager.send("command.state", { state: "sleep" });
    refreshStatusBar();
  });

  reg("codePet.wake", () => {
    manager.send("command.state", { state: "idle" });
    refreshStatusBar();
  });

  reg("codePet.rename", async () => {
    const current = cfg().get<string>("character.name", "Sakura");
    const name = await vscode.window.showInputBox({
      prompt: "Tên mới cho nhân vật",
      value: current,
      validateInput: (v) => (v.trim().length > 0 && v.length <= 24 ? null : "1–24 ký tự"),
    });
    if (!name) return;
    await cfg().update("character.name", name.trim(), vscode.ConfigurationTarget.Global);
    manager.send("command.settings", { name: name.trim() });
    manager.send("command.speech", { text: `Mình là ${name.trim()}! 🌸` });
    refreshStatusBar();
  });

  reg("codePet.emote", async () => {
    const emote = (await vscode.window.showQuickPick(
      [
        { label: "👋 wave", value: "wave" },
        { label: "🤷 shrug", value: "shrug" },
        { label: "💗 heart", value: "heart" },
        { label: "💤 zzz", value: "zzz" },
      ],
      { placeHolder: "Chọn cảm xúc cho Sakura" },
    ))?.value as Emote | undefined;
    if (emote) manager.send("command.emote", { emote });
  });

  reg("codePet.say", async () => {
    const text = await vscode.window.showInputBox({
      prompt: "Sakura sẽ nói gì? (≤ 36 ký tự)",
      validateInput: (v) => (v.trim().length > 0 && v.length <= 36 ? null : "1–36 ký tự"),
    });
    if (text) manager.send("command.speech", { text: text.trim() });
  });

  reg("codePet.openCompanion", async () => {
    const ok = await manager.ensureRunning();
    refreshStatusBar();
    if (ok) void vscode.window.showInformationMessage("🌸 CodePet Companion đã sẵn sàng.");
  });

  reg("codePet.showLogs", () =>
    vscode.commands.executeCommand("workbench.action.output.show.extension-output-sonnguyen.codepet-vscode-extension-#3-CodePet"),
  );
}
