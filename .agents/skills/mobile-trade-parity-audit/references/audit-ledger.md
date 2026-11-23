# Mobile Trade Parity Audit Ledger

这是历轮状态账，不承载功能定义或判定规则。每面完成后更新一行，并在下方追加一段该轮基线摘要；详细矩阵与截图留在 `.scratch/mobile-trade-parity/`。

## 状态语义

- `未审`：尚无一轮逐格实测；
- `部分审`：存在任一 blocker、矩阵漏格或基线不完整；
- `已审`：`blocked=0`，全部应测格都已归入 `aligned` / `native-equivalent` / `gap` / `intentional-or-na`；
- `重审候选`：已审，但 Web/Mobile 版本或已知变更使结论可能过期。

## 功能面状态

| 参数 | 状态 | 最近审计 | 覆盖率 | 票 / comment | 未实测尾巴 |
|---|---|---|---|---|---|
| `market-selector` | 部分审 | 2026-08-30 | 36/40（N/A 3、blocked 1） | SIGLA-454~463（10 张新票，0 条既有票 comment） | MS-37：universe loading / 取数失败态未制造出来 |
| `market-header` | 部分审 | 2026-08-31 | 27/28（N/A 0、blocked 1） | SIGLA-464~466（3 张新票）；SIGLA-402 comment 1 条；SIGLA-247/248/249 archived 禁 comment | MH-24：Mobile 单 App API 失败/恢复态无安全 fixture |
| `order-book` | 部分审 | 2026-08-31 | 28/30（N/A 0、blocked 2） | SIGLA-467~471（5 张新票）；SIGLA-395/398/399 comment 3 条；SIGLA-232/234/237 archived 禁 comment | OB-29/30：Mobile failed / Retry / recovery 无安全单 App 故障 fixture |
| `order-book-fill` | 已审 | 2026-08-31 | 21/21（N/A 0、blocked 0） | SIGLA-472~473（2 张新票）；SIGLA-375 comment 1 条 | 无 |
| `recent-trades` | 部分审 | 2026-08-31 | 18/21（N/A 0、blocked 3） | SIGLA-474~475（2 张新票，0 条既有票 comment） | RT-19~21：Mobile loading / true empty / failed→recovery 无安全单 App fixture |
| `chart` | 部分审 | 2026-08-31 | 52/65（N/A 0、blocked 13） | SIGLA-476~483（8 张新票）；SIGLA-151/223/227/230 线上复验但 archived 禁 comment | CH-44、CH-53~60、CH-62~65：pinch、私有覆盖物/图上写动作、Sell CTA、chart loading/error/recovery |
| `order-ticket` | 部分审 | 2026-08-31 | 24/27（N/A 1、blocked 2） | SIGLA-484~486（3 张新票）；SIGLA-367/472 comment 2 条；SIGLA-126/149/70 archived 禁 comment | OT-10/11：UnitSheet item 无 Maestro a11y/testID，base↔quote / margin live 换算未完成 |
| `market-order` | 已审 | 2026-08-31 | 32/32（N/A 0、blocked 0） | SIGLA-487~489（3 张新票）；SIGLA-366/367/364/486 comment 4 条；SIGLA-65/67/320/363 archived 禁 comment | 无 |
| `limit-tif` | 已审 | 2026-08-31 | 46/46（N/A 0、blocked 0） | SIGLA-490~492（3 张新票）；SIGLA-472/473/487~489/370/372 comment 7 条；SIGLA-193/213/214/219~221 archived 禁 comment | 无 |
| `stop` | 已审 | 2026-08-31 | 44/44（N/A 0、blocked 0） | SIGLA-493（1 张新票）；SIGLA-384/487/488/490/491 comment 5 条；SIGLA-192/194/196 archived 禁 comment | 无 |
| `take` | 已审 | 2026-08-31 | 44/44（N/A 0、blocked 0） | 0 新票；SIGLA-382~384/487/488/490/491/493 comment 8 条；SIGLA-489 复用未补伪证 | 无 |
| `chase` | 已审 | 2026-08-31 | 28/28（N/A 0、blocked 0） | SIGLA-494（1 张新票）；SIGLA-379/381 comment 2 条 | 无 |
| `scale` | 已审 | 2026-08-31 | 48/48（N/A 0、blocked 0） | SIGLA-495（1 张新票）；SIGLA-487/488/491/390 comment 4 条 | 无 |
| `twap` | 已审 | 2026-08-31 | 58/58（N/A 0、blocked 0） | SIGLA-496（1 张新票）；SIGLA-145/400/488/491 comment 4 条 | 无 |
| `attached-tpsl` | 已审 | 2026-08-31 | 44/44（N/A 0、blocked 0） | SIGLA-497（1 张新票，证据 comment 1 条） | 无 |
| `leverage-margin` | 已审 | 2026-08-31 | 50/50（N/A 0、blocked 0） | SIGLA-498~499（2 张新票）；SIGLA-446 comment 1 条 | 无 |
| `confirmation-feedback` | 已审 | 2026-08-31 | 24/24（N/A 0、blocked 0） | SIGLA-500~501（2 张新票）；SIGLA-489/336 comment 2 条 | 无 |
| `account-summary` | 已审 | 2026-08-31 | 30/30（N/A 0、blocked 0） | SIGLA-502~506（5 张新票）；SIGLA-289/290/342 archived 禁 comment | 无 |
| `positions` | 已审 | 2026-08-31 | 32/32（N/A 0、blocked 0） | SIGLA-507~510（4 张新票）；SIGLA-494/500 comment 2 条 | 无 |
| `open-orders` | 部分审 | 2026-08-31 | 39/42（N/A 0、blocked 3） | SIGLA-511~514（4 张新票）；SIGLA-497 comment 1 条 | OO-40~42：全局 empty、Mobile query loading/error→recovery |
| `execution-management` | 部分审 | 2026-08-31 | 50/55（N/A 3、blocked 2） | SIGLA-515（1 张新票）；SIGLA-494 comment 1 条 | EM-37/38：Mobile 单 App TWAP 断连错误→恢复无安全 fixture |
| `history` | 部分审 | 2026-08-31 | 88/98（N/A 1、blocked 9） | SIGLA-516~519（4 张新票，0 条既有票 comment） | HI-85~90、94~96：三表 loading/true empty/error→recovery 无安全 fixture |
| `settings-lifecycle` | 部分审 | 2026-08-31 | 64/66（N/A 1、blocked 1） | SIGLA-520~521（2 张新票）；SIGLA-469/485/486/500/505 comment 5 条 | ST-33：UnitSheet item 无 Maestro a11y/testID，三单位 live 切换未补 |

