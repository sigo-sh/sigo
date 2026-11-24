---
name: package-desktop
description: 评估并准备 Herdbeat 桌面（Electron）安装包、macOS dmg、代码签名、公证和 Gatekeeper 验证。当用户要打桌面包、出 dmg、签名/公证、排查桌面包启动失败、问桌面能否对外分发，或准备桌面发版 CI 时使用。当前仓库只有编译和 `electron .` 启动，没有 electron-builder、打包配置、应用图标、签名证书或发布工作流；本 skill 会区分今天能验证的本地构建与需要先补的打包/分发前置，不会把准备步骤写成已能发布。
---

# 桌面打包与签名分发准备

`apps/desktop` 是 Electron 45 主进程 + `apps/web` 静态渲染层，目前**只能从源码编译后运行**。仓库没有任何安装包产物、打包器配置或发布链路。先读 [README.md](../../../README.md)「桌面本机工作台」了解启动和产品行为；本 skill 只讲打包、签名、公证与分发边界。

## 1. 当前状态

| 项目                 | 现状         | 证据                                                                                                                              |
| -------------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript 编译      | 可用         | `apps/desktop/package.json` 的 `build: tsdown`（main.js 为 ESM，preload.cjs 为 CommonJS；依赖不打包，运行时从 node_modules 解析） |
| 本地启动             | 可用         | `electron .` 读取 `dist/main.js`，渲染层解析 `@herdbeat/web/assets`                                                               |
| 打包器               | **没有**     | 依赖里没有 electron-builder/electron-forge；`pnpm exec electron-builder` 报 `Command "electron-builder" not found`                |
| 打包配置             | **没有**     | 无 `build` 段、无 `files`/`extraResources`/`asar` 配置、无 `electron-builder.yml`                                                 |
| 应用图标             | **没有**     | `apps/desktop` 下没有 `.icns`/`.png` 资源                                                                                         |
| macOS 签名           | **没有**     | 本机 `security find-identity -v -p codesigning` 没有 `Developer ID Application` 证书                                              |
| 公证                 | **没有凭据** | `xcrun notarytool` 可用（1.1.2），但没有 ASC API Key/Issuer                                                                       |
| 自动更新             | **没有**     | 无 electron-updater、无更新源                                                                                                     |
| 发布 CI              | **没有**     | `.github/workflows/` 只有 `ci.yml`，运行 `pnpm check`；没有 release workflow、没有 secrets                                        |
| Windows/Linux 安装包 | **没有配置** | 只在 macOS/Linux 桌面按 README 从源码启动                                                                                         |

身份相关：

- `productName` 与 `app.setName` 都是 `Herdbeat`；包名 `@herdbeat/desktop`。
- **桌面包没有配置 `appId` 或 bundle id。** `pro.sigla.herdbeat` 目前只是 `apps/mobile/app.json` 的应用标识，不能直接假定桌面也拥有它。打包前必须确认标识归属；如果产品决定对齐，再显式写入打包配置。
- 没有 `build/` 资源目录约定，图标和签名身份都需要新建。

