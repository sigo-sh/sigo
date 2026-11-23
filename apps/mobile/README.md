# Sigla Mobile

原生移动 App v1（只读观察版 · iOS 优先）。RN + Expo，复用三层 React-free 金融内核（ADR-0033/0034）。
PRD：[`.scratch/native-mobile-app/PRD.md`](../../.scratch/native-mobile-app/PRD.md)；实证账：[`FINDINGS.md`](./FINDINGS.md)。

## App 身份：一个 HL 网络一个 App（ADR-0303）

| 网络 | App | bundle id / Android package | 深链 scheme | 出包 profile |
|---|---|---|---|---|
| testnet | **Sigla Testnet** | `pro.sigla.mobile.testnet` | `sigla-testnet://` | `development` / `preview` / `production-testnet`，本地 `.env.local` 默认 |
| mainnet | **Sigla** | `pro.sigla.mobile` | `sigla://` | `production` |

两个 App 可同装一台设备。唯一输入是 `EXPO_PUBLIC_HL_NETWORK`，`app.config.ts` 经 `appIdentity.ts` 推出全部身份字段；scheme 与桌面共用 `@sigla/shared-kernel/app-scheme` 一张「网络 → scheme」表。本地 dev client 默认是 **Sigla Testnet**：Maestro `appId`、agent-device `open`、`simctl openurl` 深链都用 testnet 值。🔴 本地切网络后 `ios/` / `android/` 的 CNG 产物仍是旧身份，要 `expo prebuild --clean` 后重编。

## 跑起来

两种模式 —— 取决于该屏是否触达原生模块：

### A. Expo Go（公共行情屏，最快）

市场列表 / 行情详情（盘口·成交）无自定义原生模块 → Expo Go 即可：

```bash
pnpm --filter mobile start:go
# Metro 起后：xcrun simctl openurl booted "exp://127.0.0.1:8081"
#（或 Expo Go 内手输 URL；终端按 i 开 iOS）
```

### B. Dev client（内置钱包 / Account tab）

密钥金库（`modules/sigla-key-vault`，ADR-0177）是原生模块 → **脱离 Expo Go**，需 prebuild + pods 的自定义 dev client：

```bash
# 1) 配 env（见 `.env.example`）
cp .env.example .env.local

# 2) 生成原生工程 + 装 pods（首次 / 原生依赖变更后；切过 EXPO_PUBLIC_HL_NETWORK 要加 --clean，App 身份随网络变）
pnpm --filter mobile exec expo prebuild --platform ios
cd ios && pod install && cd ..

# 3) 起 dev client（自愈 metro：探测在不在，缺则后台拉起再等 ready，无需另开终端）
pnpm --filter mobile ios
#   动了 native 依赖/Podfile/app.json → pnpm --filter mobile ios:build（重编）
#   改动「看着没生效」= 陈旧 bundle → pnpm --filter mobile ios --clear
#   iPhone 真机调试（自动签名，连 metro）→ pnpm --filter mobile ios:device（首次加 build）
```

> 选档 / 坑速查见 [`run-mobile` skill](../../.claude/skills/run-mobile/SKILL.md)（引擎 `scripts/ios-sim.sh`；真机 `scripts/ios-device.sh`）。
> mobile 只支持内置钱包（ADR-0182）：账户来源 = 助记词派生 / 导入私钥，没有社交登录、外部钱包、关联桌面。

## 出包上 TestFlight（本地构建）

上面的 dev client 是**模拟器 / Debug / 不签名**，只够开发。上 TestFlight 要的是
**Release + 真机 + 签名的 `.ipa`**，走 `eas build --local`：在本机跑 EAS 同款构建流程、
复用 `eas.json` 的 `production` profile，**不耗云端额度**。云端版（`eas build` 不带 `--local`）
用同一份配置，二选一。

前置（一次性）：

- 付费 Apple Developer 账号 + App Store Connect 建好对应网络的 App 记录（Sigla = `pro.sigla.mobile`，submit profile `production`；Sigla Testnet = `pro.sigla.mobile.testnet`，submit profile `production-testnet`）
- 装 fastlane：`brew install fastlane`（`eas build --local` iOS 必需）
- **完整 Xcode（带 iOS SDK）**：`xcode-select -p` 指向 `/Library/Developer/CommandLineTools` 时
  `xcrun --sdk iphoneos` 取不到 SDK，Rust 金库会在 pod install 期报 `ensure-ios.sh 失败`。
  指向带 SDK 的那支 Xcode：`export DEVELOPER_DIR=/Applications/Xcode-27.1.0.app/Contents/Developer`
  （判断某支 Xcode 可用：`DEVELOPER_DIR=<Xcode>.app/Contents/Developer xcrun --sdk iphoneos --show-sdk-path`
  能打印 SDK 路径；残缺的安装会报 `missing xcrun`）