## 审计轮记录格式

每轮在本节末尾追加：

```md
### YYYY-MM-DD · <surface>

- Web：URL；实测时间；locale/theme；desktop/compact viewport；可得时的 deploy fingerprint
- Mobile：commit SHA + dirty/clean；App 版本；设备/iOS；Metro worktree
- 身份与 fixture：地址；登录/Enable Trading；账户模式；仓位/挂单
- 覆盖：已实测 N / 应测 M / N/A K / blocked B
- 结果：票号；既有票 comment；aligned/native-equivalent 摘要
- 尾巴：blocker、已尝试路径、解除条件
- 证据：`.scratch/mobile-trade-parity/YYYY-MM-DD/<surface>/FINDINGS.md`
```

台账只记摘要；不要把整张矩阵、截图说明或票正文复制进来。

### 2026-08-30 · market-selector

- Web：`https://testnet.sigla.pro/en-US/trade/ETH`；22:52–23:02 CST；en-US / dark；desktop 1728×997 + compact 430×932；标题指纹 `Sigla — Hyperliquid Builder front-end`
- Mobile：`3c7ae7c9c`（clean）；dev-client SiglaMobile.app；iPhone 17 Pro / iOS 26.5；Metro :8081 cwd = 本 worktree `apps/mobile`
- 身份与 fixture：Web `0x7FEA…d824`（登录、perp 收藏 8 + spot 收藏 1、持仓 SOL/BTC）；Mobile 已登录 + Enable Trading 就绪（ETH-USDC Long 20x、1 笔挂单、Available $277）；两端均 HL testnet；本面无金融写动作
- 覆盖：已实测 36 / 应测 40 / N/A 3 / blocked 1
- 结果：新票 SIGLA-454 ~ SIGLA-463（Feature 5 / Bug 4 / Improvement 1），全部 `Backlog` + `needs-triage`；aligned 10 格（打开/关闭/backdrop/搜索两式/选中切换与落点/重开复位）；native-equivalent 4 格（两处打开入口、显式关闭、Markets 屏收藏筛选）；intentional-or-na 3 格（⌘K、键盘导航、桌面 FavoriteBar——compact web 同样不渲染）
- 尾巴：MS-37 blocked-state（两端都没制造出 universe loading / 取数失败态）；另有两条待裁决（spot/HIP3 死 tab 与 spot 落点的历史 deferred；Markets 屏 spot 24h 涨跌两端差异非同轮对拍）
- 证据：`.scratch/mobile-trade-parity/2026-08-30/market-selector/FINDINGS.md`

### 2026-08-30/31 · market-header

- Web：`https://testnet.sigla.pro/en-US/trade/ETH` + `/trade/SOL`；23:30–00:01 CST；en-US / dark；desktop 1728×997 + compact 430×932；标题指纹 `Sigla — Hyperliquid Builder front-end`
- Mobile：`3c7ae7c9c`（产品代码无改动；台账沿用上一面 dirty）；App 1.0.0 dev-client；iPhone 17 Pro / iOS 26.5；Metro :8081 cwd = 本 worktree `apps/mobile`
- 身份与 fixture：大佬确认 Web/Mobile 同账号；两端均 HL testnet；SOL 为主对拍、ETH 为第二只读样本；本面无金融写动作
- 覆盖：已实测 27 / 应测 28 / N/A 0 / blocked 1
- 结果：新票 SIGLA-464 ~ SIGLA-466（Bug 2 / Feature 1），全部 `Backlog` + `needs-triage`；SIGLA-402 线上复验 comment 成功；SIGLA-247/248/249 已 archived，Linear 禁止补 comment；Web/Mobile 均复现 SIGLA-248 的整点 `--:--:--` 空窗；aligned/native-equivalent 18 格，gap 9 格
- 尾巴：MH-24 blocked-state（缺少不影响 Metro/auth 的 simulator 单 App HL API 失败/恢复 fixture）；解除后补 Mobile failed/retry/recovery 实测即可封面
- 证据：`.scratch/mobile-trade-parity/2026-08-30/market-header/FINDINGS.md`

### 2026-08-31 · order-book

- Web：`https://testnet.sigla.pro/en-US/trade/SOL` + `/trade/ETH`；00:02–00:22 CST；en-US / dark；desktop 1728×997 + compact 430×932；ego-browser task 120
- Mobile：`3c7ae7c9c`（产品代码无改动；台账沿用前两面 dirty）；App 1.0.0 dev-client；iPhone 17 Pro / iOS 26.5；Metro :8081 cwd = 本 worktree `apps/mobile`
- 身份与 fixture：大佬确认两端同账号；ETH 现有 Long Limit `0.0100 @ 2,300.0` 用于 g100 own-order marker；SOL 用于第二市场常态；全程只读，未新增/修改/撤销订单
- 覆盖：已实测 28 / 应测 30 / N/A 0 / blocked 2
- 结果：新票 SIGLA-467 ~ SIGLA-471（Bug 3 / Feature 1 / Improvement 1），全部 `Backlog` + `needs-triage`；SIGLA-395/398/399 线上复验 comment 成功；SIGLA-232/234/237 已 archived，Linear 禁止补 comment；aligned/native-equivalent 19 格，gap 9 格
- 尾巴：OB-29/30 blocked-state（缺少不影响 Metro/auth 的 simulator 单 App HL API/WS failed + Retry + recovery fixture）；Web 已通过 CDP 阻断/恢复实测
- 证据：`.scratch/mobile-trade-parity/2026-08-31/order-book/FINDINGS.md`

### 2026-08-31 · order-book-fill

