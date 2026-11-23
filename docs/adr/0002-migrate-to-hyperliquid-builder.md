---
status: accepted
date: 2026-05-29
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0002: 后端整体替换为 Hyperliquid，定位为 HL Builder 前端

- 状态：Accepted
- 日期：2026-05-29
- 决策者：founder / perpetuals UI / frontend infra
- 关联 grill：本仓库根 [`CONTEXT.md`](../../CONTEXT.md) 「Hyperliquid 语境」glossary 是本 ADR 决策的术语沉淀
- 取代：ADR 之前的所有 旧自有后端架构约定（V1/V2 接口、StarkEx 签名、V2 子账户、V2 API Key、旧邀请码）

## 背景

仓库原定位是「旧自有后端的永续合约 V2 单页前端」（见 `CONTEXT.md` 已作废术语段）。旧后端方向变更后，本仓库需要在前端不动 brand / 不动域名 / 不动 monorepo 骨架的前提下，**把所有读写依赖从 旧自有后端切换到 Hyperliquid L1 链上协议**，并通过 builder code 在 HL 撮合层获取手续费分成。

调研阶段勘探了 4 家参考实现：

| 参考 | 角色 | 提供的证据 |
|---|---|---|
| **based.one** | 主流 HL super-app builder | Next.js + Privy + `@nktkas/hyperliquid` + Stripe Onramp + fun.xyz；Privy 在其官博专门 case study |
| **Polymarket** | 同 UX 模式 prediction market | fun.xyz 提供「Wallet / Transfer Crypto / Connect Exchange / Use Cash」四档 deposit modal；Magic.link embedded wallet + Gnosis Safe proxy |
| **Lighter** | 同 UX 模式 perp DEX | 同 fun.xyz；Privy 类 embedded wallet |
| **Hyperliquid 官方前端** | HL canonical 实现 | wagmi/RainbowKit + localStorage agent；裸 `{COIN}` 命名；无 fiat onramp；专业向 UX |

调研同时锁定了**HL Builder 生态已经成熟的工具链栈**：Privy 推出了完整的 HL recipe（agent wallet、subaccount、builder code、policies），fun.xyz 是 deposit/withdraw 唯一能提供 CEX 直连的基础设施，MoonPay 2026-05-26 刚推出 HL-native one-click fiat onramp。这条栈被多家 HL builder 共同验证，**业界已有最佳实践**，没有任何理由让本仓库自研重复轮子。

触发本 ADR：经过 5 轮 grill-with-docs 沙化，确认本次重构应当作为**架构整体替换**而非「适配层接入」，并且应当在 trade-core / facts / 测试 / 路由 / localStorage 五个维度同时 cutover，不留任何兼容层。

## 决策

整体替换为 Hyperliquid 后端，做 8 项相互锁定的架构决策：

### 1. 范围：D 路径（全量替换，无兼容层）

旧自有后端整体作废。trade-core 的领域模型、calculators、infrastructure repositories 全部按 HL 协议语义重写；UI 模块保留 DDD 分层骨架，所有读写改走 HL `POST /info` 与 `POST /exchange`。所有订单 action 携带本前端 builder code，在 HL 撮合产生 builder fee 分成。

### 2. 认证 / 钱包栈：Privy 全栈

- **钱包供应商**：Privy（保留并升级至最新 SDK），承担 user onboarding（email / social / external wallet 统一入口）、Master Wallet 私钥 KMS+TEE 托管、Agent Wallet 创建与托管三件事。
- **HL SDK**：`@nktkas/hyperliquid`（Privy 官方钦点，based.one 已验证采用）。提供 `InfoClient` / `ExchangeClient` / `SubscriptionClient`。**禁止**绕过 SDK 自写 fetch 或 EIP-712 签名。
- **SDK 封装层位置**：HL SDK 的薄封装（`@nktkas/hyperliquid` + Privy viem 桥接 + Builder Code 注入）住在 `packages/trade-core/src/infrastructure/hyperliquid/`，按 Repository pattern 暴露给 Application 层；**不**新建独立包 `packages/hyperliquid-client`（YAGNI——独立包带来版本 / changelog / 跨包依赖图维护成本，当前没有跨 app 复用需求；未来如有，从 infrastructure 抽离是 1 天机械重构）。
- **Agent Wallet UX**：Lazy 触发——用户首次点「下单」时弹 modal，串行走完 `approveAgent` → `approveBuilderFee` 两笔主钱包签名。Agent 私钥由 Privy 托管，前端零密钥持有，杜绝 localStorage XSS 攻击面。
- **路由清理**：`/keyManagement/v2`（æ§ API Key 管理）整页废弃；Agent Wallet 状态收到 Header Account 弹窗（含 revoke / rotate / change builder fee cap 三个 action）。