- **磁盘可用 ≥ 25 GB**：archive 峰值实测 ~14 GB；失败构建还会在 `$TMPDIR/eas-build-local-nodejs/`
  留下 ~9 GB 临时目录，反过来加剧空间不足
- `eas login` + `eas init`（首次：链 Expo 项目、写 `projectId`/`owner` 进 `app.json`）
- 签名凭证：`eas credentials`（EAS 自动建 distribution 证书 + provisioning profile 并托管，云/本地共用）
- submit 鉴权：ASC → Users and Access → Integrations 建 App Store Connect API Key，下 `.p8`
  放 `apps/mobile/credentials/asc-api-key.p8`（已 gitignore），把 `eas.json` submit 段的
  `ascApiKeyId` / `ascApiKeyIssuerId` / `ascAppId` / `appleTeamId` 占位填真值
- EAS 环境变量：`.env.local` 不上 EAS 云，`.env.example` 里需要的 `EXPO_PUBLIC_*` 须 `eas env:create --environment production
  --name EXPO_PUBLIC_<NAME> --value <真值>`；sensitive 可见性的变量本地 `--local` 构建也会被拉取

出包 + 上传（细节与坑见 `ship-testflight` skill）：

```bash
# 1) 本地出签名 ipa + 网络闸（前置闸 / env / 清 metro 缓存 / shipNetworkGuard 全在脚本里）
pnpm --filter mobile ship:build mainnet          # 或 testnet；新 bundle 首次加 --interactive

# 2) 把 ipa 传上 TestFlight（profile 与网络同名：production / production-testnet）
pnpm --filter mobile exec eas submit -p ios --profile production --path <产物.ipa> --non-interactive

# 查 ASC：App 记录（ascAppId）与 build 处理状态
pnpm --filter mobile asc apps
pnpm --filter mobile asc builds --network mainnet
```

> 云端构建（不本地）：`eas build -p ios --profile production` → `eas submit -p ios --profile production --latest`。

## 版本号与最低版本闸（ADR-0319 / 0357 / 0368）

`app.json` 的 `expo.version` 是原生营销版本；`buildNumber` 由 EAS remote autoIncrement 自增。**版本号默认复用**：同一版本连发多包是常态，`pnpm --filter mobile ship:build <网络> --version 1.0.3` 才升（脚本写 `app.json` → 重算 OTA fingerprint 基线 → 自动提交）。

四份文件各管一段，动规则前先看它们：

| 文件 | 管什么 |
|---|---|
| `app.json` → `expo.version` | 唯一原生版本来源；`runtimeVersion` 按它走（`policy: appVersion`） |
| `packages/client-version/releases.json` | 每次出包一条台账（版本 / 日期 / sha / 网络）；同版本多条允许 |
| `packages/client-version/policy.json` | 每网每平台的**最低客户端版本**线；低于线的请求被 Server 回 `426` |
| `ota-fingerprint.baseline.json` | OTA 闸：原生指纹变了而版本没升 → 拒绝推 OTA，此时必须 `--version` |

规则全文：ADR-0319 §6、落地修订 ADR-0357 / ADR-0368。

## OTA（EAS Update，SIGLA-669）

定位：**JS / 样式 / 文案 / 资产的快速修复通道**，不是发版通道。合规红线（ADPLA §3.3.1(C)）：**只能修，不能发功能**；违了是下架不是驳回。事实底座：[`docs/spikes/mobile-rn-libs/eas-update-ota-FINDINGS.md`](../../docs/spikes/mobile-rn-libs/eas-update-ota-FINDINGS.md)。

### 配置定案