- Web：`https://testnet.sigla.pro/en-US/trade/ETH`；00:23–00:54 CST；en-US / dark；desktop 1728×997；ego-browser task 121
- Mobile：`3c7ae7c9c`（产品代码无改动；台账沿用前三面 dirty）；App 1.0.0 dev-client；iPhone 17 Pro / iOS 26.5；Metro :8081 cwd = 本 worktree `apps/mobile`
- 身份与 fixture：大佬确认两端同账号；ETH 逐侧 Max 不同，现有 Long Limit `0.0100 @ 2,300.0` 未触碰；本面只改未提交草稿，未点 Place Order / Buy / Sell，未签名发单
- 覆盖：已实测 21 / 应测 21 / N/A 0 / blocked 0
- 结果：新票 SIGLA-472（Bug，缺安全 Sell 草稿侧别）与 SIGLA-473（Feature，缺 quote/Total 回填），均 `Backlog` + `needs-triage`；SIGLA-375 线上复验 comment 成功；aligned/native-equivalent 16 格，gap 5 格
- 尾巴：无 blocker；能力缺口均已落票。Web/Mobile 已恢复 ETH grouping=`0.1` 且 Price/Size 空草稿
- 证据：`.scratch/mobile-trade-parity/2026-08-31/order-book-fill/FINDINGS.md`

### 2026-08-31 · recent-trades

- Web：`https://testnet.sigla.pro/en-US/trade/SOL` + `/trade/ETH`；00:55–01:15 CST；en-US / dark；desktop 1728×997；ego-browser task 122（123/124 为故障恢复诊断）
- Mobile：`3c7ae7c9c`（产品代码无改动；台账沿用前四面 dirty）；App 1.0.0 dev-client；iPhone 17 Pro / iOS 26.5；Metro :8081 cwd = 本 worktree `apps/mobile`
- 身份与 fixture：大佬确认两端同账号；SOL 同批成交与实时追加对拍，ETH 第二市场/切 coin 隔离；两端均 HL testnet；全程只读
- 覆盖：已实测 18 / 应测 21 / N/A 0 / blocked 3
- 结果：新票 SIGLA-474（Feature，缺 testnet Explorer/原生详情入口）与 SIGLA-475（Bug，丢弃 status、零行一律冒充 empty），均 `Backlog` + `needs-triage`；aligned/native-equivalent 16 格，gap 2 格
- 尾巴：RT-19~21 blocked-state（loading、真实 empty、failed→recovery 缺少不影响 Metro/auth 的 Mobile 单 App fixture）；Web CDP 离线仿真泄漏到后续 Ego task，需重启 Ego lite 服务后再审下一 Web 面
- 证据：`.scratch/mobile-trade-parity/2026-08-31/recent-trades/FINDINGS.md`

### 2026-08-31 · chart

- Web：`https://testnet.sigla.pro/en-US/trade/ETH` + `/trade/SOL`；01:20–02:06 CST；en-US / dark；desktop 1728×997；ego-browser agent task 3（公开图表实测完成后 handoff 等同账号登录）
- Mobile：`3c7ae7c9c`（产品代码无改动；台账沿用前五面 dirty）；App 1.0.0 dev-client；iPhone 17 Pro / iOS 26.5；Metro :8081 cwd = 本 worktree `apps/mobile`
- 身份与 fixture：大佬确认两端同账号；Web 专用 task 因 Ego 服务重启丢 storage，私有覆盖物前 handoff；Mobile ETH/SOL 已登录只读实测，既有 ETH Long Limit `0.0100 @ 2,300.0` 未触碰；无金融写动作
- 覆盖：已实测 52 / 应测 65 / N/A 0 / blocked 13
- 结果：新票 SIGLA-476 ~ SIGLA-483（Feature 5 / Bug 3），全部 `Backlog` + `needs-triage`；SIGLA-151/223/227/230 线上复验保持 ✅ 已对齐但均 archived 禁 comment；aligned/native-equivalent 23 格，gap 29 格
- 尾巴：CH-44 blocked-selector（缺多点 pinch 驱动）；CH-53~60 blocked-auth/state（同账号登录、持仓/普通单/TP-SL/fills、改单/撤单/Quick Order）；CH-62 blocked-live（Sell CTA 未实点）；CH-63~65 blocked-live/state（chart-local loading/error/recovery）。02:05 CST 外部 DNS 同时无法解析 HL testnet 与 Sigla Web，Mobile 清理停在 universe loading；恢复网络 + 完成 Ego 登录后可补齐
- 证据：`.scratch/mobile-trade-parity/2026-08-31/chart/FINDINGS.md`

### 2026-08-31 · order-ticket

- Web：`https://testnet.sigla.pro/en-US/trade/ETH`；02:07–09:20 CST；en-US / dark；desktop 1712×981 + compact 430×932；ego-browser agent task 3
- Mobile：审计中途按大佬提醒切到最新 `95c21df282618ae8d3445bea7762b7ce05a4beac`，强制重载并重跑主流程；App 1；iPhone 17 Pro / iOS 26.5；Metro :8081 cwd=`apps/mobile`
- 身份与 fixture：Web `0x6098…4012`，大佬确认双端同账号；ETH `0.0558` Long、Positions 2、Open Orders 1；全程仅改 UI 设置/未提交草稿并打开预提交确认，未点击最终确认、未签名、未发单
- 覆盖：已实测 24 / 应测 27 / N/A 1 / blocked 2
- 结果：新票 SIGLA-484 ~ SIGLA-486（Feature 3），全部 `Backlog` + `needs-triage`；SIGLA-485 与 SIGLA-472 `related`；SIGLA-367/472 线上复验 comment 成功；SIGLA-126/149/70 live 复验通过但已 archived，Linear 禁 comment；aligned/native-equivalent 18 格，gap 6 格
- 尾巴：OT-10/11 `blocked-selector`——UnitSheet 三项视觉可见，但 gorhom item 不进 Maestro hierarchy，文本/百分比/绝对坐标 tap 均不触发；需稳定 testID/a11y 或人类手动切三单位补保量换算
- 证据：`.scratch/mobile-trade-parity/2026-08-31/order-ticket/FINDINGS.md`

