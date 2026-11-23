# 功能面目录

每面一节，包含：**前缀**（逐字复制）· 入口（我方 / 官方，我方路径省略 `/en-US`）· 面型（对应 `matrix-axes.md`）· 历轮票（去重基线和 Done 复验来源）· **上轮挂账**（本轮必测，每项单独一格）· 线索（只告诉你去哪找，结论本轮必须重测）。

- 状态和票号是回写时的 cache，去重以 Multica 实查为准（历史票再查 Linear 冻结存档，只读）。
- 预检 1 枚举出新面时，在所属批次末尾补一节；入口标「待核」的，在预检 1 时补准。
- **不审**：`/prediction/*`（Polymarket context，判官是 Polymarket，不是 HL）。其余不审项见批次 D 末尾「不审（预检 1 裁决）」。

## 已知全局差异（多面复现的同一根因；命中只记「同 SIG-xxx」（历史根因在 Linear 存档的写「同 SIGLA-xxx」），不单列格、不 comment，新组件 / 新路径上的新表现除外）

（当前为空）

已 Done 的全局票再现按 🔁 处理，不在本清单（2026-10-09 23:50 核：1086 / 1091 / 1092 / 1093 / 1094 / 1096 / 1098 已 Done；2026-10-10 核：1102 已 Done 且已 archive——archive 后不能 comment，再现开新票，照常实测，再现即 🔁 comment 或新票）。本清单在票 Done / Canceled 时删行，新根因被 ≥3 面 comment 时加行。

全站编排按批次顺序跑：**G → A → B → C → D**。标了「🙋 人工专项」的面**不进全站编排**（全站和批跑 prompt 都跳过），要等大佬在场时单独 `/parity-audit <前缀>`。

---

## 批次 G · 全局

### `[登录]` 钱包连接 / 登录态 / Enable Trading · 🙋 人工专项
- 为什么单列：要真的断开、重连、掉签、切账户，会毁掉 ego-browser profile 里所有面共用的登录态，而且每一格都要大佬签名。排在全站跑完之后，大佬在场时单独跑，收尾时恢复登录并重新 Enable Trading
- 入口：全局顶栏钱包地址下拉（我方 Copy address / View on explorer / Deposit / Withdraw / `Enable Trading`（agent 未就绪时出现，预检 1 2026-10-09 实测在场）/ Settings / Log out；官方只有复制地址 + Disconnect）+ 我方 `/settings` 的 Network（Mainnet / Testnet）与 Wallet（Status / Master Wallet / Agent Wallet / Disconnect and clear）两区 · 官方顶栏 WalletConnect 二维码图标（点开弹 `Approve QR code with wallet...` 移动端配对弹窗，预检 1 2026-10-09 只开未扫）、地址下拉（地址复制 + Disconnect）、More ▸ Mainnet 外链
- 面型：状态轴（未连接 / 已连接未 Enable Trading / 已 Enable Trading / 掉签 / 切账户 / 切网络）
- 历轮票：hub-login 系列（SIGLA-85~111 · 348 · 41）、712（网络 env 闸）
- 状态：未审
- 上轮挂账：全面（首审）
- 线索：`/settings` 的 Builder Fee Authorization 区归 `[Builder Codes]`，不在本面

### `[设置/交易]` 交易类偏好
- 入口：我方顶栏齿轮 `Trade settings` 弹窗 `Settings` 页签（Order entry mode / Confirmations（Order confirmation / Market close / Reverse position / Hold to close all positions）/ Slippage / Network ▸ Transaction Delay Protection / Trading ▸ Spot Dusting）；我方齿轮**只在 `/trade` 页顶栏出现**（预检 1 2026-10-09：/portfolio /vaults /earn /staking /leaderboard /outcomes 顶栏只有 theme / language / 地址），官方齿轮在全站顶栏 · 官方顶栏齿轮单面板的 `Trading` 组（Persist Trading Connection / Open Order Confirmation / Close Position Confirmation / Hold to Close All Positions / Transaction Delay Protection / Spot Dusting）+ `Order Book` 组（Set Order Book Size on Click / Animate Order Book）
- 面型：配置轴（每个设置项 × 生效位置 × 持久化 key）
- 历轮票：SIGLA-372（订单类型持久化）、500（确认偏好）、486/67（滑点）、200、367、404、261；本轮 SIGLA-1022~1034
- 状态：2026-10-06-settings-trade 已审（SIGLA-1022~1034；覆盖 26/27）
- 上轮挂账：
  - G04 官方未登录态下齿轮能否打开、能否改（官方不得断开登录态，无痕上下文造不出）——并入 `[登录]` 人工专项
  - T01 官方 Persist Trading Connection 关闭后跨会话的实际行为（reload 是否要求重新 Enable Trading、agent key 改存哪里）——会掉签，并入 `[登录]` 人工专项（SIGLA-1026）
  - T04 官方 Hold to Close All 开启后 Close All 弹窗的长按形态（本轮只做了 DOM 取证，没点 Close All）——用本轮自开的小仓点到弹窗为止（SIGLA-1027）
  - D404 Chase 风险横幅「永久隐藏 → Restore」回路——已于 2026-10-09-chase T05 测过：✕ 写 `hiddenWarnings`，Restore 后运行中横幅立即回来 ✓（官方横幅不可隐藏）
  - T06 Spot Dusting 当前值的 `/info` 读源未定位（SIGLA-1023）
  - 预检 1（2026-10-09）新记入口、上轮未成格：我方齿轮只在 `/trade` 页可达、官方全站可达（非交易页改设置的入口 × 生效）
- 线索：Set Order Book Size on Click 的生效位置在 `[盘口回填]`（LS key `order_book_set_sz_on_click`）；按官方分组定格，不按我方分组。官方设置全部平铺在 LS `hyperliquid.<name>`（skip_order_confirmations / skip_close_order_confirmations / hold_to_close_all / disable_expires_after / order_book_set_sz_on_click / order_book_flash / max_slippage（小数）/ persist_trading_connection），Spot Dusting 是服务端状态；官方 Show All Warnings 在 Notifications & Sounds 组，所以我方 Warnings / Hidden warnings 归 `[设置/显示]`。SIGLA-1028（<768px 无入口）已 Done，预检 1 2026-10-09 实测 740px 头部有 `Trade settings` 且弹窗正常

### `[设置/显示]` 显示 / 通知 / 布局 / 外观
- 入口：我方 `Trade settings` 弹窗 `Settings` 页签的 Interface（Hide Balances / Display Verbose Errors / Animate Order Book / Show Buys and Sells on Chart / Number formatting + Reset）/ Notifications（Show Background Fill Notifications / Fill sound）/ Warnings（Hidden warnings + Restore）组 + `Layout` 页签（Order form position / Direction / Palette / Panels ▸ `Reset layout`（恢复面板尺寸与下单区位置））+ `Quick Order settings` + 顶栏 `Toggle theme`、`Language` · 官方齿轮面板的 `Display`（Show Buys and Sells on Chart / Show PNL）、`Layout`（Edit / Reset）、`Notifications & Sounds`（Show Background Fill Notifications / Play Sound for Fills / Show All Warnings / Display Verbose Errors）+ 顶栏地球图标（5 语言 + Reset）
- 面型：配置轴（每个设置项 × 生效位置 × 持久化 key）
- 历轮票：SIGLA-335/336/337/338/404（通知 / 警告 / verbose）、797~802（配色）、222（快捷下单浮窗）、792（隐私开关收敛）；本轮 SIGLA-1035~1042
- 状态：2026-10-06-settings-display 已审（SIGLA-1035~1042；覆盖 30/31）
- 上轮挂账：
  - R336 Display Verbose Errors 的真实生效路径（签名失败 / 充值失败 / agent key 生成失败）——要在钱包里主动拒签，并入 `[登录]` 人工专项。订单类拒单两站开 / 关文案一致，已测
  - R337 ChaseRiskBanner「永久隐藏 → Restore」回路——已于 2026-10-09-chase T05 测过 ✓
  - D-9 我方确认弹窗 `Place Order` 偶发点击无响应（3 次现象都在注入 CDP `Network.enable` / hook 之后，换真实点击复测 3 次未复现）——下次有人手动复现再开票
  - 官方 Show All Warnings 管的顶部可关闭横幅（per-coin hyperp / `outcome:<id>` / usdhSunset）我方有没有同类横幅，归各自所在面核对
  - 预检 1（2026-10-09）新记入口、上轮未成格：Layout ▸ Panels `Reset layout`（我方独有，核生效与持久化）
- 线索：Toggle theme 是一键切换，不是菜单（点一下即翻主题并落 LS `sigla-theme` / `tradingview.current_theme.name`）；我方 17 语言 vs 官方 5 语言是刻意扩展（ADR-0094），只核语言切换的生效与持久化，不报「多语言」偏离。官方显示类设置平铺在 LS（`hyperliquid.show_buys_sells_on_chart` / `hide_pnl` / `disable_notifications` / `disable_sound_notifications` / `display_verbose_errors` / `hidden-warnings` / `layouts.7` / `order_book_layout` / `locale-setting` / `locale`），**缺省值不落盘**，操作后才写。官方后台成交通知只走 WS `notification` 通道，实测只有 TWAP 切片会推，市价成交不推；官方提示音由成交驱动，与通知通道无关。官方 Display Verbose Errors 只作用于签名 / 充值 / agent key 失败。ego-browser 用 `setDeviceMetricsOverride` 把 dpr 压到 1 时，我方 TV 坐标轴会缩成一半（SIGLA-1042），截图对比字号前先记 dpr

### `[Toast]` 通知 / toast 体系
- 入口：全局 · 官方同
- 面型：状态轴（每类写动作的 成功 / 失败 / 进行中）
- 历轮票：SIGLA-320~328、533、386、335、341；本轮 SIGLA-1070~1074（+ comment 1040）
- 状态：2026-10-06-toast 已审（SIGLA-1070~1074；覆盖 49/50）
- 上轮挂账：
  - N03 tab 真 hidden（`visibilityState=hidden`）期间成交，切回后有无补弹——ego 的 front() 不会让背景 tab 变 hidden，需换 `Emulation.setFocusEmulationEnabled` / Page lifecycle freeze 或真人切窗
  - D335 Chase 腿成交不与 `notification` 重复弹——已于 2026-10-09-chase W06 测过：两站每次成交各 1 条，无重复 ✓
  - W17 官方 stale 行撤单失败文案（官方表未同步取不到 stale 行；官方快速连撤失败文案为 `Something went wrong canceling order`，我方 stale 行为 HL 原文 `Order was never placed, already canceled, or filled.`，路径不同不可比）
  - 我方 Post-only 预拦的百分比阈值（SIGLA-213 R2：约 1.8% 以上才拦）本轮未复测
- 线索：官方 toast 是 react-hot-toast（`div[role=status][aria-live=polite]`，`.toaster`），图标读 `alert-type` svg 的 stroke；我方 sonner 图标读 `[data-icon] svg`（别读到 `Close toast` 键的 svg）。官方被动成交 toast = WS `notification` 原文，两站同帧到达；测前别动官方后台通知开关，动过要 reload 再测，否则订阅态不可信（本轮因此误判过一次「官方不弹」）。官方 1000px 起走移动布局，toast 在左上。官方无主题切换。并行 session 用同名 `sigla-agent` 重新 approve 会让我方本地 agent 失效（IndexedDB `sigla/agent-keys` 归零），共享账户上跑写动作前先确认没有并行 Sigla 实例

### `[Deposit/Withdraw]` 充值 / 提现 / Faucet · 🙋 人工专项
- 为什么单列：每条写路径（充值 EVM tx、提现 EIP-712、切链、拒签）都要大佬亲手签（官方在 MetaMask；Sigla Web 自 SIGLA-1706 起只剩扫码配对，在 Sigla App 上签），且共享账户上官方 agent 会被并行 session 顶掉（2026-10-07 实测：官方提交钮中途掉成 `Enable Trading`，`Establish Connection` 挡住充值弹窗）。机审只适合只读格，写路径等大佬在场单独跑
- 入口：`/trade` 右栏、钱包地址下拉的 Deposit / Withdraw、Portfolio 按钮行；Faucet 是顶栏外链到官方 `/drip`（SIGLA-295 的修法） · 官方 `/trade` 右栏、Portfolio 按钮行、≤1000px 底栏 `Account` 页签、顶栏青色 Deposit 按钮（随连接态显隐：2026-10-09 官方 agent 未就绪时 1920 顶栏不出现，2026-10-10 签完 Enable Trading 后出现在地址左侧）；Faucet 是站内 `/drip`（Claim）
- 面型：状态轴 × 路由档（CCTP / Legacy Bridge / Unit / HyperEVM）
- 历轮票：SIGLA-292~303、504、876/877、879/880、951、953、961；2026-10-10 SIGLA-1393（汇总票）
- 状态：2026-10-10-deposit-withdraw-ext 已审 external wallet（MetaMask）档（SIGLA-1393；覆盖写路径 CCTP 充 / 提、HyperEVM 充 / 提、拒签、错误注入、切链；Legacy / Unit 写路径有据未实测）；2026-10-10-deposit-withdraw-emb 已审 embedded（邮箱登录 / Privy）档（SIGLA-1393 comment + 第 6 项；覆盖 CCTP 提现 ×3 含目的地≠master / 自身、自动桥充值、HyperEVM 提现、目的地校验 9+1 样本、预填；已实测 15 / 应测 19，余 4 格有据未实测）。⚠️ 两档都已随 SIGLA-1706 从 Sigla Web 删除（Web 只剩扫码配对 master，custody `phone`），下轮按配对手机档重审，旧档记录仅作历史
- 上轮挂账（本轮未实测项，下轮必测）：
  - 官方 CCTP 充值进度态 / toast / 关弹窗再开：官方在本 MetaMask 上 4/4 次 `eth_sendTransaction` 报 `max fee per gas less than block base fee`（改 Aggressive 也无效，疑官方硬编码 fee cap），官方侧无成功样本；我方 CCTP 充值三笔全成功
  - Legacy Bridge 充值两站：钱包 USDC2 仅 3.0 < 最小额 5，testnet 无 USDC2 来源（无 faucet、提现只走 CCTP 付 Circle USDC）
  - Unit 充值 / 提现两站（R876 确认页）：Sepolia ETH 0.009，不够最小额 0.007 ×2 + 提现；需补 Sepolia ETH ≥0.03
  - 官方「提交中关弹窗再开」（S12）：依赖官方 CCTP 充值成功
  - embedded 档 HL `status:"err"` 回包注入（1393#3 的 err 分支）：人工点击会接管 ego space、CDP Fetch 拦截随之暂停，请求挂起成断连；429 分支已实测同通用文案。下轮由 runner 自点（注入不到 HL）或用不受接管影响的拦截法
  - embedded 档 HyperEVM 充值：两站邮箱档均不提供（我方网络下拉无 HyperEVM，官方 testnet 邮箱充值整档禁用）；Unit 充提：内嵌账户无 ETH 余额，到不了 R876 确认页
  - embedded 档拒签（R302）：两站均静默签名，无可拒签的页内弹窗——若日后引入签名确认 UI 再测
  - 官方邮箱档 CCTP 充值 / HyperEVM 提现：官方 testnet 禁用（`Deposits for email users are disabled on testnet`；提现链仅 Arbitrum），无对照
  - 已裁决不报：Unit 提现地址我方多出格式校验（funds CONTEXT.md「防丢币靠…提现目的地址格式校验」）；HyperEVM 充值落 Spot（ADR-0158 #6，官方 `deposit(amount, 0)` 落 Perps，非 unified 账户才可见，已记 SIGLA-1393 观察）
  - 收窄不审（UI / 交互，只记观察）：标题 / 文案 / 视口 / Esc / 会话内记住资产 / 官方顶栏常驻 Deposit（详见 2026-10-07 runner.md）
- 线索：官方 Portfolio Deposit 弹窗在钱包当前链与目标链不一致时，提交钮为 `Switch to Arbitrum Sepolia to Deposit`（2026-10-10 预检 1 补测，未点）。首发只开 USDC + ETH（SIGLA-961）；提现目的地按托管方式分叉（ADR-0160）。审「缺币种」之前先确认是不是刻意没开放。官方 agent 被顶的判据：`/info extraAgents` 里没有官方 unnamed agent，且提交钮为 `Enable Trading`；并行 Sigla 实例重新 approve `sigla-agent` 会伴随 agent address 变化。官方 `Withdraw to Arbitrum`（CCTP）实测 wire：`userNonFundingLedgerUpdates` 记一条 `send` USDC → `0x2000000000000000000000000000000000000000`（spot→spot，nativeTokenFee 0.00002 HYPE），约 2 分钟内 Arbitrum Sepolia 原生 USDC 到账 = 提现额 − 0.2（2026-10-07 实签 2 USDC 到账 1.8）。2026-10-10 补：MetaMask 链按站点 origin 分别记忆（官方站曾停在 0x3e6），两站切链（`wallet_switchEthereumChain`）均静默无弹窗；HL user-signed action 的 domain chainId 随站点当前链（官方 998 / 421614 都被接受）。CCTP 充值 = `ReceiveWithAuthorization` 签名 + `eth_sendTransaction` 到 CctpExtension 0x8E4e…eB8D；HyperEVM 充值 = approve 精确额 + `CoreDepositWallet.deposit`；HyperEVM 提现 = `sendAsset` 到 0x2000…0000。我方 `/exchange` 抓包与拦截用 CDP；ego kill CLI 客户端不会停浏览器内脚本（残留 Fetch 拦截器曾误拦一笔真提现），拦截类脚本须绑在用后即关的 tab 上