| 项 | 取值 | 为什么 |
|---|---|---|
| 依赖 | `expo-updates@~58.0.21`（SDK 58 矩阵；票面曾写 `~57.0.21` 已随升 SDK 过期） | ADR-0126 §4.1 ①态 |
| `runtimeVersion` | `{ "policy": "appVersion" }` | **不是**官方推荐的 `fingerprint`。eas-cli [#4137](https://github.com/expo/eas-cli/issues/4137) / [#3954](https://github.com/expo/eas-cli/issues/3954) 命中本仓（named iOS autolink 库全有 + 纯 CNG）→ fingerprint 当 runtime key 会**静默零送达** |
| `@expo/fingerprint` | **CI / 推送闸**，不当 runtime key | 指纹变了而 `expo.version` 没 bump → 拦 OTA |
| channel | `development` / `preview` / `production` / `production-testnet` | 与 build profile 同名；testnet TestFlight 包独立 channel，避免 mainnet OTA 串包 |
| `cli.requireCommit` | **保持 `true`** | build≠update 结构性差异的唯一护栏；**永不为赶 hotfix 关掉** |
| `.easignore` | **不要加** | eas-cli [#4259](https://github.com/expo/eas-cli/issues/4259)：从 git root 读且会禁用 `.gitignore` |

`app.json` 是严格 JSON，`runtimeVersion` 理由注释落在 `eas.json` production 段与本 README。

### 怎么推

**唯一入口**（禁止裸跑 `eas update`）：

```bash
# 所有 OTA 先进 preview，人工验完再晋升
pnpm --filter mobile ota:update -- --channel preview --environment preview -m "fix: …"

# production：脚本默认补 --rollout-percentage 10（MTTR ≠ 0：本次启动下载、下次启动生效，已下坏包的用户必再跑一次）
pnpm --filter mobile ota:update -- --channel production --environment production -m "fix: …"

# preview 验过的产物晋升 production（不重新 bundle）
pnpm --filter mobile exec eas update:republish --branch preview --destination-branch production -m "promote: …"
```

脚本会：① 强制 `--environment` 与 channel 对齐 ② 先跑 fingerprint 闸 ③ production 默认 10% 灰度。

### 🔴 本仓 footgun：漏 `--environment`

`eas update` **漏带** `--environment` 会回落本地 `.env` → `EXPO_PUBLIC_*`（如 `EXPO_PUBLIC_HL_NETWORK`）内联成 `undefined` → **一推全量挂掉，binary 侧零征兆**。发布入口缺该 flag 直接 exit 1。

仓内护栏自检：

```bash
pnpm --filter mobile ota:environment-footgun-proof
```

真人反证（需 EAS 凭证，**只准非生产 channel**；本仓 CI 环境无凭证时列为 residual）：

```bash
cd apps/mobile
# 故意漏 --environment——禁止经 ota:update 入口
pnpm exec eas update --channel preview -m "SIGLA-669 anti-proof: omit --environment" --non-interactive
# 在产物 bundle 里核 EXPO_PUBLIC_* 是否为 undefined（启动 parseHlNetwork 即抛）
```

### 灰度与止血

- production 一律 `--rollout-percentage 10` 起步，观察后再拉到 100（`eas update:edit`）
- **止血**：`eas channel:pause production`（尚未拉到坏包的用户立刻不再受影响）→ 评估 → `eas update:rollback` / `roll-back-to-embedded` → `eas channel:resume production`
- 🔴 **OTA 不是 kill switch**。紧急停机（拦下单等）归 `apps/server` 远程配置，不寄望 OTA（回滚有一次坏包会话的物理延迟）

### fingerprint 闸

```bash
pnpm --filter mobile ota:fingerprint          # 比对 ota-fingerprint.baseline.json，漂移则红
pnpm --filter mobile ota:fingerprint:write    # 出新 binary / bump version 后刷新基线
```

基线与当前 `expo.version` 绑定：原生面变了必须 bump `app.json` 的 `version`、出新 binary、再刷新基线，否则 OTA 入口拒绝推送。

### 端到端验收（MTTR ≠ 0）

装一个旧 binary → `ota:update` 推一条到对应 channel → **第一次启动下载、第二次启动生效**。需真机 / 已配置 channel 的 release 包；无设备时列为 residual，勿伪造。

## 校验

```bash
pnpm --filter mobile exec tsc --noEmit -p tsconfig.json   # 类型
pnpm --filter mobile exec expo export --platform ios      # 编译层打包（Hermes 字节码）
pnpm --filter mobile ota:fingerprint                      # OTA 原生面闸
pnpm --filter mobile ota:environment-footgun-proof        # --environment 护栏
```

## E2E / UI 验证（Maestro）

用 [Maestro](https://maestro.dev)（mobile-dev-inc）在 iOS simulator 上驱动 App 做 UI 验证——Expo 官方推荐的 E2E 方案。**完整跑法（起 metro → deeplink 连 → 跑 flow → 截图诊断）见 [`verify-mobile` skill](../../.claude/skills/verify-mobile/SKILL.md)**。

flow 在 [`.maestro/`](./.maestro/)：

| flow | 用途 |
|---|---|
| `markets-nav.devclient.yaml` | Markets 屏只读导航（一级 tab Crypto ⇄ Spot + BTC 行），dev-client 用（无 launchApp）。包含证据地图结构化 metadata。 |

速跑（dev-client，App 已连 metro 在前台时）：
```bash
MAESTRO_CLI_NO_ANALYTICS=1 ~/.maestro/bin/maestro test .maestro/markets-nav.devclient.yaml
```

生成 Mobile Journey JUnit、截图、日志、Allure 详情和 capability 薄首页：

```bash
pnpm test:evidence:mobile
```

行情行已有 `markets-row-<coin>` 稳定 testID；签名路径仍需 dev 自动登录 seam。详见 skill。