## 2. 今天可以验证的本地构建

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @herdbeat/desktop exec electron --version   # v45.4.1
pnpm --filter @herdbeat/desktop start
```

完成判据：

- `pnpm build` 成功，`apps/desktop/dist/main.js` 和 `dist/preload.cjs` 存在。
- Electron 版本与 `apps/desktop/package.json` 的 `electron` 一致（当前 45.4.1）。
- `start` 打开 Herdbeat 窗口并发现本机 core；发现、接管和布局的隔离验收走 `desktop` skill，不在本 skill 重复。

注意：

- **必须先 `pnpm build`。** 主进程通过 `import.meta.resolve("@herdbeat/web/assets")` 找渲染资源；未构建时窗口空白或加载失败。安装包里的路径解析同样依赖这一点。
- 首次运行会下载 Electron 运行时；无网络时启动失败，这一步不等于打包失败。

## 3. 打包前必须补齐的东西

按顺序做，每步都有独立完成判据。**在这些条件满足前，不存在可分发的桌面安装包。**

### 3.1 选定打包器

仓库没有既定选择。先决定 electron-builder 或 electron-forge，再写入依赖和配置；不要凭印象假设已有配置。

```sh
pnpm --filter @herdbeat/desktop add -D electron-builder
```

这一步会改 `apps/desktop/package.json` 和 `pnpm-lock.yaml`，属于产品决策，先征得用户同意。

### 3.2 解决 workspace 依赖打包

主进程运行时导入：

- `@herdbeat/companion/workbench`
- `@herdbeat/environment/server`
- `@herdbeat/terminals/server`
- `@herdbeat/web/assets`（通过 `import.meta.resolve`）

这些是 pnpm workspace 符号链接。electron-builder 默认不保证跟随 pnpm 的 `node_modules` 符号链接，也不保证 `import.meta.resolve` 在 asar 内解析到同一路径。打包前先选一条策略并验证：

1. 打包时把依赖展开成真实目录（例如 hoisted node-linker 或打包器配置），或在构建期把主进程依赖 bundle 成单文件。
2. 显式复制 `apps/web/dist` 到 `extraResources`，并调整主进程资源解析，避免依赖 asar 内的符号链接。

当前两条都未实现、未验证。**不要直接生成 dmg 然后声称可用**——先验证打包后的 App 能否启动并显示工作台。

### 3.3 应用图标与元数据

需要一个 1024×1024 PNG，生成 `icon.icns` 供 macOS 打包使用。仓库没有图标源文件；向设计/产品取。打包配置还应明确 `appId`、版本号和 `productName`，版本号不要继续用占位的 `0.0.0`。

### 3.4 打包命令（配置完成后）

```sh
pnpm build
pnpm --filter @herdbeat/desktop exec electron-builder --mac --arm64
```

- 未签名模式用于本机自测，产物在 `apps/desktop/dist/` 或打包器默认输出目录，具体路径取决于配置。
- 通用包（Intel + Apple Silicon）需要 `--universal`，并确认所有原生依赖都同时包含 x64/arm64；当前桌面没有额外原生模块，但这个结论要在打包后复核。
- 完成判据不是命令退出 0，而是：打开产物 App、窗口加载出工作台、能发现本机 core。未验证这一点时只能写「出包成功，运行未验证」。

## 4. 签名与公证

### 4.1 检查现有凭据

```sh
security find-identity -v -p codesigning
xcrun notarytool --version
xcrun stapler --version
```

本机 2026-11-24 的结果：只有 Apple Development 和一张 Apple Distribution 证书，**没有 `Developer ID Application`**。Developer ID 是 macOS 对外分发和公证的前提；没有它时只能出未签名包，其他 Mac 首次打开需要右键「打开」或 `xattr -dr com.apple.quarantine`，不能作为正式发布物。

凭据只能由账号持有人提供，放在仓库外并设 `chmod 700`。不要创建 Apple 账号、不要生成或导出私钥、不要打印证书内容。需要补齐：

- **Developer ID Application 证书**（Apple Developer 后台创建，团队归属需确认）。
- **App Store Connect API Key**（`.p8`、Key ID、Issuer ID），用于 `notarytool`。
- 证书私钥与 `.p12` 的口令管理方案（钥匙串或 CI secret）。

### 4.2 签名与公证命令（凭据具备后）

```sh
codesign --verify --deep --strict --verbose=2 "/path/Herdbeat.app"
xcrun notarytool submit /path/Herdbeat.dmg \
  --key /absolute/path/AuthKey_<KeyID>.p8 \
  --key-id <KeyID> --issuer <IssuerID> --wait
