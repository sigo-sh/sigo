---
name: ship-testflight
description: 出 production 包并把 apps/mobile 新版本提交到 App Store Connect TestFlight（按网络传到 Sigla 或 Sigla Testnet 两个 App 之一）（eas build --local + eas submit，headless）。参数必填 `mainnet` | `testnet` 选 HL 网络（`/ship-testflight mainnet`）。当用户要发新版到 TestFlight、给团队/测试者推新构建、ship a TestFlight build 时用。前提=一次性 setup 已完成。
argument-hint: mainnet | testnet
---

把 apps/mobile 新版**发**到 TestFlight——`pnpm ship:build <网络>`（包着 `eas build --local`）出包 → `eas submit` 上传（headless，走 ASC API Key）。区别于 `sideload-ios`（本地 USB 装单台 ad-hoc 设备）：本 skill 走 **TestFlight 分发**给所有测试者。

**前提**：ASC API Key 的 `.p8` 在 `apps/mobile/credentials/`；ASC 已建该网络的 App 记录且 `eas.json` submit 段 `ascAppId` 已回填（`pnpm asc apps` 查）。bundle 首次出包还没凭证时，步骤 3 会指到 [`references/first-credentials.md`](references/first-credentials.md)。

## 步骤

### 0. 定网络（参数必填，不猜）
HL 网络是构建期常量（`EXPO_PUBLIC_HL_NETWORK`，SIGLA-712），由 `eas.json` 的 build profile 钉死：

| 参数 | build profile | submit profile | 网络 | App（ADR-0303） | 用途 |
|---|---|---|---|---|---|
| `mainnet` | `production` | `production` | HL mainnet | Sigla · `pro.sigla.mobile` | 真钱，给真实用户 |
| `testnet` | `production-testnet` | `production-testnet` | HL testnet | Sigla Testnet · `pro.sigla.mobile.testnet` | 签名活路径 QA（根 CLAUDE.md：testnet QA 跑通方可上生产） |

两个网络是**两个 App**（bundle id、ASC 记录、build 号序列、TestFlight 页都分开，`app.config.ts` 按网络推身份），测试者手机上同时装得下、看图标和名字就分得清网络——**不再靠手填 What to Test 区分**。`PROFILE` 同时用作 build 与 submit profile。
- 参数缺失 / 不是这两个值 ⇒ **停下问大佬**，不要默认任何一个（静默选错网 = 真钱路径指向测试网或反之）。
- 出包前核一次解析结果：`cd apps/mobile && pnpm exec eas config --profile <profile> --platform ios --non-interactive | grep -A4 '"env"'`，`EXPO_PUBLIC_HL_NETWORK` 必须等于参数。
- 包的全部配置只由 commit + profile 决定（ADR-0209）：API / Bot origin 是代码常量（`src/platform/api/siglaOrigins.ts`，按网络选），功能开关钉在 profile `env`。**不读 `.env.local`**，哪台机器、哪个 worktree 出包结果都一样。
**完成判据**：`PROFILE` / `NETWORK` 两个值定下且 `eas config` 核对一致。

### 1. 版本号（默认不动，显式 `--version` 才升）
**默认用 `app.json` 的 `expo.version` 现值出包**，同网同版本可连发多包（ADR-0368）：版本号只在原生面变了、要抬最低版本线、或 mainnet 对外语义需要新号时才升。

```bash
cd apps/mobile
pnpm ship:build "$NETWORK" --version 1.0.3   # 升版：写 app.json → 重算 OTA fingerprint baseline → 自动提交
```

- 出包前树必须干净（`cli.requireCommit`）；`--version` 的 `app.json` + `ota-fingerprint.baseline.json` 由脚本提交（消息 `chore(mobile): 版本升 <v> 出 <网络> TestFlight`），写文件前先验树，不干净的改动你自己处理。
- 每次出包成功都会往 `packages/client-version/releases.json` append 一条（版本 / 日期 / HEAD sha / 网络），**同版本多 sha 允许**；这条随发版提交。
- 该升的信号：原生面（依赖 / 原生模块 / SDK）变了——`pnpm --filter mobile ota:fingerprint` 会红，OTA 推不出去；或要在 `packages/client-version/policy.json` 抬线。
- `buildNumber` 仍由 EAS remote autoIncrement 自增，不需要人管。
- 机制全景（四份文件各管什么）：`apps/mobile/README.md`「版本号与最低版本闸」。
**完成判据**：版本决定做出（复用 / 升到 x.y.z）；升版时脚本已 commit。

### 2. 干净树（requireCommit）
`cli` 段 `requireCommit:true`（全局，对所有 profile 生效），工作树必须干净。提交所有改动。提交 `.ts` 若被 prettier-plugin-tailwindcss 卡（找 v3 `theme.css`）→ `git commit --no-verify` + 手跑 tsc/eslint 补闸。
**完成判据**：`git status --short` 为空。

### 3. 出包（本地）
```bash
cd apps/mobile
pnpm ship:build "$NETWORK" [--version x.y.z]   # 前置闸 → 清 metro 缓存 → eas build --local → 判 Build successful → shipNetworkGuard
```
脚本替你带齐 env（`EXPO_PUBLIC_HL_NETWORK`、ASC API Key 的 `EXPO_ASC_*`、团队类型、`npm_config_cache`）、出包前拦占位 `ascAppId`，日志落 `$TMPDIR/eas-build-<网络>.log`，结束只打一行结论 + 下一步 submit 命令。每条「为什么」写在 `scripts/shipBuild.mjs` 文件头。
**完成判据**：打印 `✔ 出包网络核对通过` 与 `✔ build <N> 出包完成`，ipa 路径在核对摘要里。