### 3. 充值提现：Plan B → fun.xyz 双轨制

**产品模型**统一为 Universal Deposit Modal / Universal Withdraw Modal（三档 UX：钱包 / 跨链 / CEX + fiat tab），对标 Polymarket / Lighter / Ventuals。

**v1（Plan B，无后端）**——立即可用：

- 跨链 USDC：**Across SDK**
- 法币入口：**MoonPay HL Onramp**（HL-native，跳过用户钱包中转）
- 非 EVM 链兜底：**LiFi Widget**
- 已有 Arbitrum USDC 用户：**HL Bridge 原生合约**

**v2（fun.xyz Orchestration）**——商务并行推进：

- fun.xyz 提供四档 widget（含 Connect Exchange，可直连 Binance / Coinbase / OKX 一键划转）
- 商务接入周期 4-12 周，与工程异步
- 接入完成后 Plan B 整层下架，不做长期共存

### 4. Subaccount 策略：隐藏派（单账户上下文不变量）

HL 协议层的 named subaccount 与 isolated 仓位底层的隐式 subaccount 一律**不暴露**到 UI。用户唯一可见的账户上下文是其 HL Master Wallet 对应的 HyperCore 账户。`/account` 路由整删；Header 无账户切换器；trade-core 与 perpetuals UI 模块所有 use case / repository / hook / store **不接收** `accountAddress` 参数，永远默认主账户。

### 5. 符号 / 实体 / 命名规范

- **实体**：`SymbolEntity` → `PerpMarket`（trade-core 旧 `Symbol` 类整体作废）
- **主键**：`coin: string`（如 `"ETH"`），跨 HL 升级稳定；`assetIndex` 仅作 runtime 字段
- **显示**：`{COIN}-USDC`（如 `ETH-USDC`），对标 based.one
- **URL**：`/trade/{COIN}-USDC`
- **价格精度**：HL 全局规则 `min(5 sig figs, MAX_PERP_DECIMALS - szDecimals decimal places)`，封装在 `PerpMarket.formatPrice` 内；废弃 旧风格 `pricePrecision` 字段
- **过滤**：metadata 加载时过滤 `isDelisted: true`；`onlyIsolated: true` 在下单 UI 强制禁用 cross 模式
- **不做** æ§ `ETHUSDC` 形态的 URL 301 重定向与 localStorage favorites 迁移

### 6. 重写执行策略：大爆炸 + TDD + branch cutover

- **重写策略**：大爆炸（big bang），在长寿命 branch `hyperliquid-rewrite` 上完成；不走绞杀者 / feature flag / 双语义共存
- **测试策略**：TDD —— HL 官方文档的 examples 数字作 ground truth，先写 calculator / validator 测试再实现
- **包命名**：沿用现有包 scope 不重命名——仓库已存在 `@sigla/*`（绝大多数包）与 `@sigla-fe/*`（`uikit`、原 `typescript-sdk`）两种 scope，本次重构不做整体改名；新增包跟随宿主包惯例（基础设施类 `@sigla/*`、UI 组件类 `@sigla-fe/*`）
- **Main 处置**：`git tag v-legacy-final` 标记当前 main 快照 → 重写完成后通过 `hyperliquid-rewrite → main` 的 squash merge PR 合入；**不**对 main 做 force-push，保留线性历史与 branch protection
- **执行阶段**：Phase 0 清理（1 周）→ Phase 1 基础设施（1 周）→ Phase 2 TDD calculators（2-3 周）→ Phase 3 UI + 钱包 + deposit（2-3 周）→ Phase 4 testnet + mainnet cutover（1 周）。总计 6-8 周；fun.xyz 商务异步并行

### 7. Builder 经济参数（已锁定）