xcrun stapler staple /path/Herdbeat.dmg
xcrun stapler validate /path/Herdbeat.dmg
spctl --assess --type execute --verbose=4 "/path/Herdbeat.app"
```

完成判据：`codesign` 通过、`notarytool` 返回 `status: Accepted`、`stapler validate` 通过、`spctl` 返回 `accepted`。只跑其中一两条不能算完成。公证失败时用 `xcrun notarytool log <submission-id> ...` 看具体哪个二进制缺少 hardened runtime 或签名。

### 4.3 CI 发布

当前不存在桌面发布工作流。要加时至少需要：

- 独立的 release workflow（手动触发，不跟随每次 push）。
- 签名证书、`.p12` 口令、ASC API Key 作为受保护的 CI secrets。
- 产物校验（签名、公证、`spctl`）和上传目标。
- 版本号来源与更新源策略。

这些都没有配置。**不要根据其他项目的 workflow 假定 Herdbeat 已有发版流水线。**

## 5. 失败处置

| 症状                                                  | 真因                                             | 处置                                                                     |
| ----------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------ |
| App 窗口空白或加载失败                                | 未 `pnpm build`，`@herdbeat/web/assets` 不存在   | 根目录 `pnpm build` 后重试                                               |
| 打包后启动即退出 / `Cannot find module @herdbeat/...` | workspace 依赖没被装进包，或 asar 内符号链接失效 | 按 3.2 选择展开依赖或显式复制资源；重新验证启动                          |
| `electron-builder: command not found`                 | 未安装打包器                                     | 先决定并添加依赖，不要用 `pnpm dlx` 的未知版本直接出正式包               |
| `skipped macOS code signing` / 产物未签名             | 没有 Developer ID 或未配置签名身份               | 出未签名自测包并如实标注；正式分发等证书                                 |
| `code signing identity ... not found`                 | 钥匙串里没有对应证书，或 `CSC_NAME` 写错         | `security find-identity -v -p codesigning` 核对                          |
| notarize `Invalid`                                    | 某二进制未 hardened runtime、缺权限或签名不完整  | `xcrun notarytool log` 查明细后重签                                      |
| 其他 Mac 提示「无法验证开发者」                       | 未签名或未公证                                   | 这是分发缺口，不是用户操作问题；只能补签名/公证                          |
| `Electron failed to install correctly`                | 运行时下载失败                                   | 在 `apps/desktop` 重跑 `node node_modules/electron/install.js`，确认网络 |

## 6. 实测证据（2026-11-24）

环境：macOS，Node v26.3.1，pnpm 10.34.3，Electron 45.4.1，Xcode 26.5。

| 命令                                                              | 结果                                                 |
| ----------------------------------------------------------------- | ---------------------------------------------------- |
| `pnpm --filter @herdbeat/desktop build`                           | 通过，生成 `dist/main.js`、`dist/preload.cjs`        |
| `pnpm --filter @herdbeat/desktop exec electron --version`         | `v45.4.1`                                            |
| `pnpm --filter @herdbeat/desktop exec electron-builder --version` | 失败：`Command "electron-builder" not found`         |
| `security find-identity -v -p codesigning`                        | 3 张有效证书，均非 `Developer ID Application`        |
| `xcrun notarytool --version`                                      | `1.1.2 (41)`                                         |
| 检查 `.github/workflows`                                          | 只有 `ci.yml`（`pnpm check`），没有 release workflow |
| 检查 `apps/desktop`                                               | 无 `build/`、无图标、无打包配置                      |

未验证：dmg/zip 产物、签名、公证、Gatekeeper、自动更新、Windows/Linux 安装包、打包后 App 的真实启动。原因：缺少打包器配置、图标和签名凭据；本轮不创建凭据、不执行分发。

## 7. 边界

- **不对外分发。** 不上传 dmg、不发布 release、不创建公证提交，除非用户当轮明确授权且凭据已经就位。
- 不生成、打印或提交证书私钥、`.p8`、钥匙串口令；不创建 Apple/Expo 账号。
- 不把未签名包说成可发布包，不用本机自测启动代替安装包验收。
- 不改 `apps/mobile/app.json` 的应用标识来给桌面复用；桌面标识需要单独决策。
- 打包器、图标、签名身份和工作流都是待补项，不是已有配置；报告里逐条标为「准备步骤」或「未验证」。