### `[导航]` 全局导航 / 菜单 / footer / 路由兜底
- 入口：两站顶栏一级导航（官方 Trade / Outcomes / Portfolio / Earn / Vaults / Staking / Referrals / Leaderboard / Faucet `/drip` / More ▾；我方同列去掉 Referrals 与 More，Faucet 为 `_blank` 外链）、官方 `More ▾` 下拉（11 项：Mainnet↗ / Explorer / Sub-Accounts / API / Builder Codes / Multi-Sig / Points / Funding Comparison / Announcements / Stats↗ / Docs↗）、钱包地址下拉、footer（官方 Online↗ / Docs↗ / Support↗ / Terms `/terms` / Privacy Policy `/privacyPolicy`；我方 Status↗ / Docs↗）、顶栏右侧图标簇、未知路由 · ≤1000px：两站汉堡抽屉（官方 21 项 = 9 一级 + More 11 + Support，预检 1 2026-10-09 实测；我方 8 项一级 + Status / Docs + 主题 / 语言图标）；官方 1000 / 740px 另有固定底部 tab 栏 `Markets / Trade / Account`（Account = Unified Account Summary + Deposit / Withdraw），我方无底栏、用悬浮 Buy / Sell CTA。我方 `/portfolio/perpetuals`、`/portfolio/spot` 是落 `?tab=positions` / `?tab=balances` 的深链别名，官方无此路由（回退 `/trade`）。我方 `/en-US` 重定向到站点根 `/` 营销首页（`LAUNCH TERMINAL →` 进 `/en-US/trade/ETH`），首页本体不审，见批次 D「不审」
- 面型：目录面（覆盖 × 落点）：每个入口点了去哪（站内路由 / 外链 / 弹窗），外链目标是否可达
- 历轮票：SIGLA-295（Faucet 入口）、309/304（整面缺失类）、324（Announcements，Canceled）、88（WalletConnect 归属声明，Canceled）
- 状态：2026-10-07-nav 已审（SIGLA-1085~1089；comment SIGLA-1020；覆盖 37/37，N10 官方半格有据未实测）
- 上轮挂账：
  - N10 官方未登录态导航（官方不得断登录态，ego 造不出干净上下文）——并入 `[登录]` 人工专项
  - 预检 1（2026-10-09）新记入口、上轮未成格：官方 ≤1000 / 740px 底部 `Markets / Trade / Account` tab 栏（每个 tab 的落点内容 × 我方同宽度对应入口）；footer 逐项落点（Support / Terms / Privacy Policy 我方无）；我方 `/portfolio/perpetuals|spot` 深链别名落点
  - SIGLA-1087 错误边界命中 1/约 40，console 原文未抓：复现时先 `Runtime.enable` 再跑「连续 ~9 次 goto 后直开 `/xx-XX/trade/ETH`」
  - 未开票的偏离（本轮裁决不报，复审时若产品口径变了再议）：官方 More 菜单 / Referrals 一级项——各目标面（`[Referrals]` `[Sub-Accounts]` `[Multi-Sig]` `[Points]` `[资金费率对比]` `[API Wallets]` `[Builder Codes]`）整面缺失由各面开票，本面不重复；WalletConnect 二维码图标归 `[登录]`；钱包下拉多 Settings / View on explorer / Deposit / Withdraw / 状态行为我方刻意设计；我方下拉 Esc 可关（官方 More 与地址下拉 Esc 不关，不照抄）；document.title 品牌格式 `<Page> | Sigla`；Faucet `_blank` 外链（SIGLA-295 修法）
- 线索：`Type a command or search` input 是浏览器扩展 Omni 注入（`.omni-extension` 挂 body 下，两站都有），不是 Sigla 死入口；两站 `Cmd/Ctrl+K` 都打开市场搜索。官方未知路径 / `/trade/NOTACOIN` / 深层路径都回 `/trade` 并加载**上次访问市场**（受 LS 影响，复测前记下官方上次币）。官方 ≤1000px 抽屉把 More 全部项 + Support 平铺在末尾。官方 footer `Online` 在 CDP offline 约 20s 后变 `Offline`。Terms / Privacy 是第三方客户端自身的法务页，「缺失」票归 ready-for-human，不照抄官方文本
---

## 批次 A · 下单区（入口 `/trade/ETH`，spot 用 `/trade/PURR/USDC` 或两站选择器都有的交易对；官方同路径）

### `[市价单]` 市价单 + 滑点
- 面型：状态轴
- 历轮票：SIGLA-61~77、67、364~367
- 状态：2026-10-07-market-order 已审（SIGLA-1091~1096、1098、1099；comment 1029 / 1070 / 1081；覆盖 40/40，其中 2 格有据未实测）
- 上轮挂账：未 Enable Trading 态（两站都不能造，会作废 agent）；官方未登录态（不得断官方钱包）；outcome 市价 wire tif（SIGLA-1081 剩余半边）
- 线索：滑点设置的 LS key 是 `sigla-trade-settings.maxSlippageBps`，官方 `hyperliquid.max_slippage`（Confirm 后才写）；官方独立 Stop/Take Market 2026-10-07 实测为固定 10%（SIGLA-1098），随单挂载 TP/SL 与平仓 8% 归 TP/SL 面复验；我方 Est 滑点在 size 超约 l2Book 20 档累计后变 `--`（SIGLA-1099）

### `[限价单/TIF]` 限价单 + TIF（GTC / IOC / ALO）
- 面型：状态轴
- 历轮票：SIGLA-213~221、368~370、1100~1106
- 状态：2026-10-07-limit-tif 已审（SIGLA-1100~1106；comment 1073 / 1093 / 1092 / 1091 / 1096 / 1094 / 955 / 1070 / 1071；覆盖 64/64，其中 2 格有据未实测）
- 上轮挂账：未 Enable Trading 态（两站都不能造，会作废 agent）；官方未登录态（不得断官方钱包）；我方 Sell IOC 成交 toast（本轮只测了官方侧翻空）；SIGLA-1103 / 1104 待人裁（切单位清空 vs 换算、TIF 顺序稿 vs 官方）
- 线索：官方 ALO 穿价 2026-10-07 实测**恢复**客户端预拦（点击 error toast，不弹确认；价格 = best ask 也拦），R2「已不预拦」作废；官方 TIF LS `hyperliquid.limit_order_tif`、我方 `sigla-trade-settings.tif`，两站 TIF 跨币共享；官方切方向后 footer / % 反填滞后约 3s，立即读会读到旧方向值；我方 `/exchange` 请求 fetch / WS hook 抓不到，用 CDP `Network.requestWillBeSent`

### `[下单面]` 下单面显示字段
- 入口：另加 `/trade/BTC`（有仓）
- 面型：状态轴 × 单位切换（币 / USDC / %）
- 历轮票：SIGLA-76、146~151、371~374、1107~1111
- 状态：2026-10-07-order-panel 已审（SIGLA-1107~1111；覆盖 45/45，其中 3 格有据未实测）
- 上轮挂账：官方未登录态（驱动约束禁止断开官方钱包）；未 Enable Trading（两站都不能造，会作废 agent）；≤1000px 下我方 Order Value / Margin Required / Fees 的逐值（在 900 高视口之下，只确认了表单存在）；SIGLA-1109 的逐键键入大数路径（是否也插入千分位）；SIGLA-1111 官方 `Learn More` 的落点 URL
- 线索：官方有仓（isolated）且 Size 为空时，Liquidation Price 显示按方向变化的估算值（ETH 例 Buy 2,503.3~2,503.8 / Sell 2,505.1），与官方自己 Positions 表的 2,528.1 不同；我方恒显示当前仓 liq（= /info `liquidationPx`，SIGLA-374 §4 的 AC），存疑待裁决、未开票。spot builder fee 只收卖侧（https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes），所以我方 spot Sell 侧 Fees 比 Buy 侧高是对的，官方 Fees 行不含 builder 费。官方 ≤1000px 表单不显示 Current Position / Fees / Unified，额度行缩写为 `Avail. to Trade`。官方设置里没有主题项，亮色主题格无法对拍

### `[盘口回填]` 盘口点击回填
- 面型：参数轴（点价格列 / 点量列 / 点累计列 × 分组档 × 单位）
- 历轮票：SIGLA-75 → ADR-0103、125/127/128/129、375~377、1024（开关已被 ADR-0103 决策 2 否决）；本轮 SIGLA-1112~1114（+ comment 1103 / 1109 / 1087 / 1091）
- 状态：2026-10-07-book-fill 已审（SIGLA-1112~1114；覆盖 49/50）
- 上轮挂账：
  - B07 回填量的舍入方向（截断 / 四舍五入）：mark 持续漂移，`maxTradeSzs` 每次读数差 ≥0.0003，5 轮同刻前后读仍判不了；下次在低波动币或冻结行情时段测
  - 官方未登录态的回填行为（官方侧不得清登录态，不可构造）
- 线索：官方 ≤1000px 的 `Order Book` 页签点击**不回填**，只有 1000px 下 `Trade` 页签内小盘口（Price | Size）可填，740px 无回填路径。官方普通 perps 单回填恒等于当刻 `activeAssetData.maxTradeSzs[side]`；Reduce Only 与 spot **不夹**，靠按钮 `Reduce Only Too Large` / `Insufficient Balance` 拦（我方按 ADR-0103 夹，见 SIGLA-1112）。官方 % 分母 ≈ Available×杠杆/价，与 `maxTradeSzs`（含 tier 封顶）不同，我方按 ADR-0103 决策 3 单一口径，不报。官方 `Set Order Book Size on Click` 在齿轮 `Order Book` 组（LS `hyperliquid.order_book_set_sz_on_click`，off="false"），ADR-0103 决策 2 已否决，不报。单位偏好两站都是单一持久化 key（官方 `hyperliquid.raw_is_ntl_for_sz_inputs`、我方 `sigla-trade-settings.orderSizeUnit`）

### `[Stop 单]` Stop Limit / Stop Market
- 面型：状态轴
- 历轮票：SIGLA-192~196、384~388、1117~1119
- 状态：2026-10-07-stop-orders 已审（SIGLA-1117~1119；comment 1098 / 1091 / 1093 / 1094 / 1103 / 1102 / 1096 / 1106 / 1034；覆盖 37/37，其中 3 格有据未实测）
- 上轮挂账：
  - 部分成交回显：SOL 盘口顶档 0.2~2 SOL，Stop Limit 贴 ask 触发后要么整笔吃掉、要么转成 resting 单后整笔 maker 成交，凑不出部分成交；下次换薄盘 perps 币，或把 limit 设在只够吃 best 档一部分的位置
  - 我方 resting 单成交 toast 原文没采到（官方是 `Resting order filled: Bought 0.36 SOL at $116.29`，taker 成交是 `0.11 SOL bought at average price $116.48.`）
  - trigger 落在 mark 与 mid 之间的边界行为（逐键输入期间 mark 已漂移，凑不出来）
  - 我方撤单 / 改单 429 → `Rate limited`（SIGLA-388 后半，不能主动造）
  - 官方未登录态（不得断开官方钱包）；未 Enable Trading（两站都会作废 agent）
- 线索：官方 Stop / Take Market 保护价 2026-10-07 实测为固定 ±10%，买卖对称，不随 `hyperliquid.max_slippage` 变（SIGLA-1098；我方 8%）。官方对触发单的 Reduce Only **完全不预拦**，超仓或无仓都照挂，与 Market / Limit 面的 `Reduce Only Too Large` 不同（见 SIGLA-1091 comment）。HL 对触发单不查 $10 最小名义额，也不查保证金（99999 SOL 也能挂上）。spot 两站 `Pro` 菜单都没有 Stop 类。官方 ≤1000px 类型 sheet 没有 Chase。我方 Trigger 框的 mark 基准说明在 label 的虚线 tooltip 里（5d432db50）；先 hover (i) 再 hover label，会读到残留的旧浮层。Reduce Only 是两站全局持久化开关，toggle 前先读当前态。官方 Stop Market Order Value / Margin = size × mark，只填 Size 就出值；我方 Margin 按 trigger 估算（SIGLA-1117）

### `[Take 单]` Take Limit / Take Market
- 面型：状态轴
- 历轮票：SIGLA-197~198、382/383、1120~1121
- 状态：2026-10-07-take-orders 已审（SIGLA-1120~1121；comment 1117 / 1098 / 1091 / 1093 / 1094 / 1096 / 1102 / 1119 / 1118；覆盖 33/33，其中 2 格有据未实测）
- 上轮挂账：
  - S01 官方未登录态（不得断开官方钱包）；S02 未 Enable Trading（两站都会作废 agent）——并入 `[登录]` 人工专项
  - App 内切币往返后草稿 / 选中态是否保留：币种选择器自动化选不中结果行，只测了 reload 与同页切类型；下次用 URL 以外的选择器点击路径（先 `codegraph` 查结果行 testid）
  - Take trigger 落在 mark 与 mid 之间的边界（官方按 mid 校验、我方按 mark）：逐键期间两价漂移凑不出；下次在低波动币或把 trigger 直接 setValue 一次写入
- 线索：Take Buy 合法方向 trigger < mid，Take Sell trigger > mid；官方非法方向点 Place Order 才 toast `Take order price must be lower/higher than mid`，我方 inline 按 mark（SIGLA-196 triage 同构保留，不报）。官方 Take Market 保护价恒 ±10%，3% 设置下也不变，官方 Adjust Max Slippage 对话框原文写明 market TP/SL 用 10%（SIGLA-1098 comment）。官方触发单 RO / $10 / 余额全不预拦。Take 面附属控件两站都只有 Reduce Only。我方切亮/暗主题会清空下单区草稿（SIGLA-1120），测 T01 放最后或之后重填。我方下单区 footer / 弹窗截断而 Open Orders 行 half-up（SIGLA-1093 comment）。切 Size 单位清空是已裁决刻意偏离（SIGLA-1103 Canceled，见 `contexts/perps/CONTEXT.md`），不报

### `[Chase]` Chase 单
- 面型：状态轴 + 运行中态（存活窗口 ≤2s，先估窗口再抢测）
- 历轮票：SIGLA-176~182、378~381、967、979、1122~1125；2026-10-09 SIGLA-1315~1322
- 状态：2026-10-09-chase 已审（写路径补测；SIGLA-1315~1322；comment 1122 / 1225（182、1086 已归档拒收，并入 1320 / 1322）；覆盖 30/30：实测 27 + 部分 2 + 有据未实测 1）。2026-10-08-chase 只读部分见该轮台账
- 上轮挂账：
  - W04 撞边界夹住不终止 + SIGLA-1124 提交层取整方向：0.02 USDC 两站各试一次，盘口全程没漂出界；下次挑波动大的币或在行情快速移动时开会话
  - B05 / B06 官方「第 6 个被拒」只在纯 perps 凑满 5 个时测到一次（toast `Maximum number of active chase orders is 5.`）；「4 perps + 1 spot 后第 6 个」因腿成交没凑出（label 计数已佐证 spot 同池）。下次用低流动 perps 币、远离盘口难成交的方向
  - W03 我方重定价节奏比官方滞后约 15s，当时 /exchange 有 429（并行线），换无并行线的时间窗复测再定性
  - P-3 我方稳态 REST 18 次/60s vs 官方 0（走 WS），两窗 429 结果矛盾，记存疑，交 [限流] 复核
  - 我方 History 零成交 Terminated 行跨 reload 是否保留未做对照（已知设计：从 fills 重建，预期不保留）
  - 官方未登录 / 未 Enable Trading：并入 `[登录]` 人工专项
- 线索：两站类型菜单 Chase 都在首位；spot 菜单两站都只有 `Chase / Scale / TWAP`。官方 Chase 距离开关 LS `hyperliquid.chase_limit_max_distance_checked`，单位 LS `hyperliquid.chase_limit_max_distance_is_percent` 由 perps / spot 共用，缺省为 USDC；我方 `sigla.chase-boundary-preference.{perps-order,spot-order}` 分键存，spot 缺省 `%`（这是 `contexts/spot/CONTEXT.md`「Spot 追价单」裁决的，不报）。我方 5% 闸在输入期给 inline 提示，官方输入期不提示；SIGLA-181 已判这是可辩护偏离，不报。官方 Chase 预拦 `Reduce Only Too Large` / `Not Enough Margin`，与 Market / Limit 同口径，不同于触发单。官方 Chase History 显示的是官方本地记录的历史；我方从 fills 按 Sigla cloid 重建，两边不可比。粘贴路径要用 `execCommand('insertText')` 模拟，ego 的 `Input.insertText` 在两站 distance 框里都不落字。官方 ≤1000px（1000 / 740）没有类型选择入口、底部 8 页签无 Chase，持久化为 Chase 时窄屏仍渲染 Chase 表单（2026-10-09 E07，SIGLA-1321）。注意 [Scale] 轮在 ≤1000px 见过 `Scale ▾` 类型选择器：E07 是在类型已持久化为 Chase 时测的，所以「无入口」可能只在 Chase 态成立，复测时先把类型切到 Limit 再看选择器里有没有 Chase。SOL / ETH 的 Chase 腿在 testnet 上常在数秒到数十秒内自然成交，要测「运行中」或凑会话数，用低流动币（BSV / MEME / ZEN）并远离盘口。官方 Chase 腿在 Open Orders 的 Type 列显示 `Chase`，没有 Modify；撤腿即终止会话。官方一次 Terminate 多个会话会残留孤儿腿、/exchange 阻断时会假报 `Chase order placed.`，这些是官方缺陷，不报。我方 Chase 启动失败时 toast 先 `Starting chase order…`，其他写动作是 `Submitting…`

