---
name: package-desktop
description: 当用户要为 Sigo 构建或验证 macOS DMG、检查 Developer ID 签名与 Apple 公证，或排查 desktop-v 版本 tag 的双架构打包时使用。
---

# Sigo 桌面打包

| 请求         | 入口                                                  |
| ------------ | ----------------------------------------------------- |
| 本地出包     | `package-desktop 0.1.0` 生成当前 Mac 架构的预览 DMG   |
| 本地签名出包 | `package-desktop 0.1.0 signed` 使用已有凭据签名并公证 |
| 验证现有 DMG | 用 `verify-dmg.sh <DMG 路径>` 验包                    |
| 查 CI        | 用 `desktop-vX.Y.Z` 定位工作流运行和双架构构件        |

## 本地出包

在 macOS 上从仓库根目录运行。使用用户给出的三段式版本号，版本须大于 `0.0.0`。用 `.nvmrc` 指定的 Node 主版本，确保 Node 与当前 Mac 架构一致，并准备 Rust 和 `wasm32-unknown-unknown` 目标；终端引擎 wasm 没装 Zig 时按 `wasm.json` 下载发布物（`SIGO_TERMINAL_VT_PREBUILT=1` 强制）。示例使用 `0.1.0`。

```bash
(
  set -e
  export SIGO_DESKTOP_SIGNED=false
  version=0.1.0
  arch=$(node -p 'process.arch')
  output=.scratch/desktop-package
  artifact="Sigo-$version-mac-$arch.dmg"

  pnpm install --frozen-lockfile
  pnpm exec turbo run build --filter=@sigo/desktop...
  pnpm --filter @sigo/desktop package:mac "$version"
  bash apps/desktop/scripts/verify-dmg.sh "$output/$artifact"
  cd "$output"
  shasum -a 256 "$artifact"
)
```

每次以本次打包命令和验包命令的结果为准。验包会从 DMG 复制 App，核对主程序架构、App 签名和包里没有原生模块（无 `app.asar.unpacked`），再启动工作台并检查桌面协议托管与跨源隔离头。报告版本、架构、模式、DMG 路径、SHA-256 和已通过的检查。若已出包但缺图形会话，报告安装后的启动与托管检查尚未验证。用户还要验证真实 core 的查看或输入时，沿用 [verify-desktop](../verify-desktop/SKILL.md) 的隔离环境。

## 验证现有 DMG

用与 DMG 对应的源码版本和 Mac 架构。若验收所需的构建产物还没生成，先跑上面的安装依赖和构建命令。然后运行 `bash apps/desktop/scripts/verify-dmg.sh <DMG 路径>`。验预览包设 `SIGO_DESKTOP_SIGNED=false`，验签名公证包设为 `true`。

## 本地签名与公证

用户明确要求签名公证时，将本地出包命令中的 `SIGO_DESKTOP_SIGNED` 设为 `true`。运行前确认调用环境已提供 `CSC_LINK`、`CSC_KEY_PASSWORD`、`APPLE_API_KEY`（仓库外的 `.p8` 路径）、`APPLE_API_KEY_ID` 和 `APPLE_API_ISSUER`。只检查是否可用，输出缺项名称即可。缺凭据时报告签名出包受阻。CI 环境的凭据名称与配置见 [README 的打包说明](../../../README.md#打包-macos-dmg)。

验包也要带 `SIGO_DESKTOP_SIGNED=true`。完成时报告 App 和 DMG 的公证票据验证结果，以及 App 的 Gatekeeper 判定。

## 检查 CI

以 [桌面打包工作流](../../../.github/workflows/desktop-package.yml) 为准。只有向 GitHub 推送新的 `desktop-vX.Y.Z` tag 才触发自动打包。工作流从 tag 取版本号，校验 tag 对应的提交已进入默认分支。发布者按 [README 的 tag 命令](../../../README.md#打包-macos-dmg) 触发打包。

从 tag 查出提交 SHA，用 `gh run list --workflow desktop-package.yml --event push --commit <提交 SHA>` 查找运行，再核对 tag。用 `gh run view <运行 ID> --log-failed` 打开失败步骤。通过时核对 Apple Silicon 和 Intel 两份 DMG 及各自的 `SHA256SUMS`，按需要下载并校验。汇报时给出运行链接、架构和产物模式。

## 排障

| 现象                         | 先检查                                                                                               |
| ---------------------------- | ---------------------------------------------------------------------------------------------------- |
| 缺 Web 或 wasm 产物          | 先核对 Rust 和 wasm32 目标（渲染器）；终端引擎 wasm 没装 Zig 时设 `SIGO_TERMINAL_VT_PREBUILT=1`      |
| 安装后启动失败或托管检查失败 | 查验包输出。模块解析错误优先检查 ASAR 的生产依赖和 Web 产物                                          |
| 缺签名凭据或公证失败         | 查打包步骤给出的缺项或 Apple 公证日志。已有 submission ID 时可用 `xcrun notarytool log` 获取原因     |
| 推了 tag 却没有构件          | 核对 tag 是否是新推送的桌面版本 tag、所指提交是否包含工作流并已进入默认分支，再看对应架构 job 的结果 |