### 2026-08-31 · market-order

- Web：`https://testnet.sigla.pro/en-US/trade/BTC`；09:20–10:29 CST；en-US / dark；desktop 1712×981；ego-browser agent task 3
- Mobile：最新 `95c21df282618ae8d3445bea7762b7ce05a4beac`（产品代码无改动；台账 dirty）；App 1；iPhone 17 Pro / iOS 26.5；Metro :8081 cwd=`apps/mobile`
- 身份与 fixture：大佬确认 Web/Mobile 同账号；BTC 起始 flat 且无 BTC open order；既有 SOL Short、ETH Long、ETH Limit resting order 仅只读；真单使用 BTC `0.00020`，每轮用相反方向 Reduce Only 精确 cleanup
- 覆盖：已实测 32 / 应测 32 / N/A 0 / blocked 0
- 结果：新票 SIGLA-487 ~ SIGLA-489（Feature 3），全部 `Backlog` + `needs-triage`；既有 SIGLA-486 继续覆盖 Max slippage 可见性；SIGLA-366/367/364/486 comment 成功，SIGLA-65/67/320/363 archived 禁 comment；aligned 21 格，gap 11 格
- 写动作：Buy → RO Sell → Sell → RO Buy 共 4 笔 filled，另 2 笔独立 `0.00010 BTC` definite `Below Min Notional`；每个 action 唯一 OID，无 unknown / in-flight 自动重试；最终 BTC `0.00000`、Positions 2、Open Orders 1
- 尾巴：无 blocker；最终终止并重启 App，回到 Markets 根页，未留 draft / confirmation / in-flight；Web 权威回读确认 flat 且无新增 resting order
- 证据：`.scratch/mobile-trade-parity/2026-08-31/market-order/FINDINGS.md`

### 2026-08-31 · limit-tif

- Web：`https://testnet.sigla.pro/en-US/trade/BTC` + `/trade/ETH`；10:30–11:48 CST；en-US / dark；desktop 1904×1067；ego-browser agent task 3
- Mobile：最新 `95c21df282618ae8d3445bea7762b7ce05a4beac`（产品代码无改动；台账 dirty）；App 1 dev-client；iPhone 17 Pro / iOS 26.5；Metro :8081 cwd=`apps/mobile`
- 身份与 fixture：大佬确认双端同账号 `forsigner@gmail.com`；BTC 起始 flat / 无 BTC order，既有 SOL Short、ETH Long、ETH Limit OID `58899487626` 全程只读；resting 用远价，crossing 仅 `.00020 BTC` 并以 RO 精确 cleanup
- 覆盖：已实测 46 / 应测 46 / N/A 0 / blocked 0
- 结果：新票 SIGLA-490（初始 Price / Best→Mid）、SIGLA-491（跨市场 Price/Size 草稿污染）、SIGLA-492（crossing 确认缺激进价 warning），均 `Backlog + Feature + needs-triage`；SIGLA-472/473/487~489/370/372 comment 成功；SIGLA-193/213/214/219~221 archived 禁 comment，关联旧归档票也被 Linear 拒绝；aligned/native-equivalent 25 格，gap 21 格
- 写动作：GTC Buy/Sell、ALO Buy/Sell 共 4 张 resting，均按精确 OID 单笔撤销；IOC Buy/Sell 各 1 张权威回读 `IOC Unable to Match`；GTC crossing Buy filled 后 Market RO Sell cleanup；8 个 action 均唯一 OID、无盲重试；最终 BTC `0.00000`、Positions 2、Open Orders 1
- 尾巴：无 blocker；最终状态由 Web Order History / Current Position 权威回读。Expo server picker 与 Maestro a11y 超时只记自动化环境偏差，失败等待期间零 final submit
- 证据：`.scratch/mobile-trade-parity/2026-08-31/limit-tif/FINDINGS.md`

### 2026-08-31 · stop

- Web：`https://testnet.sigla.pro/en-US/trade/BTC` + `/trade/ETH`；11:48–12:52 CST；en-US / dark；desktop 1712×981 / 1904×1067；ego-browser agent task 3
- Mobile：最新 `95c21df282618ae8d3445bea7762b7ce05a4beac`（大佬 pull 后重验；产品代码无改动；台账 dirty）；App 1 dev-client；iPhone 17 Pro / iOS 26.5；Metro :8081 cwd=`apps/mobile`
- 身份与 fixture：双端同账号 `forsigner@gmail.com`；BTC 起始 / 最终均 flat 且无 BTC open order；既有 SOL Short、ETH Long、ETH Limit OID `58899487626` 全程只读；Stop trigger 固定远离 mark，逐张挂起、回读、精确撤销
- 覆盖：已实测 44 / 应测 44 / N/A 0 / blocked 0
- 结果：新票 SIGLA-493（Mobile Open Orders 卡把 trigger 当 Price，Stop Limit 丢真实 limit），`Backlog + Feature + needs-triage`；SIGLA-384/487/488/490/491 comment 成功；SIGLA-192/194/196 archived 禁 comment；aligned/native-equivalent 36 格，gap 8 格
- 写动作：Stop Limit Buy/Sell、Stop Market Buy/Sell 共 4 张 waiting-trigger 真单，OID `58948658568/58948989459/58949541929/58949729296`；每张均唯一、Web 回读后按精确 OID 单笔撤销；Stop Market 保护价 `90000→97200` / `60000→55200`；四张均未触发，BTC 全程 `0.00000`
- 关键补证：flat + RO 静默 blocker 复用 SIGLA-487；confirmation 缺 RO 复用 SIGLA-488；Stop Market confirmation 的显式 protection price 判 native-equivalent；BTC Stop 草稿切 ETH 串入 `trigger 90000 / size .0002 ETH`，扩充 SIGLA-491
- 尾巴：无 blocker；最终 Web 权威回读 `Open Orders 1`、BTC row 0、Current Position `0.00000 BTC`；App 重启回到干净默认，未留 Stop draft / RO / confirmation / in-flight
- 证据：`.scratch/mobile-trade-parity/2026-08-31/stop/FINDINGS.md`