### `[Scale]` Scale 单
- 面型：状态轴 × 单位模式（币 / USDC Value / USDC Margin）
- 历轮票：SIGLA-183~191、389~394、495；2026-10-08 SIGLA-1126~1130、1141；2026-10-09 SIGLA-1333~1334
- 状态：2026-10-09-scale 已审（只跑 10-08 挂账写路径；SIGLA-1333~1334；comment 1126 / 1141；覆盖 14/14：实测 13 + R392 未出现降级态）。前轮 2026-10-08-scale 只读格覆盖 41/50 不变
- 上轮挂账：
  - SIGLA-392 复验：两轮都没出现 `Account summary unavailable`，不主动造限流；出现时顺手记 Open Orders 行内 Cancel 反应
  - W05f 穿价梯子只点到确认弹窗（两站都不预拦），ALO 穿价真提交后的 HL 拒单文案两站对比未测（要真提交才能拿到；选会被 ALO 拒的价位，无成交风险）
  - spot Scale 混合 filled + resting 的终态 toast 未实测（SIGLA-1333 按代码同构推及 spot，需实测确认官方 spot 文案）
  - 存疑：我方 Scale 字段在报错态逐键清空失败，Size 拼出 `295050295029502950`（Backspace×30 被吞？），未复现定因
  - 官方亮色主题：官方没有主题入口，不适用；未登录 / 未 Enable Trading 并入 `[登录]` 人工专项
- 线索：官方 perps 有 `Reduce Only`，spot 没有。官方 Total Orders 输入期封顶 100，Size Skew 封顶 100 且最多 2 位小数（SIGLA-1127）。子单 <$10 的 inline 校验是 SIGLA-185 刻意加的，官方没有，不报。按钮「可尝试 + inline 原因」是 ADR-0107 B3 的裁决（SIGLA-1106），不按官方的置暗报。切 Size 单位清空数量框是 SIGLA-1103 by design。perps Fees +0.05%、spot Sell 费率高于 Buy 都是 builder fee（ADR-0103 §5；HL 文档写明 builder code 不作用于 spot 买方：https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes），不报。官方 ≤1000px 顶部有 `Scale ▾` 类型选择器（点 1 次即开，Limit 和 Scale 互切可达），所以 Chase 轮「官方 ≤1000px 无类型入口」的存疑至少对 Scale 不成立；该选择器里有没有 Chase，留到 `[Chase]` 面复核。表单字段不持久化，两站都只记类型和单位（官方 LS `hyperliquid.order_type` / `raw_is_ntl_for_sz_inputs`，我方 `sigla-trade-settings.orderType` / `orderSizeUnit`）。腿价 side-aware 取整（buy floor / sell ceil）是 ADR-0134 决策 1 的刻意口径，长梯子 Order Value 比官方低几毛属已裁决偏离，不报（2026-10-09 X01：两站 Σs 相同、footer 各等于自身 wire Σ(p×s)，SIGLA-1141 已 comment）。官方 Scale 每次 `/exchange` 最多 50 腿，100 腿分两批；我方一次 100 腿。perps / spot 我方 wire 带 builder f:50，官方无（ADR-0103 §5）。我方 RO 确认弹窗 `Reduce Only | Yes | Margin Released` 行来自 aa11cb2f9 稿重排，不报。重放脚本：`.scratch/parity-audit/2026-10-09-scale/tools/`（含 X01 拦截 hook）

### `[TWAP]` TWAP
- 面型：状态轴 × 时长档（含 >1440m）
- 历轮票：SIGLA-74 → ADR-0104、141~145、301、400、904~908；本轮 SIGLA-1131~1140
- 状态：2026-10-08-twap 已审（SIGLA-1131~1140；comment 1070 / 1071 / 1091 / 1092 / 1096 / 1102 / 992，SIGLA-144 已归档拒收 → 写进 1133 正文；覆盖 62/62，写路径全部实测）
- 上轮挂账：
  - 官方未登录 / 未 Enable Trading（X01 只测了我方），并入 `[登录]` 人工专项
  - 官方 TWAP Terminate 有无进行中 toast `Terminating TWAP`：本轮 6 次密采都只见 `TWAP terminated`，与 SIGLA-1071 票面矛盾，修 1071 前重测
  - 我方 spot Size `10.` 提交一次静默无反应（1/2 复现），线索记在 SIGLA-1140
  - 我方非法时长点 Place Order 是否真的聚焦时长组（ADR-0107 Addendum B3 承诺「聚焦 + 亮主原因」），本轮只测到「无弹窗无 toast 无请求」，未测焦点
  - spot % 反填价基（SIGLA-1139）只有一组样本；其他 spot 订单类型的 % 未测
- 线索：TWAP 最小名义额 perps 与 spot **都是 100 USDC**（官方客户端拦截 toast `TWAP order must have minimum value of 100 USDC.`），写动作 STD 要 ≥ 1 SOL / ≥ 24 PURR。官方 Advanced Settings 勾选态 LS `hyperliquid.twap_advanced_settings_checked`，perps / spot 共用，spot 也有 Advanced。我方按钮在非法时长 / 空 Size 时不置灰是 ADR-0107 Addendum B3（3ee7abfe7）的裁决，取代了 SIGLA-908 的 disabled AC，不报（同 SIGLA-1106）。切 Size 单位清空是 SIGLA-1103 by design；`USDC · Initial Margin` 单位与按钮内 `≈ 0.60 SOL` 副标是我方设计，不报。日期格式按 locale，不报。Size per Suborder 公式、half-up、组级失焦进位、wire（m / t / details / twapCancel / spot a=10000）两站已对齐。`twapHistory` 同一 twapId 有多条记录（启动 + 终态），判状态取 `time` 最大的那条。官方 PURR szDecimals=0，键入 `10.9` 会被吞成 `109`，提交前回读 Size

### `[TP/SL]` 止盈止损（随单挂载）
- 面型：状态轴 × 单腿 / 双腿
- 入口：我方 / 官方 /trade/<coin> 下单区 Limit / Market 页签下的 `Take Profit / Stop Loss` 复选框（两站都只有这两类订单有；spot 两站都没有）
- 历轮票：SIGLA-321~330；本轮 SIGLA-1143~1149
- 状态：2026-10-08-tpsl 已审（SIGLA-1143~1149；覆盖 54/57）
- 上轮挂账：
  - 官方 toast 文案（下单 / 撤父单 / IOC 被拒）与 W07 官方 TP 触发通知：runner 的 DOM 嗅探在官方侧全程没抓到，也缺正对照。下轮先用已知会出 toast 的动作（如撤普通单）验证嗅探器，再采（SIGLA-1070 修复前要定官方文案）
  - E07 官方 TP/SL 各 label 的 tooltip：同法在官方也没抓到 Fees 等已知 tooltip，缺正对照
  - W02 ≤1000px 下 Open Orders 父单行 `View` 是否可达（需要再挂一张带 TP/SL 的 resting 单）
  - 官方未登录 / 双方未 Enable Trading：并入 `[登录]` 人工专项
- 线索：子单保护价官方 2026-10-08 为固定 10%（×0.90 / ×1.10，与 Max slippage 设置无关，SIGLA-1143）；orders 顺序官方 `[父, SL, TP]`。反算回填价**取整方向**（Buy TP ceil / Sell SL floor）与**去 tick 尾零**都是 ADR-0134 协议量化门的刻意口径（f1b17d05d 取代 SIGLA-330 #2），不报。Size 空 / Not Enough Margin 时我方按钮不置灰是 ADR-0107 Addendum B3（同 SIGLA-1106），不报。Market 父单入场参考价官方 = 盘口 mid（SIGLA-1144）。HL 对 normalTpsl 父单被拒只回 1 条 status，子单不创建（SIGLA-1148 的根因）。TP 极近 mark（×1.0004）约数分钟内可触发，×1.002 在 15 分钟内可能等不到；触发后另一腿状态为 `siblingFilledCanceled`。官方脚本开头要 sleep 2s，否则右栏处于窄布局，字段缺失

### `[杠杆]` 杠杆调节
- 入口：两站 /trade/<coin> 下单区头部 `Cross|Isolated` 一排里的 `Nx` 键 + Positions 行杠杆 cell（两站都开同一弹窗）；≤1000px 官方在底栏 `Trade` 页签内
- 面型：状态轴 × cross / isolated
- 历轮票：SIGLA-316~319、724；本轮 SIGLA-1154~1156（+ comment 708 / 1071 / 1102）
- 状态：2026-10-08-leverage 已审（SIGLA-1154~1156；覆盖 39/40）
- 上轮挂账：
  - L17 cross 保证金不足时改杠杆的 HL 拒单原文：可用 ≈$8.2k，小仓构造不出（isolated 降杠杆拒单原文已测，两站逐字一致）
  - 官方未登录态杠杆入口：并入 `[登录]` 人工专项；我方未登录时头部显示 LS `perp-trading-mode` 的旧倍数（存疑，待官方未登录对照后定性）
  - L10 官方滑杆 12→13 过渡点 f≈0.507 vs 我方 0.4796（Math.round）：官方轨道几何未拆清，floor/round 未定
- 线索：弹窗币名 `ETH-USDC`、−/+、刻度、Cancel、副标题、Escape 可关、值不变 Confirm 禁用均为已裁决差异（SIGLA-319 Canceled / 317 偏差），不报。onlyIsolated / strictIsolated 币我方在 Margin Mode 弹窗预拦 Cross 是 ADR-0002 的刻意设计（官方允许提交、HL 回 `Cross margin is not allowed for this asset.`），不报。超 tier 未超杠杆上限的 `Exceeds Max Position` 预置按钮是 SIGLA-724 有意偏离（官方点击后 toast + 自动开弹窗），不报。改杠杆被拒我方保留弹窗与草稿是 SIGLA-317 AC 明定。官方切币后头部约 3.7s 显示默认占位 `Cross 10x`，我方即时真值。连续 reload 我方页面会撞 testnet 每 IP WS 上限（行情全 `—`、Confirm 报 `Authoritative trading mode not ready`），冷却约 150s。写动作别在 ETH 上做（baseline 仓）；AVAX tier 边界 $10,000 可用 5x 开 ≈$10.2k 仓构造超 tier 拒单，mark 抖动会让名义额掉回边界下，提交前先回读名义额

### `[强平价]` 预估强平价
- 入口：另加 `/trade/BTC`
- 面型：状态轴（无仓 / 同向加仓 / 反向减仓 / 反手）× cross / isolated
- 历轮票：SIGLA-66、97~99、1003（PM 清算价）；本轮 SIGLA-1160~1163（+ comment 1093 / 1099 / 1117 / 1123）
- 状态：2026-10-08-liq 已审（SIGLA-1160~1163；覆盖 43/45）
- 上轮挂账：
  - G01 官方未登录 / 未 Enable Trading 两态：并入 `[登录]` 人工专项；我方未登录 footer 强平价 `--`（Order Value / Margin Required 仍有值），待官方对照定性
  - G02 Portfolio Margin 账户下的强平价：QA 地址 `userAbstraction` = `unifiedAccount`，共享账户不得切模式；需另备 PM 地址
  - F04 空头强平价舍入方向样本：空头强平价随实时 mark 变，闭式自算不成立，未取到可判样本
- 线索：对拍前先把两站盘口 grouping 设成同一档（两站默认均最细档 0.01）。账户是 unified，cross 抵押 = spot USDC ≈1 万，cross 小仓强平价恒 N/A，cross 格要用大 Size（只读）把强平价拉近 mark。有仓空 Size 官方显示的是「当前限价 × 极小量」估值、我方显示 HL `liquidationPx`，已裁决不报（我方更准，见 SIGLA-1161 附录）。提交前估值两站一致、成交后 `liquidationPx` 普遍高 0.05~0.16，两站同口径不报。isolated 1x 才出 `0.0`，cross 1x 两站都是 N/A

---

## 批次 B · 行情面（每面都要跑一格未登录）

### `[Order Book]` Order Book 面板
- 面型：参数轴（分组档 × 单位 × 币种 × 视图）
- 入口：我方 `/trade/<coin>` 中栏盘口（⋮ 版式菜单 Tab / Stacked / Large）· 官方同；≤1000px 两站都进 `Order Book` 页签
- 历轮票：SIGLA-232~237、395~399、38、72、210、244；本轮 SIGLA-1165~1175（+ comment 1025 / 1038 / 1086）
- 状态：2026-10-08-order-book 已审（SIGLA-1165~1175；覆盖 54/55）
- 上轮挂账：
  - H01 官方未登录态盘口（驱动约束禁止断开官方钱包）——并入 `[登录]` 人工专项
  - G05 我方未登录态下自有挂单标记是否消失（本轮 B04 单已撤，未登录格时无存量挂单）；下次先挂一张远价 ALO 再做未登录格
  - E03 我方 outcome 盘口 grouping 下拉选项（被 HIP-4 Deployer Disclaimer 弹窗遮挡，未点确认）；官方为 `0.00001|0.00002|0.00005|0.0001|0.001|0.01`、单位 `USDC|Yes`
  - DOGE 首次进入我方 >15s 才出盘口，仅 1 例（疑连续 reload 后 WS 冷启动），下次冷会话复测
- 线索：**时效是本面的一根轴**：我方走公开 `l2Book`（node 独立客户端实测 testnet / mainnet 均约 5.2s 推一次，与文档「≥0.5s 每块」不符），官方前端走 `api-ui` 的未入文档 `l2` 增量通道（`{"type":"l2","c":"ETH","s":5}`，0.5s 一帧，base64 压缩），见 SIGLA-1166；逐行对 REST 真值前先 hook WS 数帧频，否则会把「落后一拍」误读成数值错。Spread 行走独立 `bbo` 频道，两站同刻一致。官方价格列恒按市场精度补零、与 grouping 无关（SIGLA-1168，推翻 SIGLA-210 前提）。官方 Number Formatting 在顶栏**地球图标**菜单（LS `hyperliquid.locale`=de-DE/fr-FR/es-ES），不在齿轮。官方 Animate Order Book 是 CSS animation（LS `hyperliquid.order_book_flash`）。两站持久化：grouping 按币（官方 `hyperliquid.agg_decimals`，我方 `sigla-hl-book-grouping-v1:testnet:<coin>`）、单位与下单区共用一个 key、版式（官方 `hyperliquid.order_book_layout`=tab/column/extended，我方 `sigla-trade-settings.marketPanelLayout`）。我方冷启动 22 行骨架 vs 官方空白属可辩护偏离，不报

### `[Trades]` Trades 面板
- 面型：参数轴（币种 × 视图 × 视口 × 数字格式）+ 状态轴（零成交 / WS 失败 / 未登录 / 自有成交）
- 入口：我方 `/trade/<coin>` 右栏 `Trades` 页签（宽屏走 `packages/widgets` 的 `RecentTradesList`，≤1000px 走 `apps/web` 的 `RecentTradesView`，两处渲染）· 官方同；≤1000px 两站都是 `Chart | Order Book | Trades` 三页签
- 历轮票：SIGLA-241~245、401、210；本轮 SIGLA-1178~1181（+ comment 1169）
- 状态：2026-10-08-trades 已审（SIGLA-1178~1181；覆盖 44/45）
- 上轮挂账：
  - E05 官方未登录态 Trades（驱动约束禁止断开官方钱包）——并入 `[登录]` 人工专项；我方未登录 Trades 不变
  - B09 我方切币空窗 3 次里 1 次 482ms（官方 ≤53ms），只复现 1 次未开票，下次冷会话复测
- 线索：两站都在页面加载时订阅公开 `trades` 频道（官方连 `api-ui`、我方连 `api`），帧内容逐笔相同、滞后 0.23~0.34s，均不走 REST `recentTrades`（我方只在 WS 失败时 REST 播种 10 行）。自有成交两站都无高亮；官方是原位改写行文本，要用属性级 MutationObserver（`characterData` + `attributes`）才抓得到变化。点行两站都不回填下单区；Order Book 单位切 USDC 不影响 Trades 列。时间两站都是本机时区 `HH:mm:ss`，跨日不带日期。配色 / 字体差属全站 palette，不报；零成交我方 `No data yet`、官方空白属 SIGLA-401 要求的显式空态，不报。造 WS 失败用页面 `WebSocket` 构造替换（`Network.setBlockedURLs` 拦不住页面 WS），官方此时顶栏会假显示 `Enable Trading`，解除后恢复

### `[Funding/行情条]` Funding 面板 + 头部行情条
- 面型：自绘图表（视觉编码通道）+ 参数轴（币种 × 市场类型 × 视口 × 数字格式）+ 状态轴（WS 失败 / fundingHistory 失败 / 空 / 加载）
- 入口：我方 `/trade/<coin>` 顶部收藏条 + 市场头部行情条 + 图表区 `Chart | Funding` 页签（≤1000px 我方无 Funding 页签，SIGLA-1193）· 官方同；官方 ≤1000px 为 `Chart | Order Book | Trades | Funding`
- 历轮票：SIGLA-247~254、402/403；本轮 SIGLA-1184~1202（+ comment 1086、1173）
- 状态：2026-10-08-funding-ticker 已审（SIGLA-1184~1202；覆盖 65/66）
- 上轮挂账：
  - F02 我方未登录态下头部 / 收藏条 / Funding 图（localStorage 快照写回脚本被 auto-mode 分类器以 `[Irreversible Local Destruction]` 拒绝，2026-10-08）——待大佬放行后单面重跑（脚本 `.scratch/parity-audit/2026-10-08-funding-ticker/tools/f2.js`）；官方未登录并入 `[登录]` 人工专项
  - A11 舍入方向只取到正数样本（GRAM OI 3480.975→`$3,480.98` 两站 round-half-up），负数且末位恰为 5 的 Change 样本全表扫描未找到，下轮再扫
