import * as vscode from "vscode";
import { exec } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { CompanionManager } from "../companion-manager";

/**
 * VS Code event listeners → protocol messages (PROTOCOL.md §3, M6).
 * saved/active/closed + linesAdded thật, diagnostics → problems.count,
 * tasks → terminal.run/build.result, git commit → git.committed (watch .git/logs/HEAD),
 * idle timer → idle.tick, và user.activity (scroll/click/gõ) để thả cursor-hang.
 */
export function registerEventListeners(
  context: vscode.ExtensionContext,
  manager: CompanionManager,
  log: (m: string) => void,
) {
  // ---------- user.activity + idle tracking ----------

  let lastActivity = Date.now();
  let lastActivitySent = 0;
  const markActivity = (kind: "scroll" | "click" | "typing" | "focus") => {
    lastActivity = Date.now();
    if (lastActivity - lastActivitySent < 1_000) return; // throttle 1/s
    lastActivitySent = lastActivity;
    manager.send("user.activity", { kind });
  };

  const idleTimer = setInterval(() => {
    const seconds = Math.round((Date.now() - lastActivity) / 1000);
    if (seconds >= 60) manager.send("idle.tick", { seconds });
  }, 30_000);
  context.subscriptions.push({ dispose: () => clearInterval(idleTimer) });

  // ---------- linesAdded thật giữa 2 lần save ----------

  const addedByFile = new Map<string, number>();

  // ---------- git commit watcher ----------

  let lastCommitHash = "";
  let gitDebounce: NodeJS.Timeout | undefined;
  const watchGit = (folder: vscode.WorkspaceFolder) => {
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(folder, ".git/logs/HEAD"),
    );
    const onHeadLog = () => {
      if (gitDebounce) clearTimeout(gitDebounce);
      gitDebounce = setTimeout(() => void readHeadLog(folder), 500);
    };
    watcher.onDidChange(onHeadLog);
    watcher.onDidCreate(onHeadLog);
    context.subscriptions.push(watcher);
  };

  async function readHeadLog(folder: vscode.WorkspaceFolder): Promise<void> {
    try {
      const raw = await readFile(
        path.join(folder.uri.fsPath, ".git", "logs", "HEAD"),
        "utf8",
      );
      const lines = raw.trim().split("\n");
      const last = lines[lines.length - 1] ?? "";
      // format: "<old> <new> <name> <email> <ts> <tz>\tcommit…: message"
      const [meta, action = ""] = last.split("\t");
      if (!action.startsWith("commit")) return;
      const hash = (meta?.split(" ")[1] ?? "").slice(0, 7);
      if (!hash || hash === lastCommitHash) return;
      lastCommitHash = hash;
      const files = await countCommitFiles(folder.uri.fsPath, hash);
      manager.send("git.committed", { hash, files });
      log(`git commit ${hash} (${files} files)`);
    } catch {
      /* chưa commit lần nào / không đọc được — bỏ qua */
    }
  }

  function countCommitFiles(cwd: string, hash: string): Promise<number> {
    return new Promise((resolve) => {
      exec(
        `git show --name-only --format= ${hash}`,
        { cwd, timeout: 2_000 },
        (err, out) => {
          if (err) return resolve(0);
          resolve(out.split("\n").filter((l) => l.trim().length > 0).length);
        },
      );
    });
  }

  // ---------- diagnostics → problems.count ----------

  let lastProblems = { errors: -1, warnings: -1 };
  let diagDebounce: NodeJS.Timeout | undefined;
  const pushProblems = () => {
    let errors = 0;
    let warnings = 0;
    for (const [uri, diags] of vscode.languages.getDiagnostics()) {
      if (uri.scheme !== "file") continue;
      for (const d of diags) {
        if (d.severity === vscode.DiagnosticSeverity.Error) errors++;
        else if (d.severity === vscode.DiagnosticSeverity.Warning) warnings++;
      }
    }
    if (errors === lastProblems.errors && warnings === lastProblems.warnings) return;
    lastProblems = { errors, warnings };
    manager.send("problems.count", { errors, warnings });
  };

  // ---------- đăng ký ----------

  for (const folder of vscode.workspace.workspaceFolders ?? []) watchGit(folder);

  context.subscriptions.push(
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.document.uri.scheme !== "file") return;
      markActivity("typing");
      // net lines added giữa 2 lần save (gần đúng theo contentChanges)
      let delta = 0;
      for (const c of e.contentChanges) {
        const added = c.text.split("\n").length - 1;
        const removed = c.range.end.line - c.range.start.line;
        delta += added - removed;
      }
      if (delta > 0) {
        const key = e.document.uri.toString();
        addedByFile.set(key, (addedByFile.get(key) ?? 0) + delta);
      }
    }),

    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (doc.uri.scheme !== "file") return;
      const key = doc.uri.toString();
      const linesAdded = addedByFile.get(key) ?? 0;
      addedByFile.delete(key);
      manager.send("editor.saved", {
        name: path.basename(doc.fileName),
        lang: doc.languageId,
        linesAdded,
      });
    }),

    vscode.workspace.onDidCloseTextDocument((doc) => {
      if (doc.uri.scheme !== "file") return;
      addedByFile.delete(doc.uri.toString());
      manager.send("editor.closed", { name: path.basename(doc.fileName) });
    }),

    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (editor) {
        manager.send("editor.active", {
          name: path.basename(editor.document.fileName),
          lang: editor.document.languageId,
        });
      }
    }),

    vscode.window.onDidChangeTextEditorSelection(() => markActivity("click")),
    vscode.window.onDidChangeTextEditorVisibleRanges(() => markActivity("scroll")),

    vscode.window.onDidChangeWindowState((state) => {
      manager.send("focus.changed", { focused: state.focused });
      if (state.focused) {
        markActivity("focus");
      } else log("window lost focus");
    }),

    vscode.languages.onDidChangeDiagnostics(() => {
      if (diagDebounce) clearTimeout(diagDebounce);
      diagDebounce = setTimeout(pushProblems, 1_500);
    }),

    vscode.tasks.onDidStartTaskProcess((e) => {
      // TaskExecution.process chỉ có ở VS Code mới — probe runtime, fallback task name.
      const p = (e.execution as unknown as { process?: unknown }).process as
        | (vscode.ShellExecution & { commandLine?: string })
        | vscode.ProcessExecution
        | undefined;
      let cmd = e.execution.task.name || "task";
      if (p instanceof vscode.ShellExecution && typeof p.commandLine === "string")
        cmd = p.commandLine || cmd;
      else if (p instanceof vscode.ProcessExecution) cmd = [p.process, ...p.args].join(" ");
      manager.send("terminal.run", { cmd: cmd.slice(0, 140) });
    }),

    vscode.tasks.onDidEndTaskProcess((e) => {
      manager.send("build.result", {
        ok: e.exitCode === 0,
        exitCode: e.exitCode ?? undefined,
        summary: e.execution.task.name,
      });
    }),
  );

  // push trạng thái ban đầu để companion sync (VD problems có sẵn từ trước)
  setTimeout(pushProblems, 2_000);
}