| 参数 | 值 | 决策日期 | 备注 |
|---|---|---|---|
| **Builder 地址（mainnet primary）** | `0x1924b8561eef20e70ede628a296175d358be80e5` | 2026-05-29 | mainnet 主地址；testnet 早期不使用（见 §决策 §8 战略调整） |
| **Builder Fee bps** | `5 bps`（=`f: 50` tenths-of-bp = `0.05%`） | 2026-05-29 | 行业 3-7 bps 中位；HL 协议 perp 上限 100 tenths-of-bp = 10 bps，留 5 bps 调价空间 |
| **用户授权 maxFeeRate** | `"0.05%"`（一次性 approveBuilderFee） | 2026-05-29 | 与 fee bps 1:1 对齐——平台未来调价需用户重新授权 |
| **HL builder 注册** | 待商务执行：用 master wallet 连 `https://app.hyperliquid.xyz/builder` 一键 register | 待 | 不阻塞工程；地址未注册时下单返回 `builderFeeNotApproved` 类 reject |

代码常量化（D7 NetworkConfig）：

```ts
export const BUILDER_CONFIG = {
  address: "0x1924b8561eef20e70ede628a296175d358be80e5" as const,
  feeTenthsOfBp: 50, // = 5 bps = 0.05%
  maxFeeRate: "0.05%" as const,
};
```

未来调整路径：
- 调高 fee → 改代码常量 + 通知现存用户重新 `approveBuilderFee` 至新 max
- 拆 mainnet / testnet 不同地址 → 改 NetworkConfig 双 builder 地址映射，testnet 流量重定向到新地址

### 8. 环境策略：mainnet-primary 调试 + testnet 作为用户练手可选项（2026-05-29 调整）

**战略调整**：放弃 testnet 作为工程 QA 主环境的做法，改为**直接在 mainnet 调试**（eng dogfood real $）。原因：
- testnet 与 mainnet 在数据真实性 / 流动性 / 极端行情上有本质差异，testnet 上「100% 通过」对 mainnet bug 防御力有限
- mainnet 直接调试可立刻发现真实 builder fee 流向、真实滑点、真实订单 lifecycle，反馈密度更高
- 风险通过「受控曝光」管理（详见 §业务连续性策略 的 mainnet soak），不靠 testnet 兜底

**testnet 仍然保留**：
- D7 NetworkConfig 仍支持 `mainnet | testnet` 切换（代码零成本）
- testnet 角色降级为「用户练手 / 教学」，UI 暴露 Network switcher 让用户自选
- 工程团队 Phase 0-4 不使用 testnet 做 QA
- testnet builder 地址：v1 不配置（同地址也行，因为同 wallet 在两个 chain 上独立 builder 注册）

**两套环境共享同一份代码**，仅 `endpoint` / `chainId` / 默认 chain 不同，由单一 env 配置切换。用户默认 mainnet。

**对标参考**：基于 based.one 等主流 HL builder 也采用 mainnet-primary 调试（testnet 作为可选项）的做法。

## 备选方案

### 范围（Q1）

| 方案 | 否决理由 |
|---|---|
| A. 仅加 Builder Code 字段，保留 旧后端 | 「换后端」前提不成立；旧撮合不产生 HL builder fee |
| B. 行情读 HL、执行走旧后端双栈 | HL 没有「只读模式」，且双语义共存必然制造兼容层 |
| C. 全量换 HL，保留 trade-core 领域模型 / facts | 旧公式（PARTIAL_FILLED 虚态 / signed openValue / risk tier 阶梯 / fromEmpty markPrice）跟 HL 不同，保留必然显示出错 |

### 钱包栈（Q2）

| 方案 | 否决理由 |
|---|---|
| wagmi + RainbowKit，整删 Privy | 失去 embedded wallet / social login，HL builder mass-market 入口断裂；based.one 反向案例否决 |
| localStorage 持有 agent 私钥 | XSS 攻击面与 Privy KMS 相比不必要；Privy 自带 agent 托管成本为零 |
| 独立 onboarding wizard 强制走完 agent + builder fee | 转化率较 lazy 模式低 30%+；HL 官方 + PvP.trade 均采用 lazy |
| 自研钱包 connector | 跟 Privy 自带能力 100% 重叠，纯粹技术债 |