### 2026-08-31 · take

- Web：`https://testnet.sigla.pro/en-US/trade/BTC` + `/trade/ETH`；12:52–13:52 CST；en-US / dark；desktop 1712×981；ego-browser agent task 3
- Mobile：大佬再次 pull 后最新 `6fda31888feb8bf5d3dee38ca76db46c7381194d`（产品代码无改动；台账 dirty）；App 1 dev-client；iPhone 17 Pro / iOS 26.5；Metro :8081 cwd=`apps/mobile`
- 身份与 fixture：双端同账号 `forsigner@gmail.com`；BTC 起始 / 最终均 flat 且无 BTC open order；既有 SOL Short、ETH Long、ETH Limit OID `58899487626` 全程只读；Take trigger 固定远离 mark，逐张挂起、回读、精确撤销
- 覆盖：已实测 44 / 应测 44 / N/A 0 / blocked 0
- 结果：0 新票；全部 gap 去重到 SIGLA-487/488/489/490/491/493，前五张除 SIGLA-489 外及 SIGLA-493 均 comment 成功；SIGLA-382/383/384 Done live pass comment 成功；aligned/native-equivalent 36 格，gap 8 格
- 写动作：Take Limit Buy/Sell、Take Market Buy/Sell 共 4 张 waiting-trigger 真单，OID `58951863422/58952281773/58952880495/58953295222`；每张均唯一、Web 回读后按精确 OID 单笔撤销；Take Market 保护价 `60000→64800` / `90000→82800`；四张均未触发，BTC 全程 `0.00000`
- 关键补证：Take Limit / Market open-order 卡同样把 trigger 当 Price，扩充 SIGLA-493；flat + RO / 非法方向静默复用 SIGLA-487；confirmation 缺 RO 复用 SIGLA-488；BTC Take 草稿切 ETH 串入 `trigger 90000 / size .0002 ETH`，扩充 SIGLA-491
- 尾巴：无 blocker；最终 Web 权威回读 `Open Orders 1`、BTC row 0、Current Position `0.00000 BTC`；App 重启回到干净默认，未留 Take draft / RO / confirmation / in-flight
- 证据：`.scratch/mobile-trade-parity/2026-08-31/take/FINDINGS.md`

### 2026-08-31 · chase

- Web：`https://testnet.sigla.pro/en-US/trade/BTC`；13:52–14:20 CST；en-US / dark；desktop 1712×981；ego-browser agent task 3
- Mobile：最新 `6fda31888feb8bf5d3dee38ca76db46c7381194d`；App 1 dev-client；iPhone 17 Pro / iOS 26.5；完整 order-type sheet + Maestro hierarchy + 源码三查
- 身份与 fixture：双端同账号 `forsigner@gmail.com`；BTC flat；既有 SOL Short、ETH Long、ETH Limit OID `58899487626` 全程只读
- 覆盖：已实测 28 / 应测 28 / N/A 0 / blocked 0
- 结果：新票 SIGLA-494（原生端完全缺 Chase 入口、表单、会话与 Terminate 生命周期），`Backlog + Feature + needs-triage`；SIGLA-379/381 Done live pass comment 成功；aligned cleanup 1 格，gap 27 格
- 权威基准：Web live 表单/确认/Active-History 空态；官方 HL Order Types 不定义 Chase，算法语义以本仓 frozen runtime findings 为准（真实 BBO、合法 tick、maker/user boundary、cancel→terminal→new ALO）
- 写动作：无。Mobile 根入口不存在，Web 发高频追价单不能增加缺失结论，只增加成交风险；最终 BTC flat、Open Orders 1，仅原有 ETH 单
- 尾巴：无 blocker；Mobile 关闭 sheet / 重启恢复干净默认，Web Maximum distance 恢复关闭且 confirmation 已关闭
- 证据：`.scratch/mobile-trade-parity/2026-08-31/chase/FINDINGS.md`

### 2026-08-31 · scale

- Web：`https://testnet.sigla.pro/en-US/trade/BTC` + `/trade/ETH`；14:07–14:45 CST；en-US / dark；desktop 1712×981；ego-browser agent task 3
- Mobile：最新 `6fda31888feb8bf5d3dee38ca76db46c7381194d`；App 1 dev-client；iPhone 17 Pro / iOS 26.5；Metro :8081 cwd=`apps/mobile`
- 身份与 fixture：双端同账号 `forsigner@gmail.com`；BTC 起始 / 最终 flat；既有 SOL Short、ETH Long、ETH Limit OID `58899487626` 全程只读
- 覆盖：已实测 48 / 应测 48 / N/A 0 / blocked 0
- 结果：新票 SIGLA-495（Mobile 缺 live ladder，confirmation 按 mark 错算 Order Value / Margin），`Backlog + Bug + needs-triage`；SIGLA-487/488/491 扩充 Scale 证据；SIGLA-390 Done live pass；aligned/native-equivalent 32 格，gap 16 格
- 写动作：GTC Sell 90k/91k 两腿、ALO Buy 60k/59k 两腿、ALO partial Sell（70k crossing 拒绝 + 90k resting）共 5 条 accepted resting leg；均按唯一 market+price 精确撤销；BTC 无成交、始终 `0.00000`
- 关键数值：同组 `.0004 BTC / 90k→91k / N2 / skew1`，Web ladder / confirmation=`36.20 USDC / 3.62 USDC`，Mobile confirmation=`31.41 / 3.14`，实际 openOrders 为两腿各 `.00020 @ 90k/91k`
- 尾巴：无 blocker；最终 Web `Open Orders 1` 仅原 ETH；Mobile 重启清掉 sheet / confirmation。Maestro 长串输入后偶发横向截图偏移，只记自动化环境偏差，不影响 hierarchy / Web 权威回读
- 证据：`.scratch/mobile-trade-parity/2026-08-31/scale/FINDINGS.md`

### 2026-08-31 · twap

