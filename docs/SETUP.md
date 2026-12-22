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