- 线索：头部数值两站逐字一致并与 wire 对拍过（ETH/BTC/kPEPE/DOGE/BSV/POLYX/GRAM），WS 两站都订 `activeAssetCtx`，变化节奏相同。Funding 图请求窗口 7/30/90 天、分页和 startTime 两站逐值相同；8h / D 档值 = UTC 桶内 `fundingRate` 求和，累计从窗口起点累加，两站 tooltip 数值逐字一致。官方涨跌绿 / 红（`#1FA67D` / `#ED7088`）与我方 Direction Palette 色值不同属全站 palette，不报；官方无亮色主题，不报。官方收藏条显示单位 LS `hyperliquid.favorite_bar_display_unit`（缺省 `%`），收藏 LS `favorite-coins`；我方 `sigla:favorites:testnet:sigla-{perp,spot}-favorites-v3`。官方 spot 收藏项价格用 mid，不是 markPx。delisted 判据 `meta.universe[].isDelisted`（MATIC）。官方 `/trade/@1035` 解析成 HYPE perp（hyperp），我方解析成 HYPE/USDC spot，属 URL 别名差，仅记录。整点倒计时 `--:--:--` 已拆成 SIGLA-1184

### `[K线图表]` K 线图表
- 入口：我方 / 官方 `/trade/<coin>` 图表区 `Chart` 页签（TradingView iframe）；spot `/trade/PURR/USDC`
- 面型：第三方 widget 嵌入面（配置轴）+ 持久化 + 图上 overlay 状态轴（持仓 / 挂单 / trigger / 成交 marker）
- 历轮票：SIGLA-222~231、331~334、82、955；本轮 SIGLA-1204~1214（+ comment 1187）
- 状态：2026-10-08-chart 已审（SIGLA-1204~1214；覆盖 63/68）
- 上轮挂账：
  - 我方图上订单线全部不渲染（SIGLA-1204），以下格只测了官方：图上 ✕ 撤单 toast（R226）、订单线 / 持仓线标签格式（R231）、图上撤 trigger 线是否先弹确认（R333；官方实测无确认弹窗）、拖拽订单线改价（官方实测支持，发 `modify`，toast `Modify request submitted` → `Modified order`）——1204 修好后单面重跑
  - 官方未登录：驱动约束禁止断开官方钱包，并入 `[登录]` 人工专项；我方未登录已测（Quick Order 浮窗仍显示，点 Market Buy 弹 Connect wallet）
  - 成交 marker 个数：同 15m bar 官方 2 个、我方 3 个，官方 `Open Long 0.1` 疑被遮挡未见（SIGLA-1208 待核）
  - 我方 marker reload 后 12~27s 才出现、平移后消失，只有目视证据，没有像素级检测（SIGLA-1208）
- 线索：官方图表状态存 sessionStorage `hyperliquid.chart.coin.settings.v6` / `hyperliquid.study.settings.v6` / `hyperliquid.tv_coin_and_px.v6`，LS 只是异步镜像，恢复要两处一起写回；我方 `sigla.chart.layout.v1` + `sigla.chart.drawings.v1.<ticker>`。两站语义相同：周期 / 类型 / 指标全局共享，画线按币隔离。官方「+」（Settings→Scales and lines→Plus button，默认关）两条路径各点 12 次都没反应，官方图上没有下单入口。官方 marker tooltip 显示同单 VWAP 原值（最多 10 位小数）。切币后我方 10s 才退订，是 `PUBLIC_FEED_GRACE_MS` 的刻意设计，不报。蜡烛 / 背景 / 网格色属全站 palette，不报

### `[市场选择器]` 市场选择器（CoinSelector）· 不审（产品裁决）
- 面型：目录面（覆盖 × 投影 × 落点）
- 历轮票：SIGLA-419~429
- 状态：2026-10-08 大佬裁决：选择器不追求与官方对齐，跳过；部分实测见 .scratch/parity-audit/2026-10-08-market-selector/
- 上轮挂账：无（产品裁决不再与官方对拍，原挂账「spot curated 59 vs raw 1,310」「全部 tab 覆盖三方对账」一并撤销）

---

## 批次 C · 账户与表格（入口 `/trade/ETH`）

### `[Positions]` Positions 表 + 行操作
- 面型：行动作矩阵（入口用 DOM 枚举）
- 入口：两站 `/trade/<coin>` 底部 `Positions` 页签（spot 页同样有，perps 仓照常展示）；≤1000px 官方切可折叠卡片
- 历轮票：SIGLA-255~265、352、541；本轮 SIGLA-1224~1232（+ comment 1029 / 1030 / 1071；255 / 258 / 265 / 352 / 541 已归档拒收 → 写进 1225 / 1226 / 1230 正文）
- 状态：2026-10-08-positions 已审（SIGLA-1224~1232；覆盖 63 格：实测 57 + 部分实测 4 + 有据未实测 2；写路径全部实测，未遇分类器拒绝）
- 上轮挂账：
  - X263 Quick Order 标签整数 mid（`1,918.0`）样本：本轮行情没落到整数价
  - X138 / W12 平仓 Chase 真实提交与 Chase 页签计数——归 `[Chase]` 写路径挂账一起跑
  - D05 行内 TP/SL 反向触发价的校验文案（两站都没采到）
  - D09 平仓名义额 <$10 的提示与按钮态（仓位都 ≥$12，部分平时没凑出）
  - D11 平仓弹窗 `Est. PnL` / Chase 价是否冻结：我方 6 帧不动，官方侧选择器没取到值，无对照
  - W06 ETH isolated 的 Adjust Margin：官方 `/exchange` 连续 429（并行 space 占满同 IP），只做了 AVAX
  - Chase Close 价差 1 tick（官方 109.04 / 我方 109.05，盘口 ask 109.05）：语义归 `[Chase]` 复核
  - 官方未登录：并入 `[登录]` 人工专项；我方未登录已测（表头 + `No open positions`，无计数）
- 线索：本面所有行动作都要自开仓，开审时先 curl `clearinghouseState`（2026-10-08 起 QA 地址无 baseline 仓）。两站同账户同币仓会合并，官方侧与我方侧写动作用不同币。两站 9 列排序行为、默认 Position Value 降序与持久化已对齐（官方 LS `hyperliquid.table_ordering` / `wide_table_filter` / `wide_account_table`，我方 `sigla-account-activity-preferences-v1.tables.positions.*` / `sigla-account-activity-tab-v1`），SIGLA-257 comment 的排序遗留已不复现。行名 `SOL-USDC` 是 SIGLA-257 既定口径；过滤态页签计数随过滤变化是 SIGLA-352 的有意偏差；我方过滤空态多 `Clear filters`、Escape 可关弹窗（官方不关）属增强，不报。`updateIsolatedMargin.isBuy` 官方恒 true、我方随持仓方向，HL 文档写明 hedge mode 前无效，不报。Limit Close / positionTpsl / trailingStop wire 两站同形；Market Close / Reverse 的 tif 差见 SIGLA-1029，Reverse 弹窗见 SIGLA-1030。分享卡 referral / overlay 缺失是 ADR-0099 刻意偏离。官方 toast 用「fixed 元素 y>1000」采集可行

### `[Open Orders]` Open Orders 表
- 面型：行动作矩阵（入口用 DOM 枚举）
- 入口：两站 `/trade/<coin>` 底部 `Open Orders` 页签（perps / spot / outcome 合一张 12 列表，spot 页同表）；≤1000px 官方切可折叠卡片
- 历轮票：SIGLA-266~271、188、195、199；本轮 SIGLA-1238~1241（+ comment 1071 / 1149 / 1151 / 1229 / 1230 / 1232；332 已归档拒收 → 写进 1241 正文）
- 状态：2026-10-09-open-orders 已审（SIGLA-1238~1241；覆盖 61 格：实测 55 + 部分实测 5 + 有据未实测 1；写路径全部实测，未遇分类器拒绝）
- 上轮挂账：
  - S06 部分成交下 Size vs Original Size：SOL 盘口厚，官方两次 Limit 都全成；下轮换薄盘口币（或 spot 低流动对）构造
  - C04 Cancel All 实际撤单范围（过滤器生效时 / spot 页）：只到确认框，按约束未提交；两站弹窗文案在过滤后都不变
  - X226 的 Cancel All 与图表订单线 ✕ 两条撤单路径的 toast；X199 HYPE（`@1035` 形态）spot 行
  - G02 掉签后行内 Cancel：只做了近似构造（IndexedDB `sigla` open 报错 ⇒ 提交按钮加载态、行 Cancel 可点、8s 无 toast 无 `/exchange`，静默 no-op，同 SIGLA-392 现象）；真实掉签路径受驱动约束不能构造，存疑待裁决
  - P-2 稳态 REST：我方 `/trade/ETH` 空闲 60s 两次独占采样矛盾（46 条 / 37×429 vs 11 条 / 0×429，间隔约 5 分钟），官方 0 条 REST（纯 WS 订阅）；是否 SIGLA-364 回归未定
  - X271 偶发：首次 Enter 提交改单出 `We couldn't confirm this modification…`（wire 已发、订单未变），未复现；E06 spot 行点 Market 首次 >2.5s 才跳转，单次
  - 官方未登录：并入 `[登录]` 人工专项
- 线索：账户共享 ⇒ 任一站下的单两站都显示，只读对拍用同一批 fixture、改 / 撤各站只动本站单。改单失败（ALO 改穿价 / Size 改到 <$10）HL 会**撤掉原单**、行消失（两站同，historicalOrders 原单 `canceled` + 新单 `badAloPxRejected`），测 M 格要备份 fixture。改单 wire 我方保留 cloid、官方不带。两站改单入口一致：Limit / ALO / Stop Limit / Scale 腿 Size+Price，Stop / Take Market（含 TP/SL 子单）仅 Size，仓位级 TP/SL 行与 Trigger 列无入口；spot 行官方有、我方无（SIGLA-1238）。页签计数随过滤变是我方增强（同 [Positions] 2026-10-08 裁决），不报。`Market` 列 `ETH-USDC` 是 SIGLA-269 刻意保留。Time 列日期顺序按 locale，不报。行高 32px / Cancel 灰色 / Cancel All 空态为置灰按钮是 `AccountActivityTable` 照稿口径（ADR-0061），不报。持久化：官方 LS `hyperliquid.wide_table_filter.openOrders` / `hyperliquid.table_ordering.openOrders` / `hyperliquid.wide_account_table`，我方 `sigla-account-activity-preferences-v1` / `sigla-account-activity-tab-v1`

### `[Balances/历史表]` Balances + Trade / Funding / Order History
- 面型：行动作矩阵 × 三张表的参数轴
- 入口：两站 `/trade/<coin>` 底部 `Balances` / `Trade History` / `Funding History` / `Order History` 页签（perps 页与 spot 页同表同列同动作）；官方 `View All` → `/tradeHistory/<addr>` / `/fundingHistory/<addr>` / `/historicalOrders/<addr>`，我方 → `/portfolio?tab=…`
- 历轮票：SIGLA-272~275、339/340、29、203、702~704；本轮 SIGLA-1242~1250（+ comment 993 / 1006 / 1118 / 1229 / 1230；272 / 275 已归档拒收 → 写进 1242 / 1244 正文）
- 状态：2026-10-09-balances-history 已审（SIGLA-1242~1250；覆盖 68 格：实测 61 + 部分实测 6（X06/G01 官方侧、B11/D340/D1003 PM 路径、D993 满页）+ 有据未实测 1（X07，两站均无入口，已有 SIGLA-1036）；写路径全部实测，未遇分类器拒绝）
- 上轮挂账：
  - X06 官方加载失败态：官方三表经 WS 取数，`*/info` 拦截零命中；下轮用 WS 假实现（browser-pitfalls「`Network.setBlockedURLs` 拦不住 WS」条）构造
  - B11 / D340 / D1003 Portfolio Margin 有借贷时的 Repay：账户为 unifiedAccount、禁改模式；并入 `[Earn/借贷]` 或 PM 账户专项
  - O02 `reduceOnlyCanceled` / `perpMarginRejected` 行的我方文案：只能看最新 30 行，够不到（随 SIGLA-1248 全量视图修好后补测）
  - D993 满页（7 天内 ≥500 条资金费）场景未复演；修复 commit 不存在（👻）
  - B09 Send 弹窗 Destination：官方 Recent Recipients 下拉、我方地址输入框（未测聚焦是否弹建议，SIGLA-417）——归 `[Portfolio/动作]` 复核；B10 EVM Transfer 弹窗字段 / 文案差异按设计稿口径未报，同归 `[Portfolio/动作]`
  - 我方 Balances / Trade History reload 后偶发骨架 >40s（REST 200，单次会话前 40 分钟内连发，后 4 次 + 112s 未复现），与 CDP `Network.enable` 是否相关未证实
  - 官方未登录：并入 `[登录]` 人工专项；我方未登录已测（Balances `Connect wallet to view balances`，Trade History `No trades yet`，Funding / Order History `No data yet`）
- 线索：余额口径以 `spotClearinghouseState` / WS `spotState` 为准（两站都订 `spotState`，成交 / 撤单后 ≤1s 刷新）；HTTP `webData2` 是陈旧兜底源。存量数据够厚（userFills ~970 / historicalOrders 2000 / userFunding 30 天 ~180），历史表只读格优先用存量，只为缺的类别造 fixture。已裁决不报：Fee / Closed PNL 我方 4 位（SIGLA-726）、Market `SOL-USDC`（SIGLA-269）、日期顺序按 locale、过滤空态 `No records match your filters` + `Clear filters`（同 [Positions] 2026-10-08）、分享卡无 Referral / Overlay（ADR-0099）、亮色主题与加载骨架属我方增强、官方 Available 浮点尾差（`…444` vs wire `…445`）。持久化：官方 LS `hyperliquid.hide_small_balances` / `hyperliquid.aggregate_fills_by_time` / `hyperliquid.table_ordering.spotBalances` / `hyperliquid.wide_table_filter.userFundingHistory` / `hyperliquid.wide_account_table`，我方 `sigla-account-activity-preferences-v1.tables.*` / `sigla-account-activity-tab-v1`。官方选 Balances 页签后 reload 回到 Positions（官方侧行为，不报）。我方 ALO 穿价有客户端拦截（`Post-only buy price must be lower than the best ask price`），造 `badAloPxRejected` 行用存量或官方站

### `[Account Summary]` Unified Account Summary + 保证金模式
- 面型：状态轴 × cross / isolated × 账户类型（Unified / PM / Manual）
- 历轮票：SIGLA-286~291、316、704；本轮 SIGLA-1253、1256（+ comment 1076）
- 状态：2026-10-09-account-summary 已审（SIGLA-1253、1256；覆盖 48/52）
- 上轮挂账：
  - PM 成功链路与 PM 摘要卡（344 / 704 AC）：HL 拒 `Cannot modify portfolio margin with open positions, open orders, active TWAP orders, borrows, or assets supplied to earn`，拒因是 Earn 里有 10 USDC supply；要先赎回再切，切完要恢复
  - Account Type 切换的官方 toast 和两站 wire 没采到：页面重建后 hook 丢失；我方切换走 master 签名，CDP 也没抓到 `/exchange`
  - G02 空账户：共享账户造不出
  - 288 AC4（onlyIsolated 币）：没找到这样的币
  - 446：需要关 Enable Trading
  - 343 AC2 / 345 AC2 / 346 AC3 的颜色与闪色：没取证
  - 存疑 B04：两仓持有时，我方摘要卡出现过一次约 31s 的 PV / PNL / Maint / Leverage 全 `--`（Ratio 保留），3 次长采样只有 1 次，同期出现过限流横幅
  - 存疑 F01：HIP-3（xyz:TSLA）市价确认弹窗的 Fees 行间歇显示 `-- taker --`（约 1/3）；官方 HIP-3 确认弹窗没有 Fees / Margin Required 行，归 `[市价单]` 下轮核对
- 线索：0x7FEA 现为 unifiedAccount。切 Account Type 要 master 签名（MetaMask）；官方切 PM 被拒时不弹扩展。Manual 摘要卡两站字段、数值、tooltip 逐字一致；官方 Manual 卡无标题行。我方网络失败时的 `We couldn't confirm this update` 第三态是 SIGLA-498 的裁决；有仓预拦（288）只覆盖主 dex，HIP-3 仓见 1076。官方 tab 在后台时账户卡会冻结，读数前要 `Page.bringToFront`

### `[Spot]` Spot 交易整面
- 入口：`/trade/<BASE>/<QUOTE>`
- 面型：状态轴（spot 子格已分散在 A/B/C 各面测过，本面只做汇总和页签级差异）
- 历轮票：SIGLA-199~212、819、1010、1013；本轮 SIGLA-1267~1269（+ comment 1020/1021 👻、1081、1092、1093、1095、1105、1131、1140、1186、1263）
- 状态：2026-10-09-spot 已审（SIGLA-1267~1269；覆盖 43/46）
- 上轮挂账：
  - H05 Manual / legacy 账户的 Perps⇄Spot 划转入口：本轮约束不得改 Account Type（0x7FEA 为 unifiedAccount，unified 下两站 spot 页均无该入口）
  - D819 现货 % 显示：mobile 票，浏览器轮不测，归 mobile 审计
  - S01 官方未登录：不可构造（需断开钱包重签）；我方未登录态已测
  - 存疑：限流横幅（`InfoRateLimitBanner`，uikit `Alert variant="banner"`）亮色主题下仍黑底，官方无亮色主题无对照，未开票