- Web：`https://testnet.sigla.pro/en-US/trade/BTC`；14:46–15:25 CST；en-US / dark；desktop 1712×981；ego-browser agent task 3
- Mobile：最新 `6fda31888feb8bf5d3dee38ca76db46c7381194d`；App 1 dev-client；iPhone 17 Pro / iOS 26.5；Metro :8081 cwd=`apps/mobile`
- 身份与 fixture：双端同账号 `forsigner@gmail.com`；BTC 起始 / 最终 flat；既有 SOL Short、ETH Long、ETH Limit OID `58899487626` 全程只读
- 覆盖：已实测 58 / 应测 58 / N/A 0 / blocked 0
- 结果：新票 SIGLA-496（Mobile 缺 TWAP Schedule 与 estimated fee amount），`Backlog + Feature + needs-triage`；SIGLA-488/491 扩充 TWAP 证据；SIGLA-145/400 Done live pass；aligned/native-equivalent 51 格，gap 7 格
- 写动作：Mobile Buy `.002 BTC / 530m / trigger 90000 / max 95000 / randomize / RO off`，Web 创建时间 `15:00:12`，twapId `17470`；0 fill 后 Mobile 精确 Terminate，Web History `15:13:24 Terminated`
- 关键补证：Mobile Active 卡显示 size/executed/runtime/avg/RO/randomize 与 Terminate；独立 History 的 Active/History/Fills 能力存在且本单回读 Terminated；Web Active 真行→10 列空态完整闭环
- 差异：Web 表单 `TWAP Schedule=5m / .00200 BTC / Est Fees .07 USDC`，Mobile 主表全缺且 confirmation 只有费率；Mobile confirmation 仍漏 RO；ETH `.02 / 730m` 切 BTC 原样串入
- 尾巴：无 blocker；twapId `17470` 已终止，最终 Web Active 空、Open Orders 1 仅原 ETH、BTC `0.00000`。Maestro 数字输入在默认 `30` 前插值的偏差只记自动化 artifact
- 证据：`.scratch/mobile-trade-parity/2026-08-31/twap/FINDINGS.md`

### 2026-08-31 · attached-tpsl

- Web：`https://testnet.sigla.pro/en-US/trade/BTC`；15:26–15:43 CST；en-US / dark；desktop 1712×981；ego-browser agent task 3
- Mobile：最新 `6fda31888feb8bf5d3dee38ca76db46c7381194d`；App 1 dev-client；iPhone 17 Pro / iOS 26.5；Metro :8081 cwd=`apps/mobile`
- 身份与 fixture：双端同账号 `forsigner@gmail.com`；BTC 起始 / 最终 flat；既有 SOL Short、ETH Long、ETH Limit OID `58899487626` 全程只读
- 覆盖：已实测 44 / 应测 44 / N/A 0 / blocked 0
- 结果：新票 SIGLA-497（Mobile 完全缺随入场单 attached TP/SL 的表单、确认、`normalTpsl` 提交与父子订单管理），`Backlog + Feature + needs-triage`；aligned 3 格，gap 41 格
- 写动作：Web Buy BTC Limit `.00020 @ 60000` + TP `90000` + SL `50000`；15:38:25 提交后生成 parent + Stop Market + Take Profit Market，详情回读两 child 均 Close Long / RO Yes；撤 parent 后三条 BTC 行级联清理
- 关键裁决：Mobile 已有 `PositionTpslSheet` 是既有持仓 `positionTpsl`，独立 Stop/Take 是 grouping=`na`，两者都不能替代本面的随入场 `normalTpsl`；共享 perps 内核已具备 `attachedTpsl` contract，缺口集中在原生壳接线
- 尾巴：无 blocker；最终 Web `Open Orders 1` 仅原 ETH、BTC `0.00000`；Mobile 无写动作、Limit 表单截图固化无入口
- 证据：`.scratch/mobile-trade-parity/2026-08-31/attached-tpsl/FINDINGS.md`

### 2026-08-31 · leverage-margin

- Web：`https://testnet.sigla.pro/en-US/trade/ETH` + `/trade/AVAX`；15:55–16:34 CST；en-US / dark；desktop 1712×981；ego-browser agent task 3（已登录 BTC tab 内导航）
- Mobile：最新 `6fda31888feb8bf5d3dee38ca76db46c7381194d`；App 1 dev-client；iPhone 17 Pro / iOS 26.5；Metro :8081 cwd=`apps/mobile`
- 身份与 fixture：双端同账号 `forsigner@gmail.com`；ETH `0.0558` Long / Cross20x，SOL Short / Cross5x；审计开始时外部新增 BTC `0.00020` 使 Positions=3，本面不触碰；原 ETH Limit OID `58899487626`
- 覆盖：已实测 50 / 应测 50 / N/A 0 / blocked 0
- 结果：新票 SIGLA-498（Mobile accepted leverage/mode 写成功却报失败、sheet/CTA留存）与 SIGLA-499（leverage sheet缺max-position tier金额），均 `Backlog + needs-triage`；SIGLA-446补testnet偏差comment；aligned/native-equivalent 41格，gap 9格
- 写动作：Mobile ETH 20→10x accepted但误报，Web恢复20x；Web AVAX Cross→Isolated，Mobile回读；Mobile AVAX Isolated→Cross accepted但误报；AVAX far GTC `2 @ 6` 验证仅挂单不阻止切模式后精确撤销
- 关键补证：ETH有仓时双端均明确禁切mode；Mobile写后Web和背景pill已变新值，排除definite reject；AVAX重启后仍Cross10x；Web AVAX10x显示max position `$10,000`，Mobile无此tier projection
- 尾巴：无 blocker；最终AVAX flat/Cross10x/无挂单，ETH恢复Cross20x，Open Orders=1仅原ETH，Positions=3均未由本面改变；Web AVAX draft清空、双端sheet/dialog关闭
- 证据：`.scratch/mobile-trade-parity/2026-08-31/leverage-margin/FINDINGS.md`

### 2026-08-31 · confirmation-feedback

