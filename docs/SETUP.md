# CodePet — Dev Environment Setup

## Yêu cầu chung

| Tool | Version | Ghi chú |
|---|---|---|
| Node.js | ≥ 20 LTS (khuyến nghị 22) | Electron Forge yêu cầu |
| pnpm | ≥ 9 | `corepack enable` |
| Git | ≥ 2.40 | |
| VS Code | ≥ 1.90 | vừa là target, vừa là IDE dev |

## macOS

```bash
# Xcode Command Line Tools (native adapters M7, node-gyp)
xcode-select --install
brew install pnpm
node -v && pnpm -v
```

- Cần **Accessibility + Screen Recording permission** cho companion ở M7 (window tracking) — ký sẵn trong Info.plist usage strings.
- Test cả Apple Silicon + Intel (nếu có); Retina scale 2x bắt buộc check.

## Windows 11

```powershell
winget install OpenJS.NodeJS.LTS
winget install pnpm.pnpm        # hoặc corepack enable (cần Administrator)
winget install Git.Git
# Build tools cho native modules (chỉ khi adapter M7 cần):
winget install Microsoft.VisualStudio.2022.BuildTools --override "--add Microsoft.VisualStudio.Workload.VCTools"
```

- Dev trên **Windows Terminal/PowerShell 7**.
- Test DPI scaling 100/125/150% (Electron bounds ≠ physical pixels).
- Known issue: companion không click-through được nếu VS Code chạy *as Administrator* → dev không nên chạy elevated.

## Clone & chạy dev (sau M1)

```bash
git clone <repo> sakura && cd sakura
pnpm install
pnpm dev              # companion (electron forge start) + extension (watch)
# Extension: F5 trong apps/vscode-extension → Extension Development Host
```

## Scripts dự kiến (root package.json)

| Script | Việc |
|---|---|
| `pnpm dev` | chạy companion + extension watch song song |
| `pnpm dev:companion` | chỉ Electron |
| `pnpm dev:ext` | chỉ extension tsc watch |
| `pnpm test` | vitest toàn workspace |
| `pnpm lint` | eslint + prettier check |
| `pnpm sprite:export` | tools/sprite-export.mjs |
| `pnpm sprite:preview` | mở tools/sprite-preview.html |
| `pnpm package:ext` | vsce package |
| `pnpm package:companion` | forge make (theo OS hiện hành) |

## Build production (chạy "bên trong VS Code" thật)

Extension không tự vẽ được pet (ADR-0001) → bản production = **2 artifact**:

```bash
pnpm install && pnpm -r build

# 1) Companion app → /Applications
pnpm -F @codepet/companion make
rm -rf "/Applications/CodePet Companion.app"
cp -R "apps/companion/out/make/CodePet Companion-darwin-arm64/CodePet Companion.app" /Applications/
# Windows: installer NSIS trong apps/companion/out/make/squirrel.windows/x64/*.exe

# 2) Extension .vsix → cài vào VS Code
pnpm -F codepet-vscode-extension build
cd apps/vscode-extension && npx @vscode/vsce package --no-dependencies --allow-missing-repository
"/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code" \
  --install-extension codepet-vscode-extension-0.1.0.vsix
```

**Hành vi sau cài (restart VS Code 1 lần):**
- `onStartupFinished` → extension tự spawn app trong `/Applications` (hoặc `codePet.companion.path`)
- App là **agent** (`LSUIElement` + `app.dock.hide()`): không có icon trên Dock, không có
  menu bar, không hiện trong Cmd+Tab — chỉ là lớp overlay vô hình bên trên VS Code
- Windows: không cần LSUIElement — window overlay đã `skipTaskbar:true` nên cũng vô hình
  trên taskbar/Alt+Tab. Còn thiếu (roadmap M7): `activateVsCode` + neo sàn theo vị trí
  cửa sổ VS Code (Windows đang dùng sàn cố định bottom + status bar + fine-tune).
- `codePet.followVsCodeFocus=true` (mặc định) → pet **chỉ hiện khi VS Code focused**, ẩn sau 1.5s khi sang app khác
- Đóng VS Code → `deactivate` → `companion.quit` → app tắt theo. Không còn tiến trình nền.
  Nếu VS Code bị kill đột ngột làm rớt frame `companion.quit`, **orphan guard** phía app tự
  thoát sau 120s không có client xác thực nào (ARCHITECTURE.md §6).
- Muốn pet desktop thuần (luôn hiện): tắt `followVsCodeFocus`.

> App build local chưa ký/notarize → chạy OK vì không bị Gatekeeper quarantine (tự copy, không tải về). Phát hành public cần M8 (notarytool).

## Cấu trúc repo git

- Branch chính: `main` (protected, squash-merge)
- Naming: `m1/scaffold`, `m3/sprite-loader`, `fix/dpi-scaling`…
- Mỗi milestone = 1 GitHub milestone + các PR nhỏ (<400 dòng diff/PR)

## Debug nhanh

- Companion debug: `ELECTRON_ENABLE_LOGGING=1 pnpm dev:companion`, mở DevTools overlay bằng `?devtools=1`.
- Protocol trace: `CODEPET_TRACE=1` log mọi msg 2 chiều vào Output channel + `~/.codepet/trace.log`.
- FPS HUD: overlay URL `?debug=1`.

## Release dependencies (M8)

- macOS notarize: `notarytool` + Apple Developer ID (chỉ cần khi make dmg public)
- Windows: NSIS qua forge maker; code-sign optional (SmartScreen warning nếu thiếu)
