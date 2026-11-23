---
status: accepted
date: 2026-10-29
supersedes: []
amends:
  - 0178-mobile-local-wallet-native-wysiwys-confirmation-and-atomic-batch-signing
  - 0196-web-desktop-login-external-wallet-and-sigla-app-pairing
  - 0207-paired-phone-signer-and-phone-sign-requests
superseded_by: []
amended_by: []
codified_in: []
---

# 0208. 扫码登录极简化：删数字匹配，手机一次点击在金库原生确认窗完成

Date: 2026-10-29

## Status

Accepted（大佬授权按最佳实践决策：「不考虑历史实现负担，安全和极简用户体验优先」，参照微信扫码登录）。尚未实现。

部分取代 [ADR-0207](./0207-paired-phone-signer-and-phone-sign-requests.md)：

- §3「手机扫码后 Web 才显示两位数字……选错整个配对作废」——删除。状态机去掉「已选数字」。
- §3「手机有多个账户时，确认面带账户选择器」——删除。登录账户 = 扫码时手机的活跃账户。
- §5「满额时确认面让用户选一台旧设备顶掉」——改为自动顶掉最久未活跃的电脑，确认窗写明顶掉哪台。

部分取代 [ADR-0196](./0196-web-desktop-login-external-wallet-and-sigla-app-pairing.md) §3 中「并做两位数字匹配，选错即作废」一句；该节其余防 QRLJacking 措施（二维码只含 `pairingId`、确认面显示设备与 IP 归属地、范围文案、`siweLogin` 只放行规范原文）不变。

修订 [ADR-0178](./0178-mobile-local-wallet-native-wysiwys-confirmation-and-atomic-batch-signing.md) 的展示规则：配对登录批有专用渲染，原生确认窗可展示标明来源的非签名上下文（见 §3）。

ADR-0207 其余部分（配对手机签名器、手机待签请求、设备 agent、设备会话与撤销、一批签完的组合）不变。

## Context

ADR-0207 落地后（SIGLA-1701…1706），手机上一次扫码登录要走：Account › Preferences › Profile › Devices 四层才找到入口 → 扫码 → Sigla 确认页（设备卡、选账户、选数字、满额时选一台顶掉、权限卡）→ 点「Confirm with Face ID」→ 金库原生确认窗再点一次确认 → Face ID。Web 侧在扫码后显示数字、转圈、再出成功页。微信、Telegram、Discord 的扫码登录都是「扫一扫 → 一屏确认 → 完成」。

逐项看多出来的步骤防住了什么：

- **数字匹配**防不住它要防的 QRLJacking。真实攻击是攻击者把自己电脑上的活码转贴到钓鱼页让受害人扫；钓鱼页能同样转贴两位数字，受害人照着点就过。它唯一稳定拦下的是「别人扫了你屏幕上的码」，后果是别人的账户登进你的电脑，不碰你的资金。
- **账户选择器**每次都让人多做一次选择，而多账户用户是少数；页头账户切换器就在扫码入口旁边。选择器还逼确认面做成整屏（切账户会收起全部 sheet）。
- **满额选择**：mainnet named agent 下限 3、随累计交易量上调（官方文档「1 unnamed + up to 3 named」，https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#approve-an-api-wallet；mainnet spike SIGLA-1700，[`hl-named-agent-mainnet-cap/FINDINGS.md`](../spikes/hl-named-agent-mainnet-cap/FINDINGS.md)）。新用户只能登 1 台电脑，登第二台几乎必然满额，人人都要过一道选择题，而唯一的选项就是那台旧电脑。testnet 放到 5 把仍放行是量级差异（[`hl-named-agent-fourth-approve/FINDINGS.md`](../spikes/hl-named-agent-fourth-approve/FINDINGS.md)），不改这一口径。
- **两层确认**：JS 确认页与原生确认窗各点一次，后者才是安全边界（所见即所签）。

## Decision

### 1. 流程

- Web：二维码 → 扫码后显示「扫码成功，请在手机上确认」+「取消」→ 手机确认后弹窗自动关闭，继续被登录拦下的动作，toast「已登录」（未入金时 toast 带「入金」）。不再有成功页、数字、转圈态。
- 手机：Portfolio 页头扫码图标（账户切换器与通知之间）→ 扫码 → 直接弹金库原生确认窗 → 点「登录」→ Face ID → 退回扫码前所在页，toast「已在 <电脑> 登录」。不再有 Sigla JS 确认页与成功页。系统相机扫码经 universal link 拉起 App，落到同一流程；Devices 页与待签收件箱里的扫码入口保留为次级入口。

### 2. 删数字匹配，以位置与网络提示替代

