---
name: verify-mobile
description: 在 iOS simulator 上用 agent-device 驱动原生 App（apps/mobile）定向验证代码变更——dev-slot 脚本独占模拟器并装本检出的壳（多 worktree 并行安全），读 a11y 树、点击、输入、截图取证。验证 React Native / Expo 移动端改动时用；web 走 `verify`，探索式找 bug 走 `diagnose-mobile`。
---

用 `scripts/dev-slot.mjs` 独占一台 simulator 并装上**本检出**的 App，再用 `agent-device` CLI **定向验证**：我知道要验什么，跑一遍看对不对。

> Android 不走本 skill（`dev-slot` 只管 iOS simulator，平台口径也不同）：模拟器 / 真机走 `verify-android`（同样是 agent-device，按 `--platform android`）。

**核心循环**：`snapshot -i` 读真实 a11y 树 → 拿 `@eN` ref → `press` / `fill` → 回读断言。每一步都基于当前屏的真实节点选目标，不猜选择器。

## 前提

- `agent-device` 钉在根 `devDependencies`（**exact，版本号以 `package.json` 为准**），一律 `pnpm exec agent-device`，不全局装、不 `npx`。它是 0.x、破坏性变更频繁，**升级要人工过一遍本文**：逐个 `help` 核本文用到的子命令与 flag，再看 release notes 的 breaking changes 是否落在本仓用到的面上（`mcp` 工具结果、`batch --steps` 的 JSON 形状本仓不消费）
- Xcode + 可用的 iPhone simulator；本检出已 `pnpm ios:build` 编过一次壳
- 自检：`pnpm exec agent-device doctor`（非 Apple 平台的 warning 可忽略）

## 1. 拿模拟器 + 装本检出的 App：只用 dev-slot

在**被验代码所在检出**（主仓或 worktree）根目录：

```bash
node scripts/dev-slot.mjs ios start --ticket SIGLA-<n> --wait 1800   # 自动挑空闲 iPhone；--sim "<名字>" 或 --udid <UDID> 指定
```

成功后 stdout 一行 JSON，取 `udid`、`metroPort`。不指定模拟器时，脚本在所有已 boot 的 iPhone 里挑一台没有锁、也没有活 agent-device session 的（新 iOS runtime 优先、同 runtime 里 iPhone 17 优先），所以多 boot 几台就能多个检出并行验 mobile。脚本负责：按 UDID 拿锁 → `pnpm ios`（只复用本检出的 metro、无条件把本检出的壳装上去、深链连 metro 启动）。动了 native 依赖 / Podfile / app.json 加 `--build`；改动「看着没生效」（陈旧 bundle）加 `--clear`。

为什么要锁：metro 端口各检出自带不冲突，但**模拟器上的 App 只有一份**，`pnpm ios` 会直接覆盖别人装的壳；agent-device session 也独占设备。所以 `start` 先查 `agent-device session list`：模拟器上有活 session（哪怕对方没用 dev-slot）就当被占、跳过它；没有空闲的就等，`--wait` 到期退出码 3、不装壳。是你自己的 session 就先 `agent-device close`；别人的就等或换一台 simulator，**不要 close 别人的 session**。复用了本检出已在跑的 metro 时，`stop` 不会停它。

**验完**：`pnpm exec agent-device close` → `node scripts/dev-slot.mjs ios stop`（停本检出的 metro、释放锁）。不替别人装回被覆盖的壳，下一个持锁者自己 `ios start`。`status` 看占用；metro 已死或锁超过 90 分钟的残留，下一次 `start` 会自动回收。

## 2. 开 session

本机装的是 **expo-dev-client 壳**：冷启动会停在「选 dev server」launcher，必须接管已在前台、已连上 metro 的实例。

```bash
pnpm exec agent-device open pro.sigla.mobile.testnet --foreground --platform ios \
  --udid <udid> --metro-port <metroPort>
pnpm exec agent-device wait stable 4000 240000    # 等 bundling 完：quietMs timeoutMs
```

- `--foreground` = 不重启 App，接管前台实例（重启会掉回 launcher）
- **一律「带 app 名 + 带 `--udid`」**：不带 udid 在多台 booted 目标时报 `AMBIGUOUS_MATCH`；`--foreground` 不带 app 名时反而拒收 `--udid`
- `--metro-port` 写进 session，之后 `metro reload` 直接复用；也可用 `--launch-url <deeplink>` 一并跳到入口

## 3. 读屏 → 动作 → 回读

