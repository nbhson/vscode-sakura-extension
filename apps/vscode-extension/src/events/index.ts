import * as vscode from "vscode";
import path from "node:path";
import type { CompanionManager } from "../companion-manager";

/**
 * VS Code event listeners → protocol messages (PROTOCOL.md §3).
 * M1 wires the cheap, high-signal three; build/problems/git come in M6.
 */
export function registerEventListeners(
  context: vscode.ExtensionContext,
  manager: CompanionManager,
  log: (m: string) => void,
) {
  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (doc.uri.scheme !== "file") return;
      const linesAdded = doc.lineCount; // cheap proxy until M6 diffing
      manager.send("editor.saved", {
        name: path.basename(doc.fileName),
        lang: doc.languageId,
        linesAdded,
      });
    }),

    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (editor) {
        manager.send("editor.active", {
          name: path.basename(editor.document.fileName),
          lang: editor.document.languageId,
        });
      }
    }),

    vscode.window.onDidChangeWindowState((state) => {
      manager.send("focus.changed", { focused: state.focused });
      if (!state.focused) log("window lost focus");
    }),
  );
}