- 线索：官方 spot 页底部默认 `Balances`、perps 默认 `Positions`（LS `hyperliquid.wide_account_table`，`spotBalances` 在 perps 回落 Positions）。spot 页布局断点：官方 ≤1000px 即移动布局，我方 spot 到 <768px 才紧凑——ADR-0021 2026-08-27 Addendum（SIGLA-393）刻意只把 perps 扩到 ≤1000px，不报。空 Size 时我方 `Place Order` 可点（ADR-0107 B3），不报；但余额不足 / 低于最小额时我方只 inline、按钮文案不带原因、点击静默，归 SIGLA-1092。官方 `More Info` 外链是前端常量（tokenDetails / spotMeta 无字段）；官方头部 add-token = `wallet_switchEthereumChain 0x3e6` + `wallet_watchAsset`，**runner 钱包钩子要同时拦这两个方法**，否则会真让钱包切到 HyperEVM。TIF 缺省两站都是 GTC（LS `hyperliquid.limit_order_tif` / `sigla-trade-settings.tif`）。Stablecoin Swap 官方入口只在 Portfolio 顶栏；testnet USDC→USDT 1% 滑点下零成交，可用 USDC→USDZZ 造成交。SIGLA-1020/1021 修复 commit 不在任何 ref（👻），选择器 / URL 仍印 L1 名 TZERO，审 spot 显示名前先确认是否补推

---

## 批次 D · 独立页（官方入口已于 2026-10-06 预检 1 核实；两站页内 tab / 按钮 / 弹窗字段于 2026-10-09 预检 1 逐页补准，同日 2026-10-09-precheck1 轮复核再补）

一页含多种面型时按面型拆成子面（标准见 `matrix-axes.md`「面的粒度」），前缀为 `[页/子面]`。页级「历轮票」是整页的去重基线，子面共用；下面的子面清单已按 2026-10-09 两站实际页面增删，后续预检 1 照此再核。

### Portfolio（我方 `/portfolio`，`?tab=<表格页签>` 深链；`/portfolio/overview|perpetuals|spot` 只是落 `?tab=` 的别名 · 官方 `/portfolio`，无子路由）
- 页级历轮票：SIGLA-152~165、1008、1009、1012、1013
- 页级状态：已审（首轮，未实测项未留档，可从票的 comment 反推）

#### `[Portfolio/顶栏]` 顶栏与账户摘要
- 面型：状态轴（Unified / PM / Manual × 有仓 / 无仓）
- 历轮票：1009、1271~1274
- 状态：2026-10-09-portfolio-header 已审（SIGLA-1271~1274；comment 1069/1158/1254/1264；覆盖 46/50）
- 上轮挂账：
  - U01 / U02 PM、Manual 账户：共享账户禁切模式，只取了官方 bundle `Pe()` 分叉片段（PM 不加 earn 且不显示 Earn 行；Manual 多 `Perps Account Equity` 行、`Trading Equity` 改名 `Spot Account Equity`）；需另备 PM / Manual 地址，并与 SIGLA-1159 一起验
  - U03 官方未登录侧：官方恢复登录要重签，没做；我方未登录侧已测
  - U06 官方 userFees 失败态：官方 userFees 不走页面里可拦截的 /info 路径，没拦住（portfolio 500 已测：官方假零）
  - S13 舍入方向：8 组合两站逐字相同，但没凑出末位 =5 的样本
  - Total / Trading Equity 数值对拍：被 SIGLA-1069 挡住（我方恒 `--`），修好后复验 SIGLA-152
  - 存疑：tab 回前台时我方卡片退回骨架数秒（runner 观察，源码未确认）
  - 预检 1（2026-10-09）新记字段、上轮未成格：官方统计行有 `Earn Balance`（与 Total / Trading / Vault Equity、Staking Account 并列，unified 账户 Earn supply 10 USDC 时显示 `$10.00`），我方统计行无此项
  - 预检 1（2026-10-09）枚举到统计卡 scope 下拉官方 3 项 `Perps + Spot + Vaults / Perps / Vaults`、我方 2 项 `Perps + Spot + Vault / Perps`；SIGLA-1272 只记了文案与持久化，`Vaults` 单项的有无下轮单独成格（2026-10-09 图表轮实测：官方 scope 下拉只有 `Perps + Spot + Vaults` / `Perps` 两项，没有 `Vaults` 单项，预检 1 的 3 项记录有误，已 comment 1272）
- 线索：Account Health 卡与 `Performance` / `Equity Breakdown` 小标题是 jojo 稿（`https://github.com/berthlab/berth/blob/design-legacy-final/docs/design-system/Berth/pc/portfolio-pc.jsx`）里有的结构，按 ADR-0061 Axis I 不报；1000 / 740 下两列布局、按钮行不换行、按钮无 svg、Deposit 用 uikit 色，同样按稿 / 1008 spec「不搬 HL 品牌色、去图标」不报。我方加载态骨架 → `--`、无假零；官方先闪 `$0.00` 假零、portfolio 失败显示假零，我方更好，不报。官方平仓后统计卡 PNL / Volume 滞后，不报。官方 Volume / Fee 弹窗 ESC 不关，我方关，不报。官方 14D 紧凑格式实测是小写 `k`（762617443 的 Intl 大写 K 前提已证伪，见 1273）。Number Formatting 在官方顶栏地球菜单里

#### `[Portfolio/图表]` Account Value / PNL 图表
- 入口：我方图表 tab `Account Value / PnL / Perps PnL` + 卡内时间窗 `24H / 7D / 30D / all time`（默认 Account Value / 30D）· 官方图表 tab `Account Value / PNL / Perps PNL` + 卡内时间窗下拉 `24h / 7D / 30D / All-time`（默认 PNL / 30D）。两站图表时间窗都独立于统计卡（官方 LS `hyperliquid.portfolio_chart_time_range`），图表都不随统计卡 scope 变
- 面型：自绘图表（视觉编码通道）+ 参数轴（时间窗 × 指标 × scope）
- 历轮票：164（tooltip + 轴）；本轮 SIGLA-1284、1285
- 状态：2026-10-09-portfolio-chart 已审（SIGLA-1284~1285；comment 1272/1254；覆盖 40/40）
- 上轮挂账：
  - V01 正值色未在浏览器观察到：0x7FEA 所有 metric × 时间窗末值都为负，`var(--long)` 只有代码证据；换一个末值为正的账户或时间窗再看
  - V09 舍入平局规则：两站都确认是就近舍入（不是截断），但 wire 6 位小数里找不到 `.xx5000` 样本，HALF_UP 与 HALF_EVEN 区分不了
  - P07 退化 / 全平序列：0x7FEA 的 24h 有活动，前提不成立；新地址的 portfolio 是补零序列（实测），可以用全新地址只读复测
  - G06 合法空数组响应：我方当成错误重试 3 次后落 `--`，console 无原文；真实 HL 对新地址返回补零而非空数组，影响面小，未开票，存疑
- 线索：曲线色（按末值正负整条着色）、面积填充、直线插值、默认 Account Value、headline + 涨跌副数值、24H 档、绘图区高度都是 jojo 稿 `PFChartCard` 的结构，按 ADR-0061 不报（官方恒白、阶梯线、无填充、卡内无 headline）。轴、tooltip、网格是 SIGLA-164 照官方加的，按官方对齐。失败态：官方加载中 / 500 / 空数据三态都是假零 `$0.00` + 空图 + 占位刻度 `0/1/2/3`；我方重试约 10s 内是骨架，t≥20s 落 `--`，无假零，我方更好，不报（两站都没有 Retry）。我方图表可以键盘聚焦，方向键能逐点移动，官方不在 Tab 序列里。官方 Number Formatting 在顶栏地球菜单，我方在 Trade settings ▸ Settings ▸ Interface 底部（要滚动才看得见，runner 首测因 snapshot 被视口截断误判「缺失」）。官方 tooltip hover 最左约 60px 不触发，取首点要内缩

#### `[Portfolio/表格]` 底部表格页签
- 入口：两站同 11 页签 `Balances / Positions / Outcomes / Open Orders / TWAP / Chase / Trade History / Funding History / Order History / Interest / Deposits and Withdrawals`（我方 `Deposits & Withdrawals`）；`Interest` 列头官方 `Time / Asset / Paid / Earned`、我方第二列 `Token`；`Deposits and Withdrawals` 列头两站同 `Time / Status / Action / Source / Destination / Account Value Change / Fee`。官方 Interest / D&W 底部 `View All` → `/borrowLendInterest/<addr>`、`/transferHistory/<addr>` 独立分页页（Rows per page 25/50、Time 可排序、Export as CSV）
- 面型：行动作矩阵（入口用 DOM 枚举）× 页签参数轴
- 历轮票：157~160、163、165、416、1061、912；本轮 SIGLA-1286~1288（+ comment 1238 / 1248；165 已归档拒收 → 写进 1288 正文）
- 状态：2026-10-09-portfolio-table 已审（SIGLA-1286~1288；覆盖 69 格：实测 66 + 部分实测 2 + 有据未实测 1；fixture 写路径实测，未遇分类器拒绝）
- 上轮挂账：
  - S05 Portfolio 下 HIP-3 持仓：账户无 HIP-3 仓，`clearinghouseState(dex=xyz)` 为 null；随 SIGLA-1076 复验
  - D08 internalTransfer（05/29）我方侧：被 100 行 / 90 天窗口挡住，随 SIGLA-1287 修好后补测其 Action / AVC（官方 AVC 为扣费后净额 999）
  - R912 离开超 grace 后回屏是否闪 `—`：只测了 SPA 内 0~2.7s 回屏与硬刷新
  - R160 触发单 / Canceled / Rejected 行在 Portfolio 下的取值：本轮样本只有 Filled / Open
- 线索：Portfolio 与交易页是同一个 `AccountActivityPanel`（Portfolio 只追加 Interest / D&W，不带 Active 市场过滤、不带 View All），页签记忆共用 LS `sigla-account-activity-tab-v1`；官方 `hyperliquid.wide_account_table` 11 页签全写。官方 Portfolio 内嵌 Interest / D&W 的数据随 `type=portfolio` 聚合下发，拦 `/info` 单 type 拦不住，构造空态 / 失败态要去官方 View All 独立页。官方失败态 = 空态（无 Retry），我方失败态 `Unable to load this activity.` + Retry，我方更好，不报。官方 1000px 起 Interest 折成卡片隐藏 Paid / Earned，我方 740px 才折且不丢列，不报。官方无 Hide Balances。Interest 数据 `userBorrowLendInterest` 早段日聚合（带 `nSamples`）、2026-09-28 后逐小时。jojo 稿口径不报：页签名 `Deposits & Withdrawals`、TWAP 空态 `No active TWAP orders`、D&W Fee 0 显示 `Free`；时间格式按 locale；Trade History Fee / Closed PNL 4 位（SIGLA-726）

#### `[Portfolio/动作]` 动作按钮与弹窗
- 入口：两站按钮行同 7 钮 `Link Staking / Swap Stablecoins / EVM ⇄ Core / Account Type / Send / Withdraw / Deposit`（我方 Swap Stablecoins 旁有 `Perps ⇄ Spot` 子钮，按账户类型显隐，SIGLA-1012）· 官方弹窗：Link Staking →「Link Trading and Staking Accounts」（方向切换 + Trading Account 预填 + Staking Account 地址 + Confirm）；Swap Stablecoins →「Swap Stablecoins」（Sell / Amount MAX / Buy / You receive approx. / Estimated Fee / Swap）；EVM ⇄ Core →「EVM Transfer」（Spot ⇄ EVM / 资产 / Amount MAX / Confirm，~0.00002 HYPE 费）；Account Type →「Account Type」（Unified / Portfolio Margin / Manual 三卡 + Confirm）；Send →「Send Tokens」（Destination / 来源账户 / 资产 / Amount MAX / Send）。我方未登录时按钮为 `disabled` + 静态引导文案
- 面型：行动作矩阵（每个按钮 × 弹窗字段、校验、提交、回显）× 账户类型（Unified / PM / Manual 决定 `Perps ⇄ Spot` 显隐）
- 历轮票：1008、1009、1012（Perps ⇄ Spot 显隐）、1013（Stablecoin Swap）、1014/1017（Link Staking）、413~417（Send）；本轮 SIGLA-1291~1294（SIGLA-417 / 296 已归档拒收 comment → 写进 1294 / 1291 正文）
- 状态：2026-10-09-portfolio-actions 已审（SIGLA-1291~1294；覆盖 53 格：实测 49 + 部分实测 3（E05 仅 unified 态、V06 / S08 签名请求拦截未放行）+ 有据未实测 1（R1018 禁提交）；Swap 写路径真提交 4 笔，未遇分类器拒绝）
- 线索：Deposit / Withdraw 弹窗内部归 `[Deposit/Withdraw]`，本子面只核入口、预填和回显；Link Staking 弹窗内部归 `[Staking/Link]`，本子面只核入口。Account Type Confirm、Link Staking Confirm 不可随意提交（共享账户禁切模式；链接永久），只点到提交前。共享账户为 unifiedAccount，Manual 下的 `Perps ⇄ Spot` 显隐格同 `[Spot]` H05 约束。实测补充：官方四弹窗 Escape 都关不掉，Account Type 点遮罩也不关；官方 ≤1000px 弹窗改全宽底部 sheet。官方三弹窗金额框拒键、按钮恒可点（无余额 / 地址客户端校验），我方原样留字 + disabled（SIGLA-1291）。EVM Transfer USDC 官方输入层截 6 位（evm_extra_wei_decimals=-2）。Swap 成交后官方弹窗不关、我方关。Recent Recipients 两站在 0x7FEA 上都不出下拉（SIGLA-1294）。我方 Send / Swap / Link Staking 校验与拒签反馈属 SIGLA-413 / 1013 / 1014 刻意口径，不报
- 上轮挂账：
  - V06 / S08 Send 与 EVM ⇄ Core 真签：只拦到 `eth_signTypedData_v4`（SendAsset），未放行；需大佬在 MetaMask 签。同时验 V02 我方 EVM → Spot 提交时是否先切链（官方先要求 `Switch to the HyperEVM to Transfer`）
  - E05 Manual 账户下 `Perps ⇄ Spot` 显示：共享账户禁切模式，需另备 Manual 地址
  - R1018 Account Type 拒单本地化 toast：共享账户禁提交
  - G04 我方 WS 断线时 Account Type 不可用原因 `Connect a wallet to manage your account type.` 文案误导（仅一次证据）

### Vaults（`/vaults`、`/vaults/<addr>` · 官方同）
- 页级历轮票：SIGLA-166~174、568、983~991、994
- 页级状态：2026-10-09-vaults 已审三子面（列表 / 详情 / 表格；SIGLA-1295~1303、1306~1309）；2026-10-09-vaults-transfer / vaults-create 已审存取与创建（SIGLA-1335~1341）

#### `[Vaults/列表]` Vault 列表
- 入口：两站 `/vaults`：`Total Value Locked` + 列头 `Vault / Leader / APR / TVL / Your Deposit / Age (days) / Snapshot`，分组 `Protocol Vaults` / `User Vaults`，过滤下拉两站同 4 项 `Leading / Deposited / Others / Closed`、时间窗下拉（官方 `24h / 7D / 30D / All-time`，我方 `7D / 30D / All-time` 无 24h；两站缺省都是 `30D`）、搜索 `Search by vault address, name or leader...`、分页（官方 `Rows per page` 10 / 25 / 50，我方 5 / 10 / 25 / 50）（预检 1 2026-10-09 实测）
- 面型：目录面（覆盖 × 投影 × 落点）+ 排序 / 搜索 / 筛选参数轴
- 历轮票：167、170、174、569；本轮 SIGLA-1295~1299（+ comment 1255）
- 状态：2026-10-09-vaults 已审（SIGLA-1295~1299；覆盖 22/24，读线只读）
- 上轮挂账：
  - L16 Create Vault 弹窗内部：已由 2026-10-09-vaults-create 审（SIGLA-1339~1341）
  - L17 Your Deposit 有值样本：2026-10-09-vaults-transfer A08 官方存 10 USDC 后两站 `$10.00` 相同、两站都未置顶（官方同页偶读 `$0.00`）；已 comment 1298 反证「存款 vault 置顶」。Deposited filter 下的排序未测
  - L18 我方偶发首载骨架停留 ≥18s（脚本首跳约 3 次，开 Network 的 12 次未复现），存疑，随 SIGLA-1299 排查
- 线索：wire = `https://stats-data.hyperliquid.xyz/Testnet/vaults`（2026-10-09：1878 条 = normal open 1501 / closed 369 / child 7 / parent 1）；两站 User Vaults 默认 `1-10 of 1500`（= normal open − Liquidator），勾 Closed 1869；TVL 口径 = 去 child、含 closed。官方把有存款的 vault 钉在 User 表首行（Deposited 组）。官方 LS：`hyperliquid.time_range` / `hyperliquid.table_ordering`.vaults / `vault-main-display-*`；我方 `sigla.vaults.performance-range.v1`。我方更优不报：搜索后页码重置与 trim、stats-data 失败态 Retry（官方 `$0` 假零）、740 保留表头排序条。Snapshot 排序语义是 SIGLA-170 裁决。官方 Number Formatting 在地球菜单。官方在未 Enable Trading 时页头按钮会短暂显示 `Establish Connection`