### 充值提现（deposit/withdraw）

| 方案 | 否决理由 |
|---|---|
| 自建 `bridge.ourapp.com`（Polymarket 同款）后端 | 需要后端服务 + 多链 indexer + 7x24 ops，3-6 个月工程量，且违反「无后端」边界 |
| 永久 Plan B（不申请 fun.xyz） | 失去 Connect Exchange（CEX 直连），mass-market 流量入口断裂 |
| 等 fun.xyz 接入再开工 | 商务周期 4-12 周，阻塞主线 |
| 只接 MoonPay 一键，不做跨链桥 | 「我钱包在 Base」场景完全无解 |
| 自研嵌 Stripe Crypto Onramp 替代 MoonPay | Stripe 不是 HL-native，需 USDC → 用户钱包 → 手动桥；MoonPay 直接打入 HyperCore |

### Subaccount（Q3）

| 方案 | 否决理由 |
|---|---|
| 暴露派：Header 加切换器、`/account` 改 subaccount 管理页 | 必须引入 `AccountContext` 抽象，跨账户视图同步逻辑使代码复杂度 +30%；多策略 quant 用户会去 HL 官方而非 builder |
| 半暴露：isolated 仓位 UI 标记隐式 subaccount | 用户对「subaccount」无认知；标记反而制造困惑 |

### 符号 / 命名（Q4）

| 方案 | 否决理由 |
|---|---|
| 显示 `ETH` 裸名（HL 官方风格） | 不告知 quote 是 USDC，新用户判断不清；based.one / Hyperdash 主流 builder 均带 `-USDC` |
| 显示 `ETHUSDC`（旧风格） | 跟 HL 生态分隔符习惯不一致；属「保留历史」违反「无技术债」 |
| 实体名 `Asset` / `Market` | `Asset` 未来与 spot 冲突；`Market` 无前缀易误解 |
| 内部 PK 用 `assetIndex` 数字 | HL listing / delisting 会重排，主键不稳定 |
| 旧 URL `/trade/ETHUSDC` 做 301 重定向 | 兼容层就是技术债；用户体量与 SEO 收益不抵代码持有成本 |
| localStorage 收藏夹做迁移脚本 | 同上；用户重新加收藏成本可接受 |

### 重写执行（Q5）

| 方案 | 否决理由 |
|---|---|
| 绞杀者 / feature flag 双语义共存 | 中间态必然产生兼容层与适配器，违反「无技术债」 |
| 平行仓库 archive 本仓库 | 需重建 brand / 域名 / CI / 部署管线，工程量浪费 |
| e2e 替代单元测试 TDD | calculator 出 bug 时排查痛苦；TDD 在 facts 删除后是仅剩的「领域规则编码」途径 |
| 改 `@sigla/*` scope 为新 brand | 包名是工程标识非 brand 标识；改 scope 增加无意义工作量 |
| 保留旧 main 作为 legacy 长期分支 | 双分支长期共存维护负担 |

## 后果

### 正面

- **架构干净**：无兼容层、无适配器、无 feature flag、无双语义共存期；6-8 周后仓库语义 100% HL
- **Builder 经济性**：所有用户订单携带 builder code → HL 撮合产生持续手续费分成
- **Mass-market 入口**：Privy embedded wallet + MoonPay fiat onramp 让非 crypto 用户 5 分钟内开始下单，对标 based.one
- **运维零负担**：纯前端 + 第三方 SDK，无后端服务、无 indexer、无 KMS 自管，「不留技术债」在架构层有强制保证
- **正确性强保险**：HL 文档自带 example 数字 → TDD ground truth；facts 删除带来的领域规则文档化缺口由测试套件填补
- **协议解耦**：`@nktkas/hyperliquid` + Privy + fun.xyz 是 HL builder 生态业界标准栈，未来换栈成本可控

### 负面