- Web：`https://testnet.sigla.pro/en-US/trade/AVAX`；16:42–17:18 CST；en-US / dark；desktop 1712×981；ego-browser task 3
- Mobile：最终 `b7f748162e05f6e182ca3ec4f28aa03c0d365ece`（相对 `7d3281977` 仅台账提交，产品不变）；App 1 dev-client；iPhone 17 Pro / iOS 26.5；Metro :8081 cwd=`apps/mobile`
- 身份与 fixture：双端同账号 `forsigner@gmail.com`；起始/最终 Positions 3、Open Orders 1（原 ETH OID `58899487626`）；AVAX 起始/最终 flat
- 覆盖：已实测 24 / 应测 24 / N/A 0 / blocked 0
- 结果：新票 SIGLA-500（缺确认偏好 / Don't show again）与 SIGLA-501（缺 Mobile verbose errors 安全纵切片），均 `Backlog + Feature + needs-triage`；SIGLA-489 definite-rejected 最新复验、SIGLA-336 Mobile out-of-scope 转票 comment；aligned/native-equivalent 17 格，gap 7 格
- 写动作：意外 AVAX Buy 12 OID `58963869342` 后用 RO Sell 12 OID `58964022016` 精确清仓；两笔 Size 1 definite `Below Min Notional` OID `58964392073/58964518778`；accepted resting OID `58964706748` 精确撤销；均有 Web authoritative readback
- 关键补证：accepted toast 可瞬时捕获，spinner/duplicate hard guard 生效；两笔 definite rejected 仍无可观察反馈；当前包级测试 `perps 1423` + `mobile 155` 全绿，覆盖 unknown/partial 文案与 action 状态机
- 尾巴：无 blocker；最终 AVAX flat、Open Orders 1 仅原 ETH，原 SOL/ETH/BTC 仓位未触碰
- 证据：`.scratch/mobile-trade-parity/2026-08-31/confirmation-feedback/FINDINGS.md`

### 2026-08-31 · account-summary

- Web：`https://testnet.sigla.pro/en-US/trade/AVAX`；17:19–17:30 CST；en-US / dark；desktop 1712×981；ego-browser task 3
- Mobile：最终 `b7f748162e05f6e182ca3ec4f28aa03c0d365ece`（相对 `7d3281977` 仅台账提交，产品不变）；App 1 dev-client；iPhone 17 Pro / iOS 26.5；Metro :8081 cwd=`apps/mobile`
- 身份与 fixture：双端同账号 `forsigner@gmail.com` / `0x6098…4012`，Unified Account；Positions 3、Open Orders 1；本面只读/开窗，无金额输入或金融提交
- 覆盖：已实测 30 / 应测 30 / N/A 0 / blocked 0
- 结果：新票 SIGLA-502~506（mode-aware summary、Account Type、Withdraw、Hide PnL、status/Retry），`Backlog + needs-triage`，Bug 3 / Feature 2；SIGLA-289/290/342 archived 禁 comment；aligned/native-equivalent/intentional-or-na 14 格，gap 16 格
- 关键数值：Web `$308.35 / 2.50% / $7.70 / 0.80x`，Mobile `$343.86 / 8.03% / $7.70 / 0.71x`；PnL 约 `$26` 对齐，证明三项偏差来自旧 projection/formula 而非行情刷新
- 关键补证：Deposit 双端可达；Mobile Withdraw 为明确 stub；Web Account Type 三项完整而 Mobile 无入口；Web Hide PnL 只掩 PnL，Mobile 屏内 state 掩全部值；两次 skeleton 无错误/Retry，stop/relaunch 后恢复
- 尾巴：无 blocker；Web Hide PnL 与 Mobile hide 均恢复关闭，dialog/modal 关闭；共享 AccountModeSummary 2 files / 38 tests 全绿
- 证据：`.scratch/mobile-trade-parity/2026-08-31/account-summary/FINDINGS.md`

### 2026-08-31 · positions

- Web：`https://testnet.sigla.pro/en-US/trade/AVAX` + `/trade/SOL`；17:31–17:56 CST；en-US / dark；desktop 1712×981；ego-browser task 3
- Mobile：最终 `b7f748162e05f6e182ca3ec4f28aa03c0d365ece`（相对 `7d3281977` 仅台账提交，产品不变）；App 1 dev-client；iPhone 17 Pro / iOS 26.5；Metro :8081 cwd=`apps/mobile`
- 身份与 fixture：双端同账号 `forsigner@gmail.com` / `0x6098…4012`；起始/最终 Positions 3、Open Orders 1；SOL/BTC/ETH 三仓，原 ETH OID `58899487626`
- 覆盖：已实测 32 / 应测 32 / N/A 0 / blocked 0
- 结果：新票 SIGLA-507~510（切市场、分享、Funding、行内调杠杆），均 `Backlog + Feature + needs-triage`；SIGLA-494补 Chase Close、SIGLA-500补 Market Close skip 偏好 comment；aligned/native-equivalent 27格，gap 5格
- 关键补证：Mobile Market/Limit Close、Reverse、Entire/Fixed TP-SL、Close All 三仓预览全部无提交实测；Web Funding/Share/coin navigation/leverage action 与 Chase Close 由 live DOM + source 三查确认；Web 全量 238 files / 1682 tests 全绿
- 写动作偏差：Web `skipMarketCloseConfirm` 已开，点击 SOL Market 直接平掉原 `0.94 Short`；立即用 SOL Market Sell `0.94 / Cross5x` 恢复，最终三仓一单，但 entry `106.34→约103.03` 不可恢复；已完整记录并停止后续 Web 写入口点击
- 尾巴：无 blocker；Mobile stop/relaunch 后三仓一单，全部 sheet 清理；BTC/ETH/原 ETH OID 未触碰
- 证据：`.scratch/mobile-trade-parity/2026-08-31/positions/FINDINGS.md`

### 2026-08-31 · open-orders

