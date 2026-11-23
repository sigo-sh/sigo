# SDK Spike 结果记录

> **执行日期**：2026-05-29
> **SDK 版本**：`@nktkas/hyperliquid@0.32.2`
> **环境**：HL testnet (`https://api.hyperliquid-testnet.xyz`)
> **结论**：技术栈可行，Phase 0 可以启动；4 项 PRD-revising 发现（其中 1 项 critical）

## Spike 通过情况

| Spike | 状态 | 关键观察 |
|---|---|---|
| 01 InfoClient | ✅ 通过 | testnet 连通；208 perp universe；isDelisted / onlyIsolated / szDecimals / maxLeverage 字段齐 |
| 02 Order Shape | ✅ 通过 | builder code root-level；positionTpsl 3-order 协同；market = IOC + worst-case limit |
| 03 Cloid | ✅ 通过 | randomUUID 1000 个 1.7ms 全唯一 ✅ 格式合规 |
| 04 Builder Fee | ⏸️ 待商务 | 需要 HL_TEST_USER + HL_TEST_BUILDER；商务定 builder 地址后即可跑 |
| 99 Mids Investigation | ✅ 通过 | 揭露 `allMids` 4 种 key 格式（详见 F1） |

## 关键发现（按严重度）

### F1 — CRITICAL — `allMids` key 格式需严格过滤（PRD §D2 修正）

`allMids` 返回 **2083 keys**，4 种格式：

```
202   命名 perp asset  (BTC / ETH / AAVE / 0G / 2Z ...)
6     mixed-case 'k*'  (kPEPE / kSHIB / kBONK / kLUNC / kDOGS / kNEIRO)  ← thousand-X perps
1742  '@N' 格式        (@1 / @10 / @100 ...)                              ← spot pairs
132   '#NNNNN' 格式     (#102050 / #102051 ...)                            ← 未知（疑似 HIP-3 内部索引）
1     'PURR/USDC' 等   (slash 分隔)                                       ← spot pair 名
```

**含义**：universe 有 208 perp markets，mids 命名+`k*` 合计正好 208 个——**两者一一对应**。

**PRD §D2 修正**：mid 查询必须按 `meta.universe[*].name` 做精确匹配，**严格不要**字符串前缀过滤或正则匹配。否则会把 spot / HIP-3 内部状态暴露到 perp UI。

### F2 — INFO — BTC szDecimals = 5（验证 PRD 假设）

BTC 在 testnet 的 szDecimals = 5（不是 0），含义：
- BTC size 必须是 5 位小数对齐（如 `0.00001 BTC`）
- 价格规则：`min(5 sig figs, 6 - 5)` = `min(5 sig figs, 1 decimal place)`
- 所以 BTC 报价合法值：`50000` ✅、`74064.5` ✅、`74064.50` ✅、`74064.55` ❌（6 sig figs）

**PRD §D2 无需修正**——已经声明「dynamically read szDecimals per-market」。此发现反向印证 PRD 设计。

### F3 — INFO — `k*` 前缀 thousand-X 资产是合法 perp（PRD §D2 case 提示）

`kPEPE` / `kSHIB` 等小写 `k` 开头的资产是 HL 的「thousand-X」永续——价格 × 1000 的杠杆 perp。
PRD §D2 `coin: string` PK 设计已天然支持，**无需修正**。但单元测试 fixture 应该包含至少 1 个 `k*` 资产做边界覆盖。

### F4 — INFO — universe size 与 maxLeverage 分布（测试设计参考）

testnet 208 个 perp，maxLeverage 分布：
- 40x：BTC（单独最高）
- 25x：ETH
- 20x：DYDX
- 10x：SOL / ATOM / BNB / AVAX
- 3x：APT
- 2x：GMT

**PRD §D3 Calculator TDD fixtures 已在 `tdd-fixtures/maintenance-margin.json` 覆盖 max lev 3 / 5 / 20 / 50** —— 覆盖度 OK。

### F5 — MINOR — `#NNNNN` 格式 key 来源不明（建议 PRD 加 explicit ignore）

132 个 `#NNNNN`（102050+ 范围）key 在 mids 中存在但 universe 不包含——可能是 HL 内部 spot 索引或 HIP-3 dex 资产的 fallback 编码。**PRD §D2 应加一句**：mids 中所有非 universe-asset-name 的 key 一律忽略（不仅 `@spot` 和 `xyz:asset` 颜色：分隔，还包括 `#NNNNN` 数字键）。

## Spike 06 — F6 — isolated 减保证金真实地板 = `max(维持保证金, 10% notional)`