```bash
pnpm exec agent-device snapshot -i                  # 带 ref 的可见节点树（--depth 3 限深省 token）
pnpm exec agent-device press @e42                   # 按 ref 点
pnpm exec agent-device press 'label="Close sheet"'  # 按选择器点
pnpm exec agent-device fill @e28 "8.00"             # 输入（替换语义）
pnpm exec agent-device find "Trade settings"        # 包含匹配，返回 ref + 坐标
pnpm exec agent-device diff                         # 与上次 snapshot 对比
```

**选择器 key**（值精确匹配，多词加引号）：`id role text label value visible hidden editable selected focused enabled hittable`。`id=` 即 RN 的 `testID`。testID 约定 kebab-case、function-first、列表带实体后缀：`tab-trade` · `order-price-input` · `order-submit` · `order-confirm-sheet` · `market-row-BTC`。找现成 testID：`rg -o 'testID="[^"]+"' apps/mobile/src`。

## 踩坑（都在本仓 simulator 上复现过）

- 🔴 **本地壳是 Sigla Testnet 身份**（ADR-0303：`.env.local` 默认 testnet ⇒ `pro.sigla.mobile.testnet`，深链 `sigla-testnet://`；mainnet 的 `pro.sigla.mobile` / `sigla://` 是另一个 App）。`agent-device open` / Maestro `appId` / `simctl openurl` 都要用 testnet 值，否则拉起的是另一个 App 或无人接。切过网络的检出，`ios/` 的 CNG 产物仍是旧身份：先 `pnpm --filter mobile exec expo prebuild --platform ios --clean` 再 `dev-slot ios start --build`
- ⚠️ **`simctl openurl` 自定义 scheme 时可能弹「Open in "Sigla Testnet"?」确认框**（不必然出现）：出现时不点 Open 看着像深链没生效；`snapshot -i` 找到 Open 按钮点掉再继续
- 🔴 **`--settle` 在实时行情屏不可用**：价格持续刷新，`press --settle` 必报 `not settled after 10003ms`（动作本身成功了）。改用 `wait stable <quietMs> <timeoutMs>` 或 `wait <ms>`
- 🔴 **ref 在任何变更后失效**：`fill @e28` 之后同一元素会变成 `@e46`。每轮动作前重新 `snapshot -i`，或用选择器 / `find`
- 🔴 **`find` 唯一命中会直接 tap**（`id=` 与文本形式都会）——只读定位用 `snapshot`，别用 `find`
- ⚠️ **`fill` 是替换不是追加**：`8.00` → `fill "5"` → 读回 `"5"`。下单类输入仍要回读校验
- ⚠️ **横向 pager / FlashList**：`gesture pan` 横拖会误点中行，用 `gesture swipe`；`scroll` 推不动 FlashList，要 raw swipe。屏没动先怀疑驱动，别急着当列表 bug
- ⚠️ **竖向滚动别用 `agent-device scroll`**（SIGLA-681）：它自己挑起点（视口高 90% 处），落在吸底 CTA / 底部 tab bar 上时起手点不在 `ScrollView` 里，命令回 `success: true` 而屏一动不动（静默 no-op）。验滚动改用 `gesture pan <x> <y> <dx> <dy> <ms>` 自己指起点。屏没动先怀疑取证手势，别急着当 App bug
- ⚠️ **sheet 关闭动画中重开会自己收回**：下拉关 sheet 后等动画结束再开
- ⚠️ **红屏后 metro reload 残留的 LogBox 会吃触摸**：点击全无响应先 `open --relaunch`
- ⚠️ `Simulator AX snapshot unavailable (circuit-disabled); used XCTest ...` 是正常回落，snapshot 照常工作
- ⚠️ `screenshot --out` 出的是 @1x 点尺寸（iPhone 17 → 402×874），量设计稿别混
- 🔴 **只按 pid 结束自己起的进程**：多个检出共用本机端口，`lsof -ti:<port> | xargs kill` 会杀掉别的 worktree 的 metro（2026-11-09 实踩）。起进程时记下 pid，收尾 `kill <pid>`，或 `node scripts/dev-stack.mjs stop`（只停工作目录在本检出内的 wrangler / vite / 替身）；端口先 `lsof -iTCP:<port> -sTCP:LISTEN` 核空闲再用
- 🔴 **模拟器实测和 `pnpm check`（含 test job）串行跑**：两者同时跑会把本地 workerd 压垮（bot / server 报 503、session RPC 断），实测结论作废。先测完再跑，或跑完再测。提交 / 推送不再触发全量闸（ADR-0308：pre-commit / pre-push 只做不可逆检查），不用为钩子错开

## Gallery 视觉对账（kit 改版 / 原语实现票的验收证据，ADR-0228 决策 6）