构建中看进度只读 `tail -3 "$TMPDIR/eas-build-<网络>.log"`；不要 `ps aux`（`eas build` 的 argv 带 ASC 凭据 / 证书 password）。

失败时脚本给出第一条线索，对照处理：
- `Credentials are not set up` = 该 bundle 首次出包，还没 App Store 凭证 → 读 [`references/first-credentials.md`](references/first-credentials.md)。
- 前置闸报找不到 iOS SDK、并打印 `DEVELOPER_DIR` → 内联给脚本：`DEVELOPER_DIR=<它打印的路径> pnpm ship:build "$NETWORK"`。
- `No space left on device` → 按前置闸清单清完重跑；失败的 `--local` 构建会在 `$TMPDIR/eas-build-local-nodejs/<uuid>` 留 ~9 GB，先 `rm -rf` 它。
- `hermes.xcframework ... No such file` = 瞬时网络，重跑。
- 日志里 `expo doctor` 报 N 项 failed 是非阻断警告，构建照常往下走。
- 判网只认 `builderEnvironment.env`（`shipNetworkGuard` 照此写，块数 ≠ 1 即 fail-closed）：日志里 `[READ_EAS_JSON]` 打印的 eas.json 全文两网都有，bundle 里的裸字符串 `"testnet"` 也无法隔离。
- 🔴 正式包只由 commit + profile 决定（ADR-0209）：`.env.local` 留在本机，不 export 进构建环境。

### 4. 提交到 TestFlight（headless）
```bash
EXPO_PUBLIC_HL_NETWORK="$NETWORK" pnpm exec eas submit -p ios --profile "$PROFILE" --path <步骤3 的 .ipa 绝对路径> --non-interactive
```
- 🔴 `EXPO_PUBLIC_HL_NETWORK` 必须内联：`eas submit` 跑 `expo config` 时不加载 `.env.local`、也不吃 build profile 的 `env`，漏了即 `exited with non-zero code: 1`（`app.config.ts` 报 `EXPO_PUBLIC_HL_NETWORK must be "mainnet" or "testnet", got undefined`，2026-11-19 实测，testnet build 12）。
- submit profile 与 build profile **同名**（`$PROFILE`）：`production` → Sigla 的 ASC 记录，`production-testnet` → Sigla Testnet 的 ASC 记录（extends `production`，只换 `ascAppId`，API Key / Team 共用）。🔴 把 testnet 包用 `production` 提交 = 往 mainnet 记录传一个 bundle id 不符的包，ASC 会拒；反之亦然。
- `ascAppId` 与 bundle 的对应用 `pnpm asc apps` 核（`ship:build` 出包前已拦占位值）。
- EAS 排队可能 >10 分钟停在 `Submitting`，属正常；等不及用 `pnpm asc builds --network "$NETWORK"` 看 ASC 有没有收到。
- 🔴 **别加 `--what-to-test`**：它走 EAS 的 changelog 参数，**仅 Enterprise 计划可用**，本账号带上直接 `Failed to schedule iOS submission`（2026-09-28 实测，build 41）。网络已由 App 身份区分，也不需要它。
**完成判据**：打印 `✔ Submitted your app to Apple App Store Connect!`。
- 报 `stdin is not readable ... Apple ID` = `eas.json` 缺 `ascAppId`（没它 eas 要 Apple 登录去建 App 记录，后台答不了）→ 回填 ascAppId 重跑。

### 5. 收尾（告诉用户，这些 Apple 侧/手机侧人来做）
告诉大佬本次传到了**哪个 App**（mainnet → Sigla / testnet → Sigla Testnet）+ build 号（`ship:build` 结论行里的号；两个 App 各自一条 build 号序列）。`pnpm asc builds --network "$NETWORK"` 显示 `VALID` = Apple 处理完。Apple 处理 ~5–10 分钟（发邮件）→ build 在该 App 的 TestFlight 页可用：`https://appstoreconnect.apple.com/apps/<ascAppId>/testflight/ios`，`<ascAppId>` 取 `eas.json` 里 `submit.$PROFILE.ios.ascAppId`（两个 App 不同）。已在 Internal 组的测试者在 TestFlight App 直接更新；**加新测试者** = ASC「Users and Access」邀请 Apple ID + 加进 Internal 组，**无需重新出包/submit**。

### 6. 若同时要推 OTA（SIGLA-669，可选）
binary 发完不等于 OTA。OTA 走 `apps/mobile` 的 `pnpm ota:update`（**禁止裸 `eas update`**），细则见 [`apps/mobile/README.md`](../../../apps/mobile/README.md)「OTA」节。硬约束摘要：

- `runtimeVersion` = `appVersion`（fingerprint 只当闸）
- 必须 `--environment`，与 channel 对齐；漏了 `EXPO_PUBLIC_*` 内联成 undefined
- production 默认 `--rollout-percentage 10`；止血 `eas channel:pause`；**OTA ≠ kill switch**（紧急停机归 `apps/server`）
- 只准修、不准发功能；`cli.requireCommit: true` 不得关；不加 `.easignore`
- bump 了原生面 / `expo.version` 后先 `pnpm ota:fingerprint:write` 再推