> **⚠️ 更正（2026-06-11，以此为准）**：本 spike 的**广播探测结论错了**。真实地板 = **`max(维持保证金, 10% notional)`**，由 **HL testnet 实时 UI 对账 + 我方真实拒绝**钉死：
> - HL「Adjust Margin」弹窗：ETH 仓 current margin **103.45** / Position Value（notional）**51.14** → **available to remove 98.33** = `103.45 − 10%×51.14`。✅ 精确吻合 10% notional 地板。
> - 我方按下方 spike 错误结论实现 `maxReducible = marginUsed − 维持保证金`（≈102.43），HL 直接拒「Position does not have sufficient margin for reduction」。
>
> **spike 广播探测为何被误导**：探测仓 unrealized PnL 较高，而 HL 减保证金地板按 **equity = margin + uPnL ≥ 10% notional** 卡——高 uPnL 仓即便把 rawUsd margin 减到维持保证金，equity 仍 ≥ 10% notional 故 HL 接受，制造「地板=维持保证金」的假象。低 uPnL 仓（如对账那个 +1.14）则 10%×notional 直接 bind。**结论：广播「全部接受」≠ 地板那么低；实时 UI 是更硬的判官。**
>
> 真实地板 = `max(维持保证金, 10% notional)`：高杠杆 coin（mm<10%）10% binds、低杠杆 coin（mm>10%）维持保证金 binds。已钉死 perps `CONTEXT.md` 词条 + `MarginService.maxReducibleMargin`（含实测对账单测）。

---

下面是 spike 广播探测的**原始（已被更正）记录**，保留以备追溯：

> **状态**：⚠️ 结论已被实时 UI 更正（见上）；broadcast 2026-06-11
> **动机**：HL 文档**无闭式 max-reducible 公式**。liquidations 页只给清算地板 `isolated_margin ≥ maintenance_margin`；margining 页「remaining margin ≥ 10% notional」原文是讲【取出 unrealized PnL】、非减保证金上限。三个候选「剩余保证金地板」经验测判定。

**实测数据**（ETH-USDC Long，setLev 20 / maxLev 25，notional 50.733 / marginUsed 52.382）：

| 字段 | 值 |
|---|---|
| 最后被接受的「剩余保证金」 | **1.0147（= F_mm 维持保证金）** |
| 首次被拒的「剩余保证金」 | 无——降序探针 20%→F_mm **全部接受**，未触发拒绝 |
| **判定的真实 floor** | **F_mm 维持保证金**（`notional/(2×maxLeverage)`） |

降序试减 remaining ∈ {20%,15%,12%,11%,10.5%,10%,9.5%,8%,6%,4%,2%,F_mm} × notional **全 ✅ 接受**。

**判读**：
- ❌ `F_10 = 0.10×notional`（5.0733）证伪——减到 9.5% 以下仍接受 → 10%notional 规则只管「取出 uPnL」、不管减保证金（吻合文档原文措辞）。
- ❌ `F_lev = notional/setLev`（2.5366）、`notional/maxLev`（2.0293）均证伪——减到 remaining 2.0293（有效 25x=maxLev）甚至 1.0147（有效 50x）仍接受 → **HL 不按杠杆 cap 减保证金**。
- ✅ `F_mm = notional/(2×maxLev)`（1.0147）= 唯一真实地板。减到剩余=维持保证金 HL 接受（此时 `margin_available=0`、踩清算线），再低才会 `margin_available<0` 必拒。精确吻合 liquidations 页 `margin_available(isolated)=isolated_margin−maintenance_margin≥0`。
- 旁证：该仓 `liquidationPx=null`（~1x 超额保证金，HL 视作不可清算）→ 预览「锚定 HL liq」需处理 null 回退（已记 CONTEXT）。

**落地动作**：
- [x] ~~按 spike 结论实现 `maxReducible = marginUsed − maintenanceMargin`~~ → 实时 UI 对账更正为 `marginUsed − max(maintenanceMargin, 10%notional)`
- [x] perps `CONTEXT.md`「逐仓保证金调整」词条 + `MarginService.maxReducibleMargin` 已按更正公式钉死（含 HL UI 对账单测 98.34≈98.33）

**方法论教训**：签名写路径的边界探测，「broadcast 全部接受」不足以判定地板（uPnL/equity 等隐藏维度会放宽）。**优先用目标产品（HL 官方前端）的实时 UI 显示值做对账**——它把所有隐藏维度都算进去了，比盲扫广播更可靠。

## 后续动作

- [x] 回填 PRD §D2（F1 + F5）—— mids 严格按 universe-name 过滤
- [ ] 商务给定 builder 地址后跑 spike 04（builder-fee 查询）
- [ ] Phase 1 D1.UniverseService 实现时把这 5 类 key 形状做成单元测试（mock `allMids` → 仅 universe-name 子集出现在 D2.PerpMarket）