`src/ui/**/*.gallery.tsx` 在 **iOS 27 runtime** 的模拟器上截图，与 canvas 上对应 Mobile kit 板（Play 视图）并排比对。契约（props 取值）归 `pnpm design:check`，这里只管**外观**。

- 🔴 **必须 iOS 27**（`xcrun simctl list runtimes` 有 27.0 / 27.1）：kit 判官是 iOS 27，iOS 26.5 的玻璃件有渲染噪声（SIGLA-1891 A/B 实测），不能当证据。没有 27 runtime 就如实写「用的是 iOS xx，玻璃件不作数」。dev-slot 只挑已 boot 的 iPhone，27 的设备要先 `xcrun simctl boot <udid>`，再 `--udid` 指定。
- 深链直达单个故事，不用滚列表：`sigla-testnet://dev/ui/<组件文件夹名>`（`chip` / `button` / `segmented` …，id = `src/ui/<层>/<kebab 文件夹>`）。只有 testnet 包有 Gallery。故事页自带 Light / Dark 切换（testID `ui-gallery-theme`），两档各截一张。
- **worktree 没有 `apps/mobile/ios/`**（gitignored、本地生成），`dev-slot ios start` 会报「找不到产物」、`--build` 报 workspace 不存在。不想为一次截图 prebuild 时的捷径（2026-11-05 在 iOS 27.0 实测通过）：把主仓已编好的壳**只读**装进模拟器，metro 用本检出的：
  ```bash
  U=<iOS 27 的 udid>
  xcrun simctl install $U <主仓>/apps/mobile/ios/build/ios/Build/Products/Debug-iphonesimulator/SiglaMobile.app
  (cd apps/mobile && pnpm exec expo start --dev-client --port 8097 --clear)   # 后台；端口先 lsof 确认空闲
  xcrun simctl openurl $U "pro.sigla.mobile.testnet://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8097"   # 等约 90s bundle
  pnpm exec agent-device open pro.sigla.mobile.testnet --foreground --platform ios --udid $U --metro-port 8097
  xcrun simctl openurl $U "sigla-testnet://dev/ui/chip"
  pnpm exec agent-device screenshot --out <scratchpad>/chip.png
  ```
  主仓壳的 native 与本检出 JS 要兼容（没动 native 依赖时成立）；收尾 `agent-device close`，只杀自己起的 metro。
- Gallery 页的 a11y 树只有 Back / Toolbar / 齿轮几个节点，不暴露故事内容——取证用截图；右上浮动齿轮是 dev 包覆盖层，不是故事。
- `ui/gallery-kit/registry.ts` 的 `require.context` 只在 metro 下工作（vitest 走 `import.meta.glob`），首次起 metro 要 `--clear`。
- kit 板侧：canvas Play 视图开对应 `Mobile<Name>` 所在的 `mobile-kit-<组>` 板，同主题截图；两图并排贴票面，差异逐条记（尺寸 / 圆角 / 色 / 字号），属 kit 的回 `design-edit`，属代码的回原语票。

## 诊断（不改 App 状态）

```bash
pnpm exec agent-device screenshot --out <scratchpad>/now.png   # 再用 Read 看图
pnpm exec agent-device logs start                              # 默认 inactive，先 start
pnpm exec agent-device logs mark "before tap"                  # 打标记便于切片
pnpm exec agent-device logs path                               # 拿日志路径，grep 比整读省 token
```

## 验证入口（deeplink）

scheme 是 **`sigla`**（`apps/mobile/app.json`）。

```bash
xcrun simctl openurl <udid> "sigla-testnet://market/BTC"   # 归一 + 设为 active market + 进 Trade
xcrun simctl openurl <udid> "sigla-testnet://trade"        # 只进 Trade tab
```

- 带币种一律走 `sigla-testnet://market/<coin>`；`sigla-testnet://trade/<coin>` 会 Unmatched Route（active market 由 store 驱动）
- 归一化：`btc`→`BTC`、去 `-USD` / `-USDC` 后缀，非法值回落默认 perp
- Markets 是默认 tab；chart / history / transfer 等 overlay 挂 root stack

## 登录态与签名

黑盒驱动点不过 Privy 社交登录 / passkey，所以只能用模拟器上**已有的**登录态。先在 Account 页核对当前地址，并行写动作前确认没有别的会话在同账户上操作。