#### `[Vaults/详情]` Vault 详情页头部、页内 tab 与图表
- 入口：`/vaults/<addr>` 顶部卡片 + 页内 tab + 图表 · 官方卡片 `TVL / Past Month Return / APR / Your Deposits / All-time Earned`，页内 tab `About / Vault Performance / Your Performance`（About 是 tab），图表 `Account Value / PNL` × `24h / 7D / 30D / All-time`（缺省 30D）；我方卡片 `APR / TVL / Capacity / Depositors` + `Your Position`（Vault equity / Unrealized PnL / Deposited / All-time PnL），页内 tab 只有 `Vault Performance / Your Performance`（About 为常驻静态区块），图表 `PnL / Value` × `24h / 7D / 30D / All`
- 面型：自绘图表（视觉编码通道）+ 参数轴（指标 × 时间窗 × 页内 tab）
- 历轮票：172、173、174、568（range 回落）、569、991（深链冷启动 TVL）；本轮 SIGLA-1300~1303（+ comment 1255）
- 状态：2026-10-09-vaults 已审（SIGLA-1300~1303；覆盖 23/26，读线只读）
- 上轮挂账：
  - D16 closed vault（wire `isClosed=true` 但 `allowDeposits=true`）：我方禁用 Deposit、官方入口可点，HL 是否真拒存款需写线实签判定（我方预拦是否为偏离）
  - D18 Deposit 可用额：已由 `[Vaults/存取]` 定性 → SIGLA-1336
  - D19 range 稀疏 / 缺档回落（SIGLA-568）：testnet wire 1878 条四档都 ≥11 点，无样本
- 线索：设计稿 `https://github.com/berthlab/berth/blob/design-legacy-final/docs/design-system/Berth/pc/vault-detail.jsx`（2026-10-06）与官方同构（头部 4 卡、About tab、Account Value / PNL、带 Y 轴阶梯线 + hover、component strategies、Max Drawdown），我方偏离的是稿与官方两边，不适用 ADR-0061「稿口径不报」。图表数据窗口两站都对 wire `vaultDetails.portfolio`（8 组合点数与首末值一致）。官方 Past Month Return = `round(apr×100)`；官方未存款显示 ASCII `-`（SIGLA-173 票面的 en dash 有误），我方 em dash 已裁决。我方更优不报：not-found 空态（官方空白 + 误导性 `Rate limited` toast）、vaultDetails 失败态 Retry（官方空白）。官方 740 下 TVL 显示 `10k`、负零 `-0%` 是官方自身瑕疵。样本：HLP `0xa15099a3…b0a0`、HighVoltage `0xdb829b59…7f5d`（无仓）、Crazy Franck `0x49d05977…0e18`（0x7FEA 有 dust 存款、有仓有单）、child `0x4fbe634d…b88d`、closed `0x6b005a40…ffe6`

#### `[Vaults/存取]` Deposit / Withdraw
- 入口：我方详情页**内联表单**（Deposit amount + MAX + Available / Est. APR / Lockup / Leader commission + Deposit 按钮，Withdraw 同区切换）· 官方详情页顶部 `Deposit` / `Withdraw` 按钮开**弹窗**（Deposit：标题 + `Deposit funds to <name>. The deposit lock-up period is <N> days.` + `Amount` + `MAX: x USDC` + 提交；740 为底部抽屉）
- 面型：状态轴（余额不足 / 锁定期内 / 小额 / closed / child / leader 与普通存款人）+ 提交层三件套 + 输入框通用轴
- 历轮票：页级 166、983、1328（入口弹窗）、1255（Hide Balances）、1259（mobile 锁定期，已 comment web 事实）；本轮 SIGLA-1335~1338（+ comment 1259 / 1298 / 1328）
- 状态：2026-10-09-vaults-transfer 已审（SIGLA-1335~1338；覆盖 20/24）
- 上轮挂账：
  - A07 / A11 / A16 我方真提交：web 外部钱包 vaultTransfer 签名恒失败（SIGLA-1335），我方 toast / pending / 锁定期预检 / HL 拒单映射全未测——外部钱包登录已删（SIGLA-1706），改用扫码配对档（手机签）重跑这几格
  - A13 closed vault（isClosed=true, allowDeposits=true）HL 是否真拒存款：官方 1 USDC 被 5 USDC 下限预拦，需 ≥5 USDC 实签终审（我方禁用是否为偏离）
  - A15 leader 侧（≥5% 不可提取）：本账户 `userRole=user`、无 led vault，无样本
  - A19 未登录官方侧：不得断登录
- 线索：官方 Deposit < 5 USDC 客户端 toast `Minimum deposit is 5 USDC.`；官方提交钮恒可点，空 / 0 / 超额点击静默。官方存取走 agent 签名（无钱包弹窗），toast `Deposit pending` → `Deposited into vault`（≈5s）、`Withdrawal pending` → `Withdrew from vault`；全取 wire `usd:0`。**testnet 实际锁定约 20s**（`vaultDetails.followerState.lockupUntil` = 入账 +20s，UI 仍写 1 day），测锁定态要在存后 20s 内操作；官方锁定期弹窗内文案 `Withdrawals are disabled for a lockup period after each of your deposits. You can withdraw after <本地时间>.`。样本：HighVoltage `0xdb829b591f4a12b38425a69d1d05b41d84d77f5d`（user vault）、closed aaaaaab `0x6b005a40a9265f921116ffc1f4af0fb435abffe6`、child HLP Liquidator 2 `0x4fbe634d3328b1d56f105b887ed25dcb2c71b88d`。SIGLA-1328 票面的红底风险声明本轮两弹窗 innerText 未采到（存疑，已 comment）

#### `[Vaults/创建]` Create Vault 弹窗
- 入口：`/vaults` 的 Create Vault 按钮 · 官方弹窗 `Create Your Own Vault`（Name ≤50 / Description ≤250 即时提示、Deposit Amount、Available balance、leader `greater than 5%`、`Leaders receive a 10% profit share.`、10,000 USDC 不退红字、单钮 `Create Vault` 恒可点、✕ / 遮罩关、Esc 不关、740 底部抽屉）· 我方 AlertDialog（Cancel + Create Vault，键入即时下限 / 余额文案，无 ✕、遮罩不关、Esc 关）；我方未登录点击**会开弹窗**（Available `--`，2026-10-09 复测，旧记录「无弹窗」作废）
- 面型：状态轴（未登录 / 余额不足 / 合法输入）× 输入框通用轴；**永不提交**（官方创建费 10,000 USDC 不退）
- 历轮票：169；本轮 SIGLA-1339~1341（+ comment 1336）
- 状态：2026-10-09-vaults-create 已审（SIGLA-1339~1341；覆盖 13/15）
- 上轮挂账：
  - C09 / 官方提交期校验（下限、余额、名称必填）：官方按钮恒可点，点即可能真创建，不可测；需 ≥10,100 USDC 账户 + 大佬在场一次性实签（同 SIGLA-1339 spike）
  - C12 官方未登录侧：不得断登录
- 线索：我方 `CreateVaultDialog.tsx` `handleSubmit` 只 preventDefault（SIGLA-1339）；创建 action 未见于 exchange-endpoint 文档，需 bundle 反解

### Staking（`/staking` · 官方 `/staking` + `/staking/validatorPerformance`）
- 页级历轮票：SIGLA-406、412、789、1011、1014、1017、1052；2026-10-09-staking 轮 SIGLA-1323~1327（验证人）、1329~1332（记录）；2026-10-09-staking-actions 轮 SIGLA-1370~1374（动作）、1375（Link）
- 页级状态：2026-10-09 五子面已审（验证人 / 记录 / 余额 / 动作 / Link；SIGLA-1323~1332、1370~1375）
- 页级线索：质押相关动作由 master 钱包直接签名，不应挂 Enable Trading 门；取整方向逐项不同（详见 ADR-0107）；`N/A` 是跨行派生，不是缺数据。两站页内 tab 同为 `Validator Performance / Staking Reward History / Staking Action History`

#### `[Staking/验证人]` 验证人表
- 入口：两站 `/staking` 的 `Validator Performance` 页签（时间窗 `24h / 7D / 30D`）· 官方列头 `Name / Description / Stake / Your Stake / Uptime / Est. APR / Status / Commission`，表尾 `View All` 进独立页 `/staking/validatorPerformance`（同列、分页 25）；我方已是同 8 列（含 `Your Stake`，预检 1 2026-10-09 实测），分页 10 / 25 / 50 / 100，仍无 View All，`/staking/validatorPerformance` 回退 `/trade/ETH`
- 面型：目录面 + 参数轴（24h / 7D / 30D 窗口 × 排序）
- 状态：2026-10-09-staking 已审（SIGLA-1323~1327；覆盖 26/27 + V26 我方侧并入记录面 runner；读线只读）
- 上轮挂账：
  - V26 未登录态官方对侧：读线禁断官方登录无对照；我方未登录时验证人表照显，但 `Your Stake` 列整列消失、`Unstake` 按钮消失（已登录时该列显示 `-`）
  - V23 官方「请求挂起」模式：冷缓存下 reload 前 `REACT_QUERY_OFFLINE_CACHE` 被重写、未发请求，只测了 500 模式
  - V11 / V12 舍入方向：wire 无「第三位小数恰为 5」样本，两站 250 行全一致但方向未判
  - 存疑：Number Formatting `1.234,56` 下官方 Staking 页百分比（Uptime / APR / Commission）不本地化，官方 Portfolio 百分比却本地化（SIGLA-1271）；我方全站跟随，未开票
- 线索：官方排序 LS `hyperliquid.table_ordering.stakingValidatorPerformanceV2`（与交易页表格共用 key，出厂无子键）；官方 query 缓存 LS `REACT_QUERY_OFFLINE_CACHE`，reload 不再请求 validatorSummaries；官方 Est. APR tooltip 不带 `role=tooltip`，按文本或截图读；当前 testnet 三档 nSamples 全体齐位，没有 N/A 样本

#### `[Staking/余额]` Staking Balance + Rewards
- 入口：两站同卡片 `Total Staked / Your Stake` + `Staking Balance`（Available to Transfer to Staking Balance / Available to Stake / Total Staked / Pending Transfers to Spot Balance）
- 面型：状态轴（无质押 / 有质押 / 解押排队中）
- 历轮票：本轮无新票（同 SIGLA-1280 Hide Balances）
- 状态：2026-10-09-staking-balance 已审（新票 0；覆盖 15 格：实测 14 + 部分实测 1；与 `[Staking/动作]` 共用 runner，状态由写路径驱动）
- 上轮挂账：
  - B14 未登录官方对侧：不断官方登录；我方未登录时 Transfer / Stake 置灰、Unstake 消失
  - B08 结算后首读两站各自滞后（官方 Available to Stake 留旧值、我方 Pending 留旧值，≤15s 自愈）：陈旧窗口长度未测，存疑
  - 存疑：Number Formatting `1.234,56` 下官方 Staking 卡片不本地化、我方本地化（同 SIGLA-1271 / [Staking/验证人] 挂账）
- 线索：两站取整同 ADR-0107（头部 floor、四行 8 位）；Pending 行仅它有 tooltip（两站同文案）；失败态两站都落 `0.00000000`，官方未清 `REACT_QUERY_OFFLINE_CACHE` 时回放旧值

#### `[Staking/动作]` 质押 / 解押 / 划转弹窗
- 入口：两站按钮行 `Spot ⇄ Staking Balance Transfer` / `Stake` · 官方弹窗：Transfer →「Transfer HYPE」（`Spot Balance ⇄ Staking Balance` 方向切换 + Amount MAX + 三行余额 + Transfer）；Stake →「Stake」（`Select a Validator` + Amount MAX + Available to Stake / Total Staked + `The staking lockup period is 1 day.` + Stake；弹窗渲染约 1.5s，等足再读）。两站按钮行都另有独立 `Unstake`（官方弹窗：validator 下拉 + Amount + MAX + `Unstake`；我方弹窗「Choose a validator and amount to undelegate.」：Select a Validator / Amount / MAX / Available to Unstake / `Unstake`）。官方 Transfer HYPE 弹窗带 7 天锁定提示；官方点验证人行打开**预选该验证人的 Stake 弹窗**；官方 Stake 弹窗内无 Stake / Unstake 切换，也无独立的委托转移（redelegate）入口（2026-10-10 预检 1 补测，官方 agent 就绪态）
- 面型：行动作矩阵 + 提交层三件套
- 历轮票：412（四条写路径的 testnet QA）；本轮 SIGLA-1370~1374
- 状态：2026-10-09-staking-actions 已审（SIGLA-1370~1374；覆盖 30 格：实测 28 + 部分实测 1 + 有据未实测 1；四条写路径两站真签各 1 笔，全部 /info 回读）
- 上轮挂账：
  - A12b 官方 OFFLINE（jailed）验证人可否选中并提交：官方首次 pick 未命中，未复测（我方可选、Stake 钮可用）
  - A27 未登录官方对侧：不断官方登录
  - 点验证人行打开预选该验证人的 Stake 弹窗（官方有，预检 1 补测）：本轮未成格
  - SIGLA-1370 成功关闭不复位：只有代码证据 + 误签时序，修复后实测「成功 → 重开」路径
- 线索：签名都是 master 钱包（MetaMask，runner 看不到），每批写动作都要停下请人签；两站同站两个动作串行（官方签名中弹窗锁定）。官方签名中按钮 `Confirm in Wallet`、成功/拒签都静默关窗无 toast；我方 `Submitting…` → 成功 toast、失败保留弹窗。我方 typed data domain.chainId 421614（signatureChainId 0x66eee）、官方 998（取钱包当前链），MetaMask 均签成功，不报。testnet 委托锁定 120s、提取约 5 分钟结算；官方 Action History 新行滞后 2~3 分钟。我方 Esc 关弹窗、官方不关（不报）；我方锁定期有说明 + disabled（不报）

#### `[Staking/Link]` Link Staking
- 入口：两站 Portfolio 按钮行 `Link Staking`（官方弹窗「Link Trading and Staking Accounts」）；Staking 页本身无该入口
- 面型：状态轴（未链接 / 已链接）+ 提交层
- 历轮票：1011、1014、1017；本轮 SIGLA-1375（L10 并入 1374）
- 状态：2026-10-09-staking-link 已审（SIGLA-1375；覆盖 16 格：实测 14 + 部分实测 1 + 有据未实测 1；永不真签，提交层用拒签钩子）
- 线索：测试用的一次性地址已经永久链接，要造「未链接」态得换一个地址。0x7FEA 未链接；已链接 / requested 态用 `Fetch.fulfillRequest` 改写 `/info userFees.stakingLink` 可造（官方也拦得住，但要先删官方 `REACT_QUERY_OFFLINE_CACHE` 防回放）。官方无 requested 态呈现、无自链客户端拦截、校验只靠 Confirm 暗态；我方 Status 行 / 复选框 / 自链拦截 / 拒签 toast 属 SIGLA-1014 刻意口径
- 上轮挂账：
  - L16 HL 拒单码（staking 侧未质押 / 自链 / 已链接再链）：链接永久，永不真签；需新一次性地址对 + 大佬在场
  - L15 未登录官方对侧：不断官方登录（我方 Link Staking 置灰 + 文案）

### Earn（`/earn` · 官方顶栏一级 `/earn`）
- 页级历轮票：SIGLA-304~308、995~1004、1046
- 页级状态：已审（首轮），995 系已按 ADR-0163 重做
- 页级线索：频率限制 `Too many operations`（约 60 秒恢复；2026-10-10-earn-writes 实测 2.5s / 2.75s / 9s 间隔的不同 op 与同 op 都被接受、未触发，触发条件未知）；HL `<$1` 真实拒因（supply 后余额 <$1 与 repay 残债落 (0,$1) 同一条）= `Borrow/Lend error: Minimum amount supplied is $1`，官方渲染 `Error performing <op> action: <原文>` + 关窗，我方映射 `Each Earn balance must be at least $1 or fully closed.` + 保留弹窗（`borrowLendCommandError.ts` + SIGLA-1004 AC，已裁决不报）；`borrowLend` 传 null 表示到上限；精度 = weiDecimals；PM 账户的 Repay 走卖币（SIGLA-1003）。两站按钮行 `Supply / Withdraw / Borrow / Repay`、卡片 `Your Health Factor / Your Total Supplied / Your Total Borrowed`、页内 tab `Supply and Borrow / Interest / Earn Action History` 一致

#### `[Earn/列表]` 资产列表
- 入口：`Supply and Borrow` 页签两表 · 两站列头同：Supply `Asset / LTV / APY / Oracle Price / Liquidation Price / Your Supplied / Your Interest Earned / Total Supplied / Action`；Borrow 去 `Liquidation Price`、改 `Your Borrowed / Your Interest Owed / Total Borrowed`
- 面型：目录面（覆盖 × 投影 × 落点）
- 历轮票：998；本轮 SIGLA-1342~1344
- 状态：2026-10-09-earn-list 已审（SIGLA-1342~1344；覆盖 34/35）
- 上轮挂账：
  - E01 官方未登录态下两表 / 页头卡形态（读线禁断开官方钱包）——并入 `[登录]` 人工专项；我方未登录已测：两表仍列 reserve，`Your *` / Liquidation Price / 三卡 `--`，按钮全 disabled
  - 有借款态下的 Liquidation Price、Your Borrowed / Interest Owed 逐值与 Health Factor 卡（本轮账户无债，只测到 `N/A` / `0.00` / `--`）——随 `[Earn/借贷]` 写线造债时一并对读