- Web：`https://testnet.sigla.pro/en-US/trade/SOL`；17:57–18:04 CST；en-US / dark；desktop 1712×981；ego-browser task 3
- Mobile：最终 `b7f748162e05f6e182ca3ec4f28aa03c0d365ece`（相对 `7d3281977` 仅台账提交，产品不变）；App 1 dev-client；iPhone 17 Pro / iOS 26.5；Metro :8081 cwd=`apps/mobile`
- 身份与 fixture：双端同账号；唯一原 ETH Buy Limit OID `58899487626`（`.0100 @ 2300 / GTC / RO No / Filled0%`）全程保护；三仓保持
- 覆盖：已实测 39 / 应测 42 / N/A 0 / blocked 3
- 结果：新票 SIGLA-511~514（Time/Original Size、市场跳转、过滤排序、Modify），均 `Backlog + Feature + needs-triage`；SIGLA-497补父单查看 attached TP-SL；aligned/native-equivalent/intentional-or-na 22格，gap 17格
- 关键补证：Mobile 全字段卡与 Cancel All 单单预览；Web 三 filter、八列排序、Size/Price Modify；Web Size edit 进入 input 后 Escape，未 Confirm；Mobile 未点行内 Cancel / Cancel All confirm
- 尾巴：OO-40~42 blocked-state——不破坏唯一原 ETH 单无法造全局 empty，且缺 Mobile 单 query loading/error→recovery fixture；最终 Open Orders 1、OID 未变
- 证据：`.scratch/mobile-trade-parity/2026-08-31/open-orders/FINDINGS.md`

### 2026-08-31 · execution-management

- Web：`https://testnet.sigla.pro/en-US/trade/BTC` + History TWAP/Chase；14:46–18:18 CST 跨面复用真单闭环；en-US / dark；desktop 1712×981；ego-browser task 3
- Mobile：最终 `b7f748162e05f6e182ca3ec4f28aa03c0d365ece`（相对 `7d3281977` 仅台账提交，产品不变）；App 1 dev-client；iPhone 17 Pro / iOS 26.5；Metro :8081 cwd=`apps/mobile`
- 身份与 fixture：双端同账号 `forsigner@gmail.com`；复用 twapId `17470`（BTC `.002 / 530m / randomize / RO No`）的 Active→Terminate→History；另有历史 ETH TWAP fills；本面无新金融写动作
- 覆盖：已实测 50 / 应测 55 / N/A 3 / blocked 2
- 结果：新票 SIGLA-515（TWAP History 缺 Reduce Only），`Backlog + Feature + needs-triage`；SIGLA-494 补 Chase 执行管理证据；TWAP aligned/native-equivalent 33 格，Chase/RO gap 17 格
- 关键补证：Mobile `sigla://history` 的 TWAP Active/History/Fills 实测；kill/relaunch 后仍回读 `15:13:24 Terminated`；Fills 真实显示 Time/Market/Direction/Price/Size/Value/Fee/PnL；Terminate 位于 Trade/Open Orders 卡，判原生等价
- 尾巴：EM-37/38 blocked-state——缺不影响 Metro/auth 的 Mobile 单 App TWAP query 断连错误与恢复 fixture；Chase 完全缺失是确定 gap，不记 blocker
- 证据：`.scratch/mobile-trade-parity/2026-08-31/execution-management/FINDINGS.md`

### 2026-08-31 · history

- Web：`https://testnet.sigla.pro/en-US/trade/SOL`；18:25–18:30 CST；en-US / dark；desktop 1712×981；ego-browser task 3
- Mobile：最终 `b7f748162e05f6e182ca3ec4f28aa03c0d365ece`（相对 `7d3281977` 仅台账提交，产品不变）；App 1 dev-client；iPhone 17 Pro / iOS 26.5；Metro :8081 cwd=`apps/mobile`
- 身份与 fixture：双端同账号 `forsigner@gmail.com`；Order/Trade/Funding 均有 SOL/BTC/ETH/AVAX 多市场真实行；本面全程只读
- 覆盖：已实测 88 / 应测 98 / N/A 1 / blocked 9
- 结果：新票 SIGLA-516（Order 缺 RO/TP-SL）、SIGLA-517（缺 filters/sorts/Aggregate/一致窗口）、SIGLA-518（Trade 缺 Role）、SIGLA-519（error 冒充 empty），全部 `Backlog + needs-triage`；aligned/native-equivalent 31 格，gap 57 格
- 关键补证：Funding 18:00 三币 Time/Market/Size/Side/Payment/Rate 双端逐项对齐；Trade SOL 同 fills 字段对齐但 Mobile 无 Taker；Order SOL 同 OID 的 Open/Filled 事件对齐但 Mobile 未消费 published RO/TP-SL；portfolio 13 files / 124 tests 全绿
- 尾巴：HI-85~90、94~96 blocked-state——当前账号三表均有大量缓存，且缺不影响 Metro/auth 的 Mobile 单 query loading/true-empty/error→recovery fixture
- 证据：`.scratch/mobile-trade-parity/2026-08-31/history/FINDINGS.md`

### 2026-08-31 · settings-lifecycle

- Web：`https://testnet.sigla.pro/en-US/trade/SOL`；18:33–18:40 CST；en-US / dark；desktop 1712×981；ego-browser task 3
- Mobile：最终 `b7f748162e05f6e182ca3ec4f28aa03c0d365ece`（相对 `7d3281977` 仅台账提交，产品不变）；App 1 dev-client；iPhone 17 Pro / iOS 26.5；Metro :8081 cwd=`apps/mobile`
- 身份与 fixture：双端同账号；三仓一单保持；仅改可逆 locale/grouping 并恢复，零金融写动作
- 覆盖：已实测 64 / 应测 66 / N/A 1 / blocked 1
- 结果：新票 SIGLA-520（Mobile 固定暗色/无 theme）与 SIGLA-521（Size unit 未接共享持久化 store）；SIGLA-469/485/486/500/505 补生命周期证据；aligned/native-equivalent 47 格，gap 17 格
- 关键补证：English→简体中文→kill/relaunch 仍中文→恢复 English；SOL grouping 0.01→0.1→kill/relaunch 仍 0.1→恢复 0.01；trade-settings 7 files / 64 tests、Mobile preference/locale 2 files / 11 tests 全绿
- 尾巴：ST-33 blocked-selector——Size Unit 三项视觉/源码可见，但 gorhom item 无 Maestro a11y/testID，实际 base↔quote↔margin 切换仍未完成；持久化缺口由源码确定并已落 SIGLA-521
- 证据：`.scratch/mobile-trade-parity/2026-08-31/settings-lifecycle/FINDINGS.md`