- 状态机收成 `created → scanned → signed → redeemed`，或 `expired` / `voided(cancelled)`。删除 `chosen` 状态、`choose` 事件与端点、`WRONG_NUMBER`、`drawPairingNumbers`、`pairingWebView` 的数字揭示。
- 防 QRLJacking 的提示集中在原生确认窗：电脑型号、IP 归属地城市、与本机同网 / 异网。异网时警示色，并写「确认这台电脑就在你面前」。
- Web 在手机确认前**不显示**任何账户信息（头像、地址、手机型号）：钓鱼场景里持码人就是攻击者，扫码瞬间泄露地址等于把受害人身份提前交给对方。

### 3. 配对登录批的原生确认窗

- Rust 策略表识别配对登录批（`siweLogin` [+ `approveAgent` 设备 agent 名 + 30 天] [+ `approveBuilderFee`]），产出 `PreviewNote::PairingLogin`；iOS 与 Android 原生面据此渲染一屏：标题「在电脑上登录 Sigla？」、电脑、位置与网络、账户（名称 + 短地址）、顶替时「将退出 <旧电脑>」、范围「可交易 · 不能提现或转账 · 30 天」（未入金：「入金后在电脑上开启交易」），按钮「登录」/「取消」。
- 签名全字段（agent 地址、builder 费率、有效期）收在默认折叠的「签名详情」里，可展开全量查看。折叠的前提是这批的每个可变字段都已被 Rust 策略锁死（名称格式、30 天 ± 容差、规范 SIWE 原文），首屏摘要由 Rust 从签名内容推出，不由 JS 提供。
- 电脑型号、位置、网络、顶替对象名称是 server 提供的**非签名上下文**，由 JS 传入原生面，标注「电脑上报」，Rust 不为其背书。原生面不得把它们与签名内容混排在同一字段里。
- 一次点击：「登录」即发起 user presence，不再有前置 JS 确认。

### 4. 账户与满额

- 登录账户 = 扫码时手机的活跃账户，确认窗不提供切换。扫错账户 = 取消 → 页头切账户 → 重扫（Web 已自动出新码）。
- 例外才出 JS 页：手机未登录 Sigla、活跃账户是观察账户、链上没有可顶替的名额。
- 满额时 server 在 `scan` 响应里给出默认顶替对象 = 最久未活跃（`last_seen_at` 最早）的电脑会话；流程内不改选，事后在 Devices 管理。

### 5. 异常态

- Web 保留：后台标签页回来时的 `expired`、连不上 server 的 `error`。手机取消后 Web 自动出新码，码上方一行「已在手机上取消」；删除 `voided` 页与 `limit` 页。
- 扫码页保留：过期、已使用、不是 Sigla 码、相机被拒、授权前请求相机。删除常驻防钓鱼警告卡（提示移到确认窗）。加手电筒；**不做相册导入**——转发来的二维码截图正是钓鱼的主要载体，屏对屏扫码用不到相册。

## Consequences

- 手机 happy path 从「四层入口 + 两屏两次点击」变为「一个图标 + 一次点击」，Web 扫码后零操作。
- 数字匹配删除后，「别人扫了你屏幕上的码」不再被拦；后果是对方账户登进你的电脑，资金不受影响，登录后 Web 账户入口显示的地址也能让你发现。接受这个代价。
- 确认窗首次承载非签名上下文，ADR-0178 的「原生面只展示 Rust 渲染内容」放宽为「签名内容由 Rust 渲染，上下文标注来源」；需要更新金库审计包 known limitations 与策略向量。
- 金库 Rust、iOS、Android 三端都要改，与 users domain / server、两壳 UI 同批上线；扫码登录协议变化不向后兼容（旧 App 扫新码会在 `choose` 一步失败），上线需 App 与 Web 同版本。
- 流程内不能挑账户与顶替对象，少数多账户 / 多电脑用户要多走一步「先切账户」或「事后去 Devices」。

## Rejected Alternatives

- **保留数字匹配，或只在异网时出现**：防不住转贴数字的钓鱼页，条件分支还让流程不可预期。
- **Web 扫码后显示账户头像 / 地址（微信做法）**：微信账户不是链上资金地址；这里会把受害人地址交给钓鱼页持码人。
- **保留一屏微信式 JS 确认页 + 精简原生窗**：两次点击；JS 页能展示的原生窗都能展示，多一层只是重复确认。
- **JS 确认页作为唯一确认、配对批跳过原生窗**：违反 ADR-0178 所见即所签，被攻破的 JS 可诱导签下任意 agent。
- **相册导入二维码**：放大截图转发式钓鱼。
