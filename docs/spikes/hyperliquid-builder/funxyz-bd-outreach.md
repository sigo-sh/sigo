# fun.xyz BD Outreach — 邮件草稿 + 准备清单

> **目的**：与 fun.xyz 商务接洽，争取 Universal Deposit / Withdraw widget 集成，覆盖跨链入金 + Onramp 法币入金两个通道。
> **关联 PRD**：[`docs/prd/perpetuals/hyperliquid-builder-migration.md`](../../prd/perpetuals/hyperliquid-builder-migration.md) §D5 UniversalDepositWithdrawModal。
> **关联 ADR**：[`docs/adr/0002-migrate-to-hyperliquid-builder.md`](../../adr/0002-migrate-to-hyperliquid-builder.md) §决策 §4「fun.xyz Plan B 双轨」。
> **预期 BD 周期**：4-12 周（提早启动是 Phase 0 即可发的关键原因）。

## 1. 接洽前准备清单（发邮件前必备）

- [ ] **公司基本面**：商户主体（公司名 + 注册地 + KYB 资料）
- [ ] **产品定位**：HL builder 大众化前端（mass-market Hyperliquid builder app）
- [ ] **量级预估**：12 个月内目标 active users / monthly notional volume / weekly active deposits（这些数字直接影响 fun.xyz 商务报价 + 接入优先级）
- [ ] **联系人**：商务负责人邮箱 + 工程对接人邮箱（Privy / SDK 集成会需要工程同事）
- [ ] **域名 / 品牌**：产品上线域名（fun.xyz 会做 referrer 校验）
- [ ] **合规姿态**：本前端**不持有用户资产**——用户资产全程在 Privy / HL 链上，fun.xyz 仅做入金通道（这一点对 fun.xyz 合规审核很重要）

## 2. 第一封 outreach 邮件草稿

> **收件人**：fun.xyz 商务（推测 `bd@fun.xyz` / `partnerships@fun.xyz`；如有 BD 团队 LinkedIn 直接联系优先）
> **主题**：BD Inquiry — Integrating fun.xyz into a Hyperliquid Builder Application

```text
Hi fun.xyz team,

We're building a mass-market Hyperliquid builder application targeting
retail traders who currently struggle with Hyperliquid's USDC deposit flow.
Our core thesis: removing the deposit friction is the single highest-leverage
UX bet for the Hyperliquid ecosystem in 2026.

**Product summary**

- Hyperliquid Perpetuals builder frontend (we earn builder fee per order; we do
  NOT custody user assets)
- Tech stack: Privy embedded wallets (agent wallet pattern per Privy's HL recipe),
  @nktkas/hyperliquid SDK, React 19 + viem + wagmi
- Live target: mainnet cutover in [3-4 months after Phase 0]
- Testnet validation: 7-day soak with full builder flow
- Currently in Phase 0 of a clean-room migration from an older self-hosted DEX
  to Hyperliquid

**Why fun.xyz**

We're integrating Universal Deposit / Withdraw as a tabbed modal with three
funding paths:

1. EVM wallet → bridge → Privy master wallet → Hyperliquid (in-app + native)
2. Cross-chain deposit (any EVM chain) → Hyperliquid (fun.xyz)
3. Fiat onramp → Hyperliquid (fun.xyz)

Paths 2 and 3 are exactly fun.xyz's product-market fit, and we'd like to
embed your widget natively. We've designed our D5 module (in our PRD) around
a Provider pattern so swapping providers is easy — fun.xyz is our first-choice
production provider.

**What we'd like to discuss**

1. Integration model — widget vs SDK vs API; preferred for a Privy-embedded-wallet
   destination?
2. Branding control — can we white-label the widget surface in our product UI?
3. KYC/AML scope — what touches the user vs your service?
4. Pricing & revenue share — both consumer-facing fees and any partner economics
5. Timeline — what does a typical integration look like from contract signing to
   production live?
6. Roadmap — are Hyperliquid-as-destination deposits currently supported, and if
   not, what's the lead time?

**Volume projection (rough)**

- Month 1-3 (post-mainnet): [N] MAU, $[X]M monthly notional
- Month 4-6: [scale-up estimates]
- Year 1 target: [target]

Happy to share full PRD context + product mocks under NDA. Could we book a
30-minute discovery call in the next 2 weeks?

Best,
[Name]
[Title] · [Company]
[Calendar link / contact]
```

> ⚠️ 中括号 `[...]` 是占位符，需要商务侧填入实际数字与联系信息。

## 3. 接洽期关键 trade-off 决策（商务侧需先想清）

| 决策 | 选项 | 影响 |
|---|---|---|
| **白标 vs 共品牌** | A. 完全白标（fun.xyz logo 不显示）<br>B. Co-branded（顶部小 logo 显示「powered by fun.xyz」）| 白标商务议价空间大但报价高；共品牌通常更容易拿到 |
| **入金费率分成** | A. fun.xyz 收全部 spread；B. 我们分成 X% | 直接影响商务报价；ADR 决策建议 v1 不追求 spread share，先把通道跑通 |
| **KYC 流程归属** | A. fun.xyz 全负责（用户离开我们 app 完成 KYC）<br>B. 我们前置 KYC 用户身份后传给 fun.xyz | A 阻力小、retention 差；B retention 高但合规复杂 |
| **fallback 通道** | 仅 fun.xyz 单一通道；多通道 fail-over | 单通道商务议价空间大但风险高；ADR §决策 §4 已要求 fail-over Plan B（HL native bridge） |
| **失败 fallback** | fun.xyz 商务谈崩或集成延期 → 仅暴露 Path 1（EVM 钱包 → HL native）作为 v1 入金通道 | PRD §S11 已设计 Provider pattern，可在主品 launch 后追加 fun.xyz |

## 4. 跟进时间线（建议）

| 周次 | 动作 | 阻塞 / 不阻塞 Phase 0 |
|---|---|---|
| Week 0 | 邮件发出（本草稿） | 不阻塞 — Phase 0 可并行启动 |
| Week 1-2 | 30 分钟 discovery call | 不阻塞 |
| Week 2-4 | 商务报价 + NDA + 技术 deep dive | 不阻塞 Phase 0；可能阻塞 Phase 3 D5 实施 |
| Week 4-8 | 合同谈判 + 工程对接 | **可能阻塞 Phase 3** |
| Week 8-12 | 集成 + UAT | **阻塞 mainnet cutover** 如果作为 v1 必备通道（建议改为 v1.1 上 fun.xyz，v1 先上 Path 1） |

**关键建议**：v1 mainnet 主路径不依赖 fun.xyz 上线；只暴露 Path 1（HL native bridge），把 fun.xyz 通道设计为「BD 完成后 1 周内可上线」的 Provider 注入，不卡 cutover 时间线。

## 5. 备选方案（fun.xyz 不能合作的话）

按市占率 + 与 HL 兼容度排序：
- **LI.FI**：跨链 bridge aggregator，与 Privy 已有集成范例
- **0x Universal Router**：跨链 swap + onramp
- **Squid**：基于 Axelar 的跨链
- **Onramp 法币**：Stripe / MoonPay / Transak / Ramp Network 单独接

Provider pattern 一旦落地（PRD §D5），多接一两个 provider 工程成本约 1-2 天/个。

## 6. 内部记录

- 发邮件时间：__（待填）__
- 商务接洽人：__（待填）__
- 第一封回复时间：__（待填）__
- 关键节点：__（待填）__