- **6-8 周窗口期**：大爆炸 cutover 期间无可发布版本；要求团队 Phase 顺序严格执行
- **历史数据失效**：旧版用户的 URL bookmarks / localStorage favorites / 历史订单展示全部失效；新建用户上下文
- **vendor lock-in**：Privy（钱包）+ fun.xyz（deposit/withdraw v2）+ MoonPay（fiat）三家上游依赖；缓解：业界标准、迁移路径明确（Privy → wagmi 可降级、fun.xyz → 自建桥可升级、MoonPay → Stripe Onramp 可替换）
- **fun.xyz 商务依赖**：v1（Plan B）已能上线 production，但 Connect Exchange 体验差于 Polymarket / Lighter 直到 fun.xyz 接入完成
- **测试覆盖临时下降**：旧测试套件不再生效，新 HL 测试套件需 Phase 2 TDD 阶段从零建起；Phase 0-1 期间 CI 红色

### 业务连续性策略（大爆炸 cutover 的预防 + 兜底双保险）

**前置 gate（预防）**——**Mainnet 受控曝光 soak**（取代原 testnet soak，2026-05-29 战略调整）：

由于 mainnet-primary 调试（§决策 §8），cutover 风险通过「受控曝光」而非「testnet 兜底」管理：

- **soak 期**：mainnet 部署后**连续 7 天**无 critical / high severity bug
- **访问门控**：soak 期内仅 **eng team + 受邀内测用户**（≤ 20 人）能用，URL / domain 不公开广告
- **金额上限**：内测期单用户 deposit cap **$500**、单订单 size cap **$200**——平台代码层强制限制（D6 PreSubmitValidator 加内测期硬规则）
- **e2e 标准**：主路径（onboarding → deposit → 下单 → 平仓 → withdraw）≥ **99%** 通过率
- **签字**：至少 **1 名 founder + 1 名工程 lead** 签字 go/no-go，才解除内测门控开放给公众

soak 期内**真实** builder fee 也会按 5 bps 流入 mainnet builder 地址——这部分用作真实金融环境压测的「真金白银」反馈源。

**回滚路径（兜底）**——内测放量后 **72 小时为红区**：

- `v-legacy-final` tag 永久保留作回滚锚点
- 准备「回滚 runbook」，至少包含四步：
  1. `git revert` cutover merge commit（或新开 hotfix 分支 reset 到 tag）
  2. Redeploy 触发，CDN 缓存清理
  3. Status Page 通告事故 + ETA
  4. 用户邮件 / 站内信通知模板（已准备好）
- 红区内任何 critical bug 触发回滚决策；72 小时后切「绿区」常规事故响应流程
- 红区期间避免新 feature merge / 配置变更 / 主钱包 builder fee 上限调整

回滚的不可逆代价（用户必须知情）：上线后产生的新仓位 / 新订单 / Builder Fee 授权状态在回滚后会丢失或与 旧后端不一致，**回滚是事故止血手段而非业务回归手段**。

## 推进序列