- 线索：两表行集合 = `allBorrowLendReserveStates`（Supply 全 reserve、Borrow 只 ltv=0），默认 Asset 字母升序；数值格式两站逐字一致（Total 截断、APY / Oracle 四舍五入、Number Formatting 跟随）；两站约 10s 轮询 reserve + userState。我方列头排序按钮只占文字宽度，用单元格中心坐标点会落空造出「点了没反应」，要用 `button[aria-label="Sort by …"]`。我方置灰按钮 tooltip 是 Radix，hover ≥0.7s 才出。失败 / 加载态官方整页空白、我方有错误态 + Retry，我方更好，不报

#### `[Earn/供应]` Supply / Withdraw
- 入口：顶部按钮或行内 `Supply` · 官方弹窗「Supply to Earn」（Amount + MAX + 资产下拉 + 提交）；官方账户零供应时 Withdraw 点击无弹窗（预检 1 有据未测）；2026-10-09-earn-list 落点格观察：我方 Supply / Withdraw 弹窗多一行说明句 `Select an asset and amount to supply to Earn.` / `…withdraw from Earn.`（官方无），待本面核
- 面型：状态轴 × 提交层三件套
- 历轮票：999；本轮 SIGLA-1376~1379
- 状态：2026-10-09-earn-supply 已审（SIGLA-1376~1379；31 格全列；**真写被 auto-mode 分类器拒，E14~E19 降级为拦截抓载荷**）。2026-10-10 大佬收窄为「核心功能审，UI 未审」，其中 1376 / 1378 / 1379 为收窄前所开（UI 类），1377 属数值类。**2026-10-10-earn-writes 写路径补实测已审**（人工专项真提交；无新票，证据 comment SIGLA-1007；Supply / Withdraw Quote + Collateral + MAX 两站各一笔全 =，<$1 真实拒因已取）
- 上轮挂账：
  - E22 `Too many operations` 真实原文：2.5s~9s 间隔未触发，需更密（<1s 同 op 连发）或查文档触发条件
  - E29 PM 分叉（账户 unifiedAccount，禁切共享账户）：只有官方 bundle 片段（`supply.disabled.when.pm.explanation`）+ 我方 `earnActionReason.ts` 对读
- 线索：官方 Confirm 在金额 `0` / `0.0` 会发 `amount:null`（= MAX），测时必须在拦截下点；给 `/earn` 页包 eip6963 provider.request 会让两站钱包掉连；我方 Esc 能关弹窗而官方不能（我方更好，不报）；`1.234,56` 下输入解析不随格式属 ADR-0168 §4，不报；真实写在本 session 被分类器拒时，用 Fetch 域暂停 `/exchange` + 页内 hook 只抓载荷（工具 `.scratch/parity-audit/2026-10-09-earn-supply/tools/wb.mjs`）

#### `[Earn/借贷]` Borrow / Repay
- 入口：顶部 `Borrow` / `Repay` · 官方零供应时 Borrow hover 提示 `Supply a supported collateral asset to borrow.`、不开弹窗；要先 Supply 抵押才能取弹窗字段
- 面型：状态轴（Unified / PM × 无债 / 有债 / 接近上限）× 提交层三件套
- 历轮票：1000、1003、1004、1007
- 状态：2026-10-09-earn-borrow 已审（核心功能审，UI 未审；无新票；约 10 格实测，余按收窄不测；**全程无真实写，Fetch 伪造 `borrowLendUserState` 造抵押 / 有债态**）。**2026-10-10-earn-writes 写路径补实测已审**（真提交 Borrow ×3 / partial Repay / MAX Repay ×2 / 残债拒因；无新票，证据 comment SIGLA-1007；HF / 清算价 / Max Borrow 真实有债态两站同帧同值）
- 上轮挂账：
  - 频率限制 `Too many operations` 原文未触发（同 `[Earn/供应]` E22）；超 Max Borrow 两站客户端拦、未发给 HL
  - B18 Spot < borrowed 时 Repay MAX 的分支未测（不改 spot）
  - 收窄未测：落点 / tooltip（B01~B05）、输入框、Trade 页 Repay 入口（B24）、PM 分叉（B29，只读源码 + bundle）、mainnet 借款闸（B30）、窄屏
  - 观察：PURR 清算价位数 `$0.40000`（官方 5 位）vs `$0.4`，值同；有债且 `healthFactor` null：官方 `0.00%`、我方 `--`（ADR-0165 §6 已裁决）
- 线索：伪造态口径：两站同一份 `borrowLendUserState` 伪造体（coll / debt / debtHF / purrDebt / multi），Max Borrow 14.0582（HYPE 0.5 抵押）两站一致且与 bundle 公式手算一致；两站 Borrow / Repay 载荷 `action` 字段逐字同（`{"type":"borrowLend","operation":"borrow|repay","token":…,"amount":…}`），MAX 均发 `null`；官方手输 ≥ Total Borrowed 发 exact、我方发 `null`（ADR-0165 A3）
- 线索：PM 账户下官方 Supply / Withdraw / Borrow / Repay 可点并弹说明小窗（如 `Manual supplying and withdrawing is disabled`、`Borrowing is automated in Portfolio Margin mode.`、`You have no borrows to repay.`），预检时我方是无说明的 disabled 按钮——`[Earn/供应]` 同样适用。unified 账户（2026-10-09 预检 1，Earn 有 10 USDC supply、无债）：官方 Supply / Withdraw 开资金弹窗，Repay 点击弹提示 `You have no borrows to repay.`；Borrow 置灰，hover 提示 `Supply a supported collateral asset to borrow.`、点击无弹窗（2026-10-10 补测：Earn 有 10 USDC supply 时仍是这条提示）；我方 Borrow / Repay disabled 且无提示。2026-10-09-earn-list 复测：**表格行内**两站 Borrow / Repay 置灰 tooltip 逐字相同（`Supply a supported collateral asset to borrow.` / `You have no borrows to repay.`），「无提示」不复现；**页头**官方 Borrow / Repay 暗色可点、我方 disabled（hover Borrow 有 tooltip、Repay 未抓到），待本面核

#### `[Earn/记录]` Interest + Action History
- 入口：`Interest` 页签（两站列头 `Time / Asset / Paid / Earned`）+ `Earn Action History` 页签（两站列头 `Time / Status / Action / Source / Destination / Account Value Change / Fee`；导出按钮官方 `Export as CSV`、我方 `Export CSV`）
- 面型：表格参数轴 + 自绘图表
- 历轮票：1001、1002；本轮 SIGLA-1380
- 状态：2026-10-09-earn-records 已审（核心数据审，UI 未审；SIGLA-1380；覆盖 8 格，余按收窄不测）
- 上轮挂账：
  - R13 新 ledger 帧到达后的行更新与延迟：2026-10-10-earn-writes 真写 19 笔，wire / 官方 / 我方新增行三方 19 = 19 = 19 逐列同（我方进 tab 才订阅、离开退订，无并行订阅）；「停在 tab 上新行即时出现」的时延与债务 Paid 新 Interest 行（债务未跨整点）仍未测
  - 收窄未测：R06 R07 R08 R10~R12 R14~R17 R19（时间格式 / 排序 / 分页 / 图表 / 空 · 加载 · 失败态 / 窄屏 / 链接 / 与 Portfolio D&W 同源）
  - 观察：表格 Time 格式两站不同（dd/mm vs mm/dd）、同刻 USDC / TZERO 两行 tie 顺序相反
- 线索：wire 基线（2026-10-10）`userBorrowLendInterest` 311 条（USDC 309 + TZERO 2），`userNonFundingLedgerUpdates` 195 条其中 borrowLend 46（supply 15 / withdraw 14 / repay 10 / borrow 7），两站 Interest 311、Action 46 与 wire 三方一致；官方 CSV 把 1e-7 写成 `1e-7`、我方 `0.0000001`（ADR 规范化，不报）；给我方页预注入 fetch + WS hook 会让 Earn 页恒显示 `Supply assets are unavailable`（hook 干扰，不计差异）

### `[Leaderboard]` Leaderboard
- 入口：`/leaderboard` · 官方同。两站列头 `Rank / Trader / Account Value / PNL (All-time) / ROI (All-time) / Volume (All-time)`，时间窗两站同 `24h / 7D / 30D / All-time`（缺省官方 `30D`、我方 `All-time`，预检 1 2026-10-09 实测），搜索 `Search by wallet address...`，分页两站都可改档（官方 `Rows per page` 5 / 10 / 25 / 50，缺省 10，2026-10-10 预检 1 补测）
- 面型：目录面
- 历轮票：SIGLA-309~315、1056（mobile）；本轮 SIGLA-1347~1351
- 状态：2026-10-09-leaderboard 已审（SIGLA-1347~1351；覆盖 47/47，其中有据未实测 P13 / X06 / X08 官方实页）
- 上轮挂账：
  - P13 自己地址的高亮 / 置顶：登录地址 0x7FEA…d824 不在 wire 榜内，读线造不出榜内样本；需换一个在榜地址登录（人工专项时顺带）
  - X06 未登录态：读线与写线共用同 origin LS，不能删登录 key；下轮无并行写线时用 browser-pitfalls 快照写回法补
  - X08 mainnet 官方实页被 geo 拦截（restricted jurisdiction，`1-0 of 0`）；`prize` 列本轮只凭官方 mainnet chunk（无 `prize`）+ mainnet wire（prize 全 0）判无
  - P07 舍入平局：wire 无恰好 x.xx5000 的样本，只证了「第 3 位为 5 且后有非零位」两站一致
- 线索：官方榜单 = wire 减排除集（stats-data `/Testnet/vaults` 的 HLP 族 + 常量系统地址 + treasury，SIGLA-1347）；官方搜索 = 地址 / displayName 小写包含匹配（SIGLA-1348）；官方窗口 LS `hyperliquid.time_range`、排序 `hyperliquid.table_ordering.leaderboard`、rows per page 不持久化；官方切排序 / 窗 / 搜索不重置页索引（最后一页搜索会落 `26351-1 of 1` 空页，官方缺陷，我方重置不报）；点行官方同 tab 进站内 `/explorer/address/`，我方新 tab 外跳官方 explorer（SIGLA-314 取舍，不报）；失败态官方恒 `1-0 of 0` 无 Retry，我方有错误态 + Retry（我方更好，不报）

### `[Referrals]` Referrals
- 入口：我方无路由（`/referrals` 被兜底重定向到交易页）· 官方顶栏一级 `/referrals`：`Enter Code` 弹窗（输入框 + `You cannot enter a code after >$10,000 in volume.` + 提交；QA 地址 14d volume 约 $33.3k，2026-10-10 补测弹窗**无输入框**，只有说明 + `Enter` 钮，疑为超限态）、`Create Code` 弹窗（输入框 + `This referral code is permanent and unique to you. Choose wisely.` + `Create` + 10% 返佣 / 4% 折扣说明）
- 面型：行动作矩阵（Enter Code / Create Code / Claim Rewards × 弹窗字段与校验）+ 表格参数轴（Referrals 页签列头 `Address / Date Joined / Total Volume / Fees Paid / Your Rewards`；Legacy Reward History 页签列头 `Date / Your Volume / Your Referral Volume / Total Rewards Earned`）
- 历轮票：SIGLA-1364（整面缺失 Feature）；相关 SIGLA-1158（referral 折扣内核投影）
- 状态：2026-10-09-referrals 已审（轻量盘点，SIGLA-1364；我方整面缺失，官方功能点 + wire 已枚举，无否决裁决）
- 上轮挂账：Enter Code 可输入态与校验文案（需 volume<$10k 且未绑定的地址）；Create Code 服务端校验文案（重复 / 非法，需提交）；referrerState=ready / needToTrade 两态页面；Referrals 表真实行与分页大小（本账户无下线）
- 线索：Enter Code（设置推荐人，官方说明 >$10,000 volume 后不可输入）与 Create Code（永久唯一）都是不可逆写动作，共享账户上**只点到提交前**；Claim Rewards 只读不点。与 builder code 收入模型相关，缺失票归 ready-for-human。2026-10-09 盘点：wire：`/info referral`（stage ∈ needToCreateCode / needToTrade / ready）；写 `setReferrer` / `registerReferrer` / `claimRewards` 均 L1 agent 签；官方另有 `/join/<code>` 深链（登录后自动 setReferrer）。

### Outcomes（列表 `/outcomes` · 官方同；卡片落点两站都是交易页 `/trade/<deployer>:<slug>`，没有 `/outcomes/<slug>` 详情路由）
- 页级历轮票：SIGLA-276~284、564、405（放出 HL outcome 面）、966、969~978、1182；SIGLA-11 隐藏入口（Done，已被 405 推翻）
- 页级线索：预检 1（2026-10-06）实测我方顶栏一级有 Outcomes，入口已放出，照常审，不再先问。2026-10-09 起拆成 `[Outcomes/列表]` + `[Outcomes/交易]`（后者在本批次末尾）；`[Outcomes]` 单段前缀的历轮票（276~284、1182）是两子面共用的去重基线

#### `[Outcomes/列表]` Outcomes 浏览页
- 入口：两站 `/outcomes`：分类 chips `All / Crypto / Economics / Tradfi / Sports / Deployer`、搜索框 `Search`、卡片网格（无视图切换、无排序控件、无底部账户表格）。官方 ≤约 1000px（960 起）切单列移动 feed，点卡进 `/outcomes/<slug>` 详情路由（「没有详情路由」只在桌面宽度成立）
- 面型：目录面（覆盖 × 投影 × 落点）
- 历轮票：SIGLA-1353~1362（2026-10-09-outcomes-list）；comment 进 1343（顶栏溢出新路径）/ 1153 / 1196
- 状态：2026-10-09-outcomes-list 已审（SIGLA-1353~1362；覆盖 44/44）
- 上轮挂账：多结果卡缺概率行沉底显 `—`（两站无样本）；倍数 tie 舍入（无自然样本）；markPx 为 0 / 缺失时官方 `--` + `100.00x` vs 我方 `—`（仅源码，见 1353）；卡片链接原生 ⌘ / 中键新标签（CDP 合成点击不触发）；WS 失败态（只拦过 REST）；Recurring 到期瞬间两站下架时序；已登录态 768/820 顶栏溢出（只测了未登录）
- 线索：卡片数据源官方 = REST `outcomeMeta` + WS `fastAssetCtxs`（概率 / 倍数取 side coin `markPx`，24h 量取 side 0 `dayNtlVlm`）；搜索命中面在官方 bundle `Ve()` / `Be(m(spec))`。列表与账户无关，X 类与搜索 / 视口格可在独立 headless Playwright 里测（零登录、不碰 ego profile）。官方整张卡可点：脚本点空白聚焦会误入交易页，空白点左外边距

### `[Sub-Accounts]` 子账户
- 入口：我方无路由（被兜底重定向到交易页）· 官方 More ▸ `/subAccounts`
- 面型：行动作矩阵（Create Sub-Account 弹窗 Name + Cancel / Confirm；Master Account / Sub-Accounts 两表 Name / Address / Perps Account Equity / Spot Account Equity / Action，行内 `Trade` 切换交易身份）
- 历轮票：SIGLA-1366（整面缺失 Feature）
- 状态：2026-10-09-sub-accounts 已审（轻量盘点，SIGLA-1366；我方整面缺失）
- 上轮挂账：子账户行 / Transfer 弹窗 / Rename 弹窗 / Trade 切身份后页面（QA 地址无子账户，创建不可逆且需 $100k volume，仅 bundle）；创建门槛服务端文案；Create Confirm 17 字符时 disabled 实测
- 线索：创建子账户不可删，共享账户上**只点到 Confirm 前**；行内 `Trade` 会把官方站切到子账户身份，测完必须切回 master 并回读顶栏地址。创建门槛、子账户签名与划转规则先查官方文档再列格。2026-10-09 盘点：wire：`/info subAccounts2`（官方前端用，非文档 `subAccounts`）；`createSubAccount` / `subAccountModify` 为 L1 agent 签；主↔子划转为 `sendAsset` + `fromSubAccount`（master user-signed）。我方 Portfolio Send 的 `Account` 为静态 `Trading Account`，无子账户目标。

### `[Multi-Sig]` 多签
- 入口：我方无路由 · 官方 More ▸ `/multiSig`：`Sign for Multi-Sig User` 输入 + `Update`；`Role: Normal User | Multi-Sig User`；`Docs` 链接 + 折叠 `Convert to Multi-Sig User`（展开：说明「Add a maximum of 10 authorized users…」、`Authorized User 1` + `Add User`、`Multi-Sig Threshold`、提交 `Convert to Multi-Sig User`，预检 1 2026-10-09 实测）
- 面型：状态轴（Role: Normal User / 已转多签 / 代签他人）× 输入框通用轴
- 历轮票：SIGLA-1367（整面缺失 Feature）
- 状态：2026-10-09-multi-sig 已审（轻量盘点，SIGLA-1367；我方整面缺失）
- 上轮挂账：`Update` 真实响应与 toast（bundle 判为只读 `/info userToMultiSigSigners` 查询，下轮可点）；Multi-Sig User 角色高亮态与目标多签用户下 6 页签（testnet 无现成多签账户）；Convert 空表单 disabled 实测；`convertToNormal` 最终 /exchange 形态
- 线索：Convert 会把共享测试账户改成多签，**永不提交**；Update（代签身份）也只点到提交前。2026-10-09 盘点：`Role` 卡是状态指示器非选择器；≤740px 官方整页 `Multi-sig UI is not available on mobile devices.`；Docs 文案写 click "Submit." 但按钮为 `Update`（官方自身不一致）。全部写动作 master user-signed。

