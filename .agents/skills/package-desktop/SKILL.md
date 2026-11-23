---
name: package-desktop
description: 本地出 apps/desktop（Electron）macOS 安装包——渲染层构建 → electron-builder universal dmg/zip → Developer ID 签名 + notarize → Gatekeeper 验签。参数 `testnet` | `mainnet`，可加 `unsigned`。当大佬要本地打桌面包、出签名/公证的 mac 包、验证签名链路、或首次配置桌面签名凭据时用。正式发版走 CI（desktop-release.yml），不走本 skill。
argument-hint: testnet | mainnet [unsigned]
---

本地出 macOS 桌面包。**正式发版 = 在 Actions 手动触发 `.github/workflows/desktop-release.yml`（选 develop / main 分支）**（签名、公证、上传 R2 全在 CI）；本 skill 只在本地打通 / 自测 / 应急出包时用。规则全集见 `apps/desktop/AGENTS.md`「发版」。

## 🔴 硬约束

- **本地包不传 R2**：`dist/latest-mac.yml` 一换，所有已装 App 就拉这个包。
- **网络参数必填**，不猜。`NETWORK` 决定 App 身份（`appIdentity.mjs`）与渲染层 API origin；脚本已按网络钉死 `SIGLA_PUBLIC_API_BASE_URL`（`build-desktop.mjs` 缺省是 testnet，mainnet 不显式给就会连错后端）。
- `SIGLA_DESKTOP_VERSION` 只许 `x.y.z`，带 `-rc` 会让 electron-updater 改走 beta 渠道。
- 签名凭据只放 `~/.sigla/desktop-signing/`（0700，仓库外），**不进 git、不打印内容**。
- 只能在 mac 上出 mac 包；Windows 包（Azure Trusted Signing）只走 CI。

## 出包

```bash
.claude/skills/package-desktop/scripts/package-mac.sh testnet            # 签名 + notarize + 验签
.claude/skills/package-desktop/scripts/package-mac.sh mainnet
.claude/skills/package-desktop/scripts/package-mac.sh testnet unsigned   # 无凭据时自测用
```

- 产物：`apps/desktop/dist/<Sigla|Sigla-Testnet>-<version>-mac-universal.{dmg,zip}`。
- Sentry（SIG-58）：DSN / auth token 缺省读 `~/.sigla/sentry/`（`dsn.json` 的 `sigla-desktop`、`auth-token`），有 token 才上传渲染层与 main 的 source map。验链路加 `SIGLA_PUBLIC_SENTRY_PROBE=1`：启动 3s 后两侧各报一条 `sigla sentry probe (renderer|main)`；🔴 探针包只自测，不分发。
- signed 模式 notarize 要连 Apple，通常 3–15 分钟；脚本末尾跑与 CI 相同的三条验签（`codesign --verify --deep --strict` / `stapler validate` / `spctl --assess`），全过且 `Authority=Developer ID Application: zhiyi chen (724DYNL74A)` 才算完成。
- unsigned 包：别的 Mac 首次打开要右键→打开，或 `xattr -dr com.apple.quarantine <App>`；自动更新只到弹提示，安装会被 Squirrel.Mac 拒（新旧包须同一 Developer ID）。
- 冒烟：Bash 关 sandbox 跑 `"<App>.app/Contents/MacOS/<名>" --user-data-dir=$(mktemp -d)`，20s 后看该目录 `shell-state.json` 的 `lastRoute`（有 = 渲染层跑起来了）。

## 一次性 setup（签名凭据）

已在本机做过（2026-11-10）：证书 `Developer ID Application: zhiyi chen (724DYNL74A)` 到期 2027-12-10；API key `Sigla Desktop Notarize`（Key ID `SQ8B9734H5`）。换机 / 证书过期才重做。

缺 `~/.sigla/desktop-signing/signing.env` 时做。🔒 Apple 后台建证书 / API key 是建凭据：大佬**当轮明确授权**后才可派 `ego-browser-runner` 代点（无授权会被权限闸拒，不绕），否则大佬手动点。

1. **私钥 + CSR**（agent 可做）：
   ```bash
   D=~/.sigla/desktop-signing; mkdir -p $D && chmod 700 $D && cd $D
   openssl genrsa -out developer-id.key 2048 && chmod 600 developer-id.key
   openssl req -new -key developer-id.key -out developer-id.csr -subj "/CN=Sigla Desktop Developer ID"
   ```
2. **Developer ID Application 证书**（大佬）：developer.apple.com/account 右上角团队选 **zhiyi chen（724DYNL74A）**（🔴 不是 EDGEX DAO PTE. LTD.） → 证书 → `+` → Developer ID 区的 **Developer ID Application**（不是 Installer / Apple Distribution）→ Sub-CA 选 **G2** → 上传 `developer-id.csr` → 下载 `.cer`。
   - 只有 **Account Holder**（或被授予 Developer ID 权限的 Admin）能建；每团队上限 5 张，别乱建。
3. **App Store Connect API key**（大佬）：appstoreconnect.apple.com（同团队 zhiyi chen）→ 用户和访问 → 集成 → App Store Connect API → 团队密钥 → `+`，名 `Sigla Desktop Notarize`，权限 **Developer** → 记 **Issuer ID** 与 **Key ID** → 下载 `.p8`（🔴 只能下一次）→ 移到 `~/.sigla/desktop-signing/AuthKey_<KeyID>.p8`。
4. **合成 .p12**（agent 可做）：
   ```bash
   .claude/skills/package-desktop/scripts/make-p12.sh <下载的.cer> <KeyID> <IssuerID>
   ```
   校验证书类型与私钥配对 → 出 `developer-id.p12`（3DES：OpenSSL 3 默认 AES 的 p12 `security import` 读不了）→ 随机密码存钥匙串 `sigla-desktop-csc` → 写 `signing.env`。

同一套凭据就是 CI environment `desktop-release` 要的 secrets：`MAC_CSC_LINK` = `base64 -i developer-id.p12`、`MAC_CSC_KEY_PASSWORD` = `security find-generic-password -s sigla-desktop-csc -w`、`APPLE_API_KEY_P8` = .p8 内容、`APPLE_API_KEY_ID` / `APPLE_API_ISSUER`。配不配 CI 由大佬定。

## 排障

| 现象 | 原因 / 修法 |
|---|---|
| `SIGLA_DESKTOP_SIGN=1 但缺签名凭据：…` | `releaseConfig.mjs` 的护栏；`signing.env` 或 .p8 缺 |
| `skipped macOS code signing … identity explicitly is set to null` | 走了 unsigned（没设 `SIGLA_DESKTOP_SIGN=1`） |
| `security: SecKeychainItemImport: MAC verification failed` | p12 是 AES 加密；用 `make-p12.sh` 重出 |
| notarize 报 `Invalid` | `xcrun notarytool log <id> --key $APPLE_API_KEY --key-id … --issuer …` 看明细（多为某二进制没 hardened runtime） |
| 打包 App 启动即 exit 137 | 翻 fuse 后 ad-hoc 签名失效（SIGLA-2243 分支），需 `electronFuses.resetAdHocDarwinSignature`；签名包不受影响 |