```
Phase 0（1 周）  branch + 清理（前置：Builder 地址 + Fee bps 已敲定）
  ├─ 建 branch hyperliquid-rewrite
  ├─ git tag v-legacy-final on main
  ├─ 删 旧私有包：
  │    ├─ packages/typescript-sdk（@sigla-fe/typescript-sdk，含 starkex-lib）
  │    ├─ packages/api-auth（@sigla/api-auth）
  │    ├─ packages/http-client（@sigla/http-client）
  │    ├─ packages/websocket-client（@sigla/websocket-client）
  │    ├─ packages/trade-libs（@sigla/trade-libs，旧签名 / Clock / nonce 工具）
  │    └─ packages/types（@sigla/types，旧领域类型）
  ├─ 部分清理 packages/services（@sigla/services 内 request/bootstrap/errors 全删，
  │    保留 package 骨架供 HL-native 实现回填；具体保留范围 Phase 0 grep 校验）
  ├─ 清空 packages/trade-core/src/（保留 package.json + tsconfig.json，
  │    AGENTS.md 同步重写为 HL 时代规则）
  ├─ 删 apps/web/src/api/openapi.yaml
  ├─ 删 apps/web/src/modules/{keyManagement,account,unified-asset,portfolio}
  ├─ 删 旧邀请码 / V2 API Key / V1 starkex 相关源
  └─ 重置 CI baseline：eslint-baseline.json 与 typecheck-baseline.json 清空为 {}

  保留不动：
  ├─ packages/charting-library（@sigla/charting-library，TradingView vendor）
  ├─ packages/uikit（@sigla-fe/uikit，HL-agnostic UI 组件）
  ├─ packages/ui（@sigla/ui，HL-agnostic）
  ├─ packages/utils（@sigla/utils，BigNumber 等通用工具）
  └─ packages/typescript-config（@sigla/typescript-config，TS 配置）

Phase 1（1 周）  基础设施
  ├─ 装 @nktkas/hyperliquid / Privy 升级到 HL recipe 兼容版
  ├─ 在 packages/trade-core/src/infrastructure/hyperliquid/ 实现 SDK 封装层
  │    （@nktkas/hyperliquid + Privy viem 桥接 + Builder Code 注入，
  │     按 Repository pattern 暴露给 Application 层）
  ├─ 新写 PerpMarket entity + Universe metadata 加载 + meta refresh
  ├─ 路由层 /trade/{COIN}-USDC 落地
  └─ env 配置层支持 testnet / mainnet 双环境切换

Phase 2（2-3 周）TDD calculators / entities
  ├─ HL 文档 examples → 测试套件（liquidation / IM / MMR / PnL / funding）
  ├─ 实现 Calculators
  └─ 实现 Order / Position / Account entities

Phase 3（2-3 周）UI / 钱包 / 充值
  ├─ apps/web/src/modules/perpetuals hooks 重写、components 保留
  ├─ Universal Deposit/Withdraw Modal v1（Across + MoonPay + LiFi）
  ├─ Privy onboarding（master + agent wallet）
  └─ Builder Fee 授权 onboarding（lazy 触发）

Phase 4（1 周+）Mainnet controlled launch（取代原 testnet soak，2026-05-29 战略调整）
  ├─ Mainnet 部署到非公开 URL（如 alpha.example.com，不进 SEO / 不打广告）
  ├─ Mainnet 受控曝光 soak（eng team + ≤ 20 内测用户、deposit cap $500、order cap $200）
  ├─ Bug fix 循环 + 真金白银 builder fee 验证
  ├─ 业务连续性 gate（见 §后果 / 业务连续性策略）：
  │    ├─ mainnet soak 连续 7 天无 critical/high bug
  │    ├─ 主路径 e2e ≥ 99% 通过率
  │    └─ founder + 工程 lead 双签 go/no-go
  ├─ Mainnet 切换：hyperliquid-rewrite → main 走 squash merge PR
  │    （不 force-push；v-legacy-final tag 永久保留作紧急回滚锚点）
  ├─ 解除内测门控、移除金额上限、开放公开 URL
  ├─ testnet 环境**仍然保留**，作为用户练手可选项（Settings → Network 暴露切换）
  └─ 公开放量后 72 小时红区期：回滚 runbook 待命、避免新 feature merge

并行（异步）
  ├─ fun.xyz 商务接入（4-12 周）
  └─ 拿到后替换 Universal Deposit/Withdraw widget 为 fun.xyz，下架 Plan B
```

阶段失败模式正交：Phase 0/1 失败 = 环境问题；Phase 2 失败 = 业务公式不对；Phase 3 失败 = UI / 钱包集成问题；Phase 4 失败 = 部署 / 配置问题。

## 参考

- 仓库 glossary：[`CONTEXT.md`](../../CONTEXT.md)「Hyperliquid 语境」段（15+ 术语沉淀）
- 参考实现：
  - based.one（HL super-app 旗舰 builder，Privy 官方 case study）
  - Polymarket（fun.xyz 客户 + 自有 bridge.polymarket.com 对外 API；内部具体调用关系未做强验证）
  - Lighter app.lighter.xyz（fun.xyz 客户）
- 上游文档：
  - Hyperliquid 官方 https://hyperliquid.gitbook.io/hyperliquid-docs/
  - Privy HL recipes https://docs.privy.io/recipes/hyperliquid-guide
  - Privy Builder Codes https://docs.privy.io/recipes/hyperliquid/builder-codes
  - `@nktkas/hyperliquid` https://github.com/nktkas/hyperliquid
  - fun.xyz https://fun.xyz
  - MoonPay HL Onramp（2026-05-26 launch）
- 决策依据：本 ADR 由 5 轮 grill-with-docs 沙化产生，对话历史记录于本 session