- 🔴 **改了 server / bot 还没发版，连本地后端真登录验**（SIGLA-2289 起群聊各票实测通过）。mobile 的 SIWE domain 编在原生层（staging），本地 server 默认按 localhost 验签会报「Couldn't sign in」/「Wallet signing didn't complete」；用开关让它按 testnet 验：
  1. server：`SIGLA_DEV_SIWE=testnet pnpm -F server dev`（:8787，自带迁移与按检出隔离的 dev registry）
  2. bot（要 bot 时）：`pnpm -F bot dev`（启动时自动补 KV `paused=false`、起 provider 替身，SIGLA-2509）
  3. metro 带 `EXPO_PUBLIC_SIGLA_API_BASE_URL=http://127.0.0.1:8787 EXPO_PUBLIC_SIGLA_BOT_BASE_URL=http://127.0.0.1:8788`（`SIGLA_BOT_PORT` 可改）
  4. 用有私钥的内嵌钱包真登录（DEV 外部钱包签不了）；Face ID 先 Simulator 菜单 Features → Face ID → Enrolled，再 `xcrun simctl spawn <udid> notifyutil -p com.apple.BiometricKit_Sim.pearl.match`

  访客态、mock、只截静态屏都不算实测；本地起不来就在报告里写明卡在哪一步，交编排者处理。纯客户端改动直接连 staging。
- 🔴 **模拟器没有设备密码 = 登录走不通**（SIG-268 / SIG-270 实测）：`Continue with current wallet` → 原生 `Sign in` → 系统弹「Enter iPhone Passcode for "Sigla Testnet"」时，说明这台模拟器没有可用的设备密码，Key Vault 的 `.userPresence` 读不出 master。Face ID 即使 Enrolled（`notifyutil -p com.apple.BiometricKit_Sim.pearl.match`）也不会兜底。iOS 26.5 模拟器 Settings → Passcode 面板可能是空白（新建模拟器同样），本机没有旧 runtime 可换。此时按「验证不了的 AC」处理：勾成 `- [x] …（部分：见偏差 N）`，在偏差里写明卡在设备密码，交编排者或有一台已登录模拟器的会话补测。
- 🔴 **装壳只覆盖安装**：`simctl install` 覆盖，不 `uninstall` / `erase`——卸载会清 Keychain（含钱包与 Privy 会话，SIGLA-1486 InstallGuard），共享模拟器上等于删掉别人的登录态。worktree 没有 `ios/` 产物时，覆盖安装主仓已编的壳 + 本检出 metro。
- 🔴 **bot 交易（开 bot 交易 / 审批卡下单）只能对 staging 验**：金库按网络钉死生产 attester，本地 bot 的委托 attestation 被拒（「This request couldn't be verified」）。bot 改动先推 develop、等 staging `/version` 的 sha 对上（见 `push` skill）再验。
- **签名 / bot 交易 QA 开跑前先体检账户**：`pnpm -C apps/web testnet:account <地址>`，看命名 agent 是否 3/3 满（满了 HL 拒新 agent，App 却报「Check your connection」）、余额够不够。满了或没钱 → 在 App 里新建钱包，自己跑 `pnpm -C apps/web testnet:fund <地址> [金额]` 转 testnet USDC。
- 验 BYOK 功能要 key：`pnpm -C apps/bot byok:paste <udid>` 放进剪贴板再粘贴，掩码后再截图。资金 / key 只经脚本用，不读、不改任何 `.env*`，见 [`test-resources.md`](../../../docs/agents/test-resources.md)。

**内嵌钱包签名可由 agent 全自动走完**（2026-10-10 实测，testnet，Privy 会话 `0x6098…`）：下单 → App 内确认 sheet 点 Confirm → 直接提交，没有 Privy 确认框、生物识别或其它人工弹层，HL 侧收到签名后的 action（Order History 有记录）。撤单路径尚未单独实测。

- 写动作前先读屏核对账户地址，同账户常有别的会话留下的仓位：平仓用 Reduce Only 只平本次的量
- 要造一张「挂着不成交」的限价单（验 Open Orders / 撤单），先看 TIF：表单上的 `IOC` 若已勾选，远离市价的限价单会立即被 HL 拒掉（Order History 显示 Rejected，Open Orders 为空）——不是下单失败，是 IOC 语义

## 产物

- 只回答当轮问题 → 不留，截图落 scratchpad，路径写进报告
- 要重复跑 → `open --save-script` 录制，`close` 时存成 `.ad` 脚本，之后 `pnpm exec agent-device replay <x>.ad`

**报告须含**：① 结论 ② AC 逐条核对 ③ 截图绝对路径 ④ 相关日志片段 ⑤ dev-slot 输出的 `udid` / `metroPort` 与本检出 `git rev-parse HEAD`。