### `[Points]` 积分
- 入口：我方无路由 · 官方 More ▸ `/points`：`Learn more` 链接 + 三卡 `Total Points / Rank / League` + 表（`Week` / `Points` / `Referred Volume` 三列可排序列头，Week 非下拉）+ 右侧分享卡（`My total points on Hyperliquid` + `Save Image`）
- 面型：表格参数轴 + 摘要卡 + 分享卡 Save Image
- 历轮票：SIGLA-1365（整面缺失 Feature）
- 状态：2026-10-09-points 已审（轻量盘点，SIGLA-1365；我方整面缺失）
- 上轮挂账：Sigla agent 签 `userPoints` 能否取到数据（需 agent 私钥，读线不碰；SIGLA-1365 首个 spike）；有数据账户的表行 / League 分档 / sybil 文案（testnet 无积分，mostRecentDistributionStartDate=2030-01-01 占位）；Save Image 产物
- 线索：先从官方 bundle / 网络面板确认积分数据来自哪个接口、第三方客户端能否取到；取不到则缺失票写明数据源约束，归 ready-for-human。2026-10-09 盘点：数据源 = 同 HL host `/info {type:"userPoints",user,timestamp,signature}`，读请求需 agent EIP-712 签名、文档未收录；从 sigla 页面 fetch 两 host CORS 可读。`Week` 是可排序列头，不是下拉。

### `[资金费率对比]` Funding Comparison
- 入口：我方无路由 · 官方 More ▸ `/fundingComparison`：副标题 `Funding rate differences across exchanges.`、搜索 `Search by market`、周期下拉 `Hourly / 8 Hours / Day / Week / Year`（缺省 `8 Hours`）、列头 `Market / Hyperliquid OI / Hyperliquid / Binance / Binance-HL Arb / Bybit / Bybit-HL Arb`
- 面型：目录面（覆盖 × 投影 × 落点：每行链接 `/trade/<COIN>`）+ 参数轴（周期 × 搜索 × 排序 × 分页 25）
- 历轮票：SIGLA-1368（整面缺失 Feature）
- 状态：2026-10-09-funding-comparison 已审（轻量盘点，SIGLA-1368；我方整面缺失）
- 上轮挂账：翻页点击结果；收藏星标行为（写 LS，未点）；Arb 反向 / 为 0 两条 tooltip 字面；OI 灌入的 WS 频道
- 线索：Binance / Bybit 列是外部数据，记下官方取数接口；第三方数据源的引入归 ready-for-human。前缀不用 `[Funding Comparison]`，避免与 `[Funding/行情条]` 共用 `[Funding` 检索 token。2026-10-09 盘点：**更正**：Binance / Bybit 费率由 HL `/info predictedFundings` 内带（venue `BinPerp` / `BybitPerp` / `HlPerp` + `fundingIntervalHours`），页面无交易所域名请求，不需第三方数据源。LS `hyperliquid.funding_time_horizon` / `hyperliquid.funding_comparison_ordering`（默认 OI desc）；Rows per page 5/10/25/50 缺省 25。

### `[API Wallets]` API 钱包 · 🙋 人工专项
- 为什么单列：Remove / Authorize 会改动 Sigla 自身登录所依赖的 agent 授权（列表里就有 `sigla-agent` 行），误删即全站掉签；Authorize / Remove 都需 master 签名
- 入口：我方无独立页，`/settings` Wallet 区只显示 Agent Wallet 截断地址 · 官方 More ▸ `/API`（wallet name / wallet address 输入 + `Generate` + `Authorize API Wallet` → 确认弹窗（私钥 + `Days Valid`/MAX 180）→ `Authorize`；表 `API Wallet Name / API Wallet Address / Valid Until / Action`：行内只有 `Remove`）。Mobile QR 入口在顶栏地址旁 QR 图标，不在 /API 页
- 面型：行动作矩阵 + 提交层三件套
- 状态：2026-10-10-api-wallets 已审（SIGLA-1394 汇总票；覆盖 15/16，A13 有据未实测）
- 上轮挂账：
  - `sigla-agent` 被外部移除 / 过期后 Sigla 表现：共享账户上不得构造，归 `[登录]` 面用专用账户实测
  - Mobile QR 只读 bundle 未点击（点击会 master 签名新建 / 替换 `Mobile QR` agent，并把私钥明文编进 QR）
  - mainnet named 上限未实测（testnet 第 4 个 named 授权成功，文档写 ≤3）
- 线索：Authorize wire = `approveAgent{hyperliquidChain,signatureChainId:0x66eee,agentAddress,agentName,nonce}` + 外层 `isFrontend:true`；Days 留空时 agentName 不拼 `valid_until`，HL 默认 90 天（实测 nonce+7776000s）；Remove = 同 action + 零地址 + 原名（无名行不带名）。官方表多一行自身无名 agent `app.hyperliquid.xyz`（不在 extraAgents 回包里）。0x7FEA 基线 3 个 named：sigla-agent 0xc91b…5e74 / Mobile QR 0x588b…eb38 / sigla-spike 0x9457…f2，**只许 Remove 本轮自建行**，Remove 前回读名称+地址两次；runner 的 toast 观察器会把确认弹窗私钥打进输出，观察器先打码

### `[Builder Codes]` Builder 授权 · 🙋 人工专项
- 为什么单列：Remove / Revoke 撤掉 Sigla 的 builder fee 授权后，所有下单面都会被拦；恢复要 master 签名
- 入口：我方 `/settings` 的 Builder Fee Authorization 区（Current authorization / Default rate 5 bps / Revoke）· 官方 More ▸ `/builderCodes`（表 `Builder Address / Action: Remove`，2026-10-09 有 1 行 `0x1924...80e5`）
- 面型：行动作矩阵 + 提交层三件套
- 历轮票：2026-10-10 SIGLA-1395（汇总票）
- 状态：2026-10-10-builder-codes 已审（SIGLA-1395；覆盖 11/13，X01 / X02 有据未实测；Revoke→重授权回路实签，链上 maxBuilderFee 50→0→50）
- 上轮挂账：
  - X01 授权额 0<max<f（如 0.01%）时我方闸是否放行、HL 拒单原文——Sigla UI 只能签 0.05% / 0%，需脚本签中间额（SIGLA-1395 #2 的 spike）
  - X02 Close All 提交 wire 的 builder——共享账户有非本轮仓不能提交；有干净账户或只剩本轮仓时补测
  - 官方 `/builderCodes` Remove 实发 wire（本轮只读 bundle：`maxFeeRate "0.0000%"`，点击即签无二次确认）——不得 Remove 既有 builder，除非先 approve 一个测试 builder 再 Remove 它
- 线索：Sigla builder 0x1924b8561eef20e70ede628a296175d358be80e5 f=50，单源 `NetworkConfig.ts:88-96`，注入点 4 处（perps writer / perps repo bulk+tpsl / spot repo / outcome 仅 Sell）。不带 builder 的路径都有出处：TWAP / Trailing Stop（协议 schema 无字段）、`modify`（HL 保留原单 builder，实测改价成交仍扣 5 bps）、Outcome Buy（HIP-4 只对卖单计费）。扣费核法：userFills `builderFee/(px×sz)=0.0005`；spot 买单不出 builderFee（文档：spot 买侧不适用）。造「外部撤销」= 两个 Sigla tab，一个 Revoke、另一个不 reload 下单（陈旧快照）。官方 `/builderCodes` 只读 `/info approvedBuilders`，无费率列

### `[Vaults/表格]` Vault 详情底部表格页签（预检 1 2026-10-09 自 `[Vaults/详情]` 拆出）
- 入口：`/vaults/<addr>` 底部 · 两站同 9 页签 `Balances / Positions / Open Orders / TWAP / Trade History / Funding History / Order History / Deposits and Withdrawals / Depositors`（HLP 上 Positions 156 行、Open Orders / Depositors 100+）
- 面型：表格参数轴（页签 × 排序 × 分页 × 列投影）；只读，vault 账户状态不可写
- 历轮票：168、171、983~990、994（共用 Vaults 页级去重基线）；本轮 SIGLA-1306~1309（+ comment 1279）
- 状态：2026-10-09-vaults 已审（SIGLA-1306~1309；覆盖 24/25，读线只读；末段含 `[Vaults/列表]` L25 / `[Vaults/详情]` D27 未登录格）
- 上轮挂账：
  - T19 vault 持 spot / HIP-3：样本（HLP 7 child、Crazy Franck、HighVoltage）无 spot 余额，抽 6 个主 dex 无 HIP-3 仓，前提不成立
  - T10 Order History 的 Triggered / Rejected 行、T12 Depositors 自己地址高亮：样本无该类行
  - T16 `/info` 500 失败态：表数据全走 WS，fetch 拦截零命中，只测了 WS 断开（同 SIGLA-1086）
  - 未登录态存疑：列表 Your Deposit 显示 `$0.00`（已登录未存款为 `—`，SIGLA-173 口径倾向 `—`）、Create Vault 点击无弹窗无 toast——官方侧不得断登录态无对照
- 线索：官方普通 vault 只有 6 页签（无 Open Orders / TWAP / Order History），这三表只能在 HLP 上对拍；有仓有单普通 vault 用 Crazy Franck，TWAP 样本 MMM `0x38e1d885…fa37`，空态样本 tesahifgibz `0x921f5919…`。官方页签 / 排序 LS 与交易页共用（`hyperliquid.wide_account_table` / `table_ordering`）。已裁决不报（983~988）：HLP Liq N/A、流水不学 30 行上限、Depositors 截 100、WS 实时、9 页签、Fee / Closed PNL 4dp（726）、TWAP 空态稿口径、时间格式按 locale
- 线索：与交易页批次 C 同源组件，但取数主体是 vault 地址（Parent Vault 聚合口径见 SIGLA-983 / 990），差异和交易页同名面既有票重合时 comment 过去。拆面理由：详情页同时有自绘图表和 9 页签大表，合一张矩阵会超 60 格且只能挑一根主轴

### `[Staking/记录]` Staking Reward / Action History（预检 1 2026-10-09 新增）
- 入口：两站 `/staking` 的 `Staking Reward History`（列头 `Time / Source / Amount`）与 `Staking Action History`（列头 `Time / Action / Validator / Amount Change / Transfer Countdown`）页签 · 官方两页签另有时间窗下拉、`View All`、`Export as CSV`；我方只有 `Export CSV`，空态文案 `No staking rewards yet`
- 面型：表格参数轴（页签 × 时间窗 × 分页 × 导出）
- 历轮票：410、1052（共用 Staking 页级去重基线）；本轮 SIGLA-1329~1332（+ comment 1327）
- 状态：2026-10-09-staking 已审（SIGLA-1329~1332；覆盖 22/22；读线只读）
- 上轮挂账：
  - R20 未登录态官方对侧：读线禁断官方登录无对照；我方未登录时两表显示空态文案（`No staking rewards yet` / `No staking actions yet`），没有连接引导，`Export CSV` 仍在
  - Reward 有数据态：共享账户 0x7FEA `delegatorRewards` 为空，只测了空态
- 线索：两页签数据依赖账户有质押 / 奖励历史，先 `/info delegatorRewards` / `delegatorHistory` 确认共享账户有没有存量行，没有就只能测空态和列头。0x7FEA 有 27 条 delegatorHistory，其中 5 条 withdrawal finalized 的 hash 全零（SIGLA-1329 的触发样本）。官方 View All 独立页为 `/staking/rewardHistory`、`/staking/actionHistory`；官方 Reward / Action 页签上的时间窗下拉请求不带窗口参数，对数据无可见效果。我方 Number Formatting 的 UI 入口 R22b 在交易页 Trade settings 弹窗里没找到，靠改 LS `sigla-trade-settings.state.numberFormat` 测

### `[Outcomes/交易]` Outcome 交易页（预检 1 2026-10-09 新增）
- 入口：两站 `/trade/<deployer>:<slug>`（由 `/outcomes` 卡片进入，price-range 卡与二元卡各一）· 官方头部 `<标的> Price / Countdown / % Chance / Price (Yes) / 24h Change / 24h Volume / Open Interest`，图表区 tab `Candles / Outcomes`，头部另有 `Details` 弹窗（settlement 规则全文），下单 `Buy / Sell` 页签 + 类型下拉 `Market / Limit / Scale / Convert` + `Learn More`（预检 1 2026-10-09 price-range 卡实测；**无 TWAP / Chase**；game 卡下拉被弹窗挡住未取），game 卡顶部通栏横幅（「This is an outcome market deployed independently by …」+ ✕）与 `HIP-4 Deployer Disclaimer` 弹窗（勾选 + `Confirm`）并存；我方头部 `Rules / Yes chance / Yes / No / 24h Volume / Ends in / Settles (UTC)`，未见图表 tab（头部下直接 `Order Book / Trades`），下单类型 `Limit / Market`，HIP-4 Disclaimer 对话框（LS `sigla.outcome.hip4-disclaimer-acknowledged.v1` 记忆）
- 面型：交易面（状态轴）+ 自绘 / widget 图表区 + 页签参数轴；本面只管 outcome 独有项：图表区 tab、下单类型集合（含官方 `Convert`）、Disclaimer、`Details` 弹窗、头部字段集、Yes / No 方向
- 历轮票：966、974、977、978、1081、1182、1236；邻面 outcome 票：1113（`[盘口回填]`）、1167 / 1168 / 1172（`[Order Book]`）、1180（`[Trades]`）、1192 / 1196（`[Funding/行情条]`）、1205（`[K线图表]`）
- 状态：2026-10-09-outcomes-trade 已审（核心功能审，UI 未审；SIGLA-1381~1386；覆盖 12/12，C12 仅验遮罩层）
- 上轮挂账：UI 类全部未审（头部字段集 / 图表区 tab / Details 弹窗 / 视口 / 文案，见 1196 / 1172 / 1182 / 1192）；game 卡官方下单类型集合（被 Disclaimer 挡住）；C12 绕过遮罩的程序化提交未测；最小名义额只确认到「1 USDC」文案，$1.00 边界未扫；官方 Convert 最小额与 Merge Question / Negate 的真提交未测（只做了 Split / Merge）；官方 Limit 单 IOC / GTC 的 wire 未逐档取；官方 Confirm Order 弹窗与我方「无确认页」（CONTEXT 已裁决）的偏好开关联动；我方 %/Max 在 mobile 壳是否已有（本轮只审 web）
- 线索：outcome 在盘口 / 成交 / 行情条 / K 线各面已作为市场轴取值测过，差异落在那些面既有票上时 comment 过去，不重开。官方「通栏横幅 + `HIP-4 Deployer Disclaimer` 弹窗」与我方 HIP-4 对话框逐项对拍（官方确认态 LS key 先核 bundle 再定格）。写动作只用小额 Yes 份额，开仓即记 ledger-own。2026-10-10 实测：testnet Recurring priceBinary 盘口全空造不出成交，写动作改用 `ae:federal-reserve-september-2026-rate-decision-*` 三档 question（outcome 11548/11549/11550，bid 0.67 / ask 0.73，asset id=1e8+10*oid+side）；HL 对 outcome 的 shares 只收整数、最小名义额 1 USDC（非文档的 10）；官方 Confirm Order 弹窗可勾 `Don't show this again`；官方 Disclaimer 确认态 LS=`hyperliquid.discard_hip4_disclaimer`；官方 Convert 四页签 wire=`userOutcome.{splitOutcome|mergeOutcome|…}`，agent 签名无钱包弹窗，merge 收 0.07%；我方 Sell 带 builder f=50（0.05%）属预期；官方直接 goto `…-decrease-yes` 会被重定向到 /trade/HYPE，只能经头部下拉进入；价 clamp 0.01¢~99.99¢ 与「无确认页」是 ADR-0031 / CONTEXT 已裁决偏离，不报

### 不审（预检 1 裁决，2026-10-06；2026-10-09 复核不变）
- **Explorer**（官方 More ▸ `/explorer` 及 block / tx / address / token 子页；2026-10-09 页面为 `Latest Blocks` + `Latest Transactions` 两表）：区块浏览器是链基础设施不是交易客户端功能，我方已按既定做法外链到官方 explorer（SIGLA-243 / 314 / 204）。只在 `[导航]` 核外链落点
- **Announcements**（官方 More ▸ `/announcements`：过滤 tab `All Announcements / Listings / Delistings / Updates` + 条目列表 + 分页；右下常驻卡 2026-10-09 未出现）：SIGLA-324 已按产品裁决 Canceled（HL 运营内容我方不拥有、无内容 owner）。现象再出现时 comment 到 324，不开新票。注：324 引用的 `.out-of-scope/announcements.md` 仓内不存在
- **Stats / Docs / Mainnet 外链**：纯外链，只在 `[导航]` 核落点
- **我方营销首页**（`/en-US` → `/`，H1 `Trade everything. One terminal. On-chain.`，`THE BOARD` / `THE DESK` / `LAUNCH TERMINAL →`；预检 1 2026-10-09 裁决）：官方根路径直接进 `/trade`，无对应页，判官缺位；属 Sigla 品牌营销面（web-home-landing spec），只在 `[导航]` 核 `/en-US` 落点与 `LAUNCH TERMINAL` 进交易页
- **Terms / Privacy Policy**（官方站内 `/terms`、`/privacyPolicy`，纯法务正文无交互控件）：不单独成面，入口缺失在 `[导航]` 核，文本不照抄（见 `[导航]` 线索）
