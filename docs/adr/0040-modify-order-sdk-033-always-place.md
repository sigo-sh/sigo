---
status: accepted
date: 2026-06-26
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 改单升 @nktkas/hyperliquid 0.33 并统一 always_place=true 对齐官方平价

为把 Open Orders 表格的 inline 改单做成对齐官方 `app.hyperliquid.xyz` 的体验，需要让 HL `modify`
action 携带顶层 `a`（always_place）。2026-06-26 用 agent-browser 接 9222 实测官方 testnet 改单，抓到
`POST /exchange` body 为 `{ type:"modify", a:true, oid, order:{...} }`——官方对挂单改单一律带
`always_place=true`。而本仓钉死的 `@nktkas/hyperliquid` 0.32.2 的 `modify` action schema **不暴露**
顶层 `a`，省略即等价 `always_place=false`（HL 文档：false 模式下新单必须是 non-trigger 且 TIF=ALO，
或不可成交的 GTC 且 TIF 被强制改为 ALO）。0.33 起 SDK 才把 `a: optional(literal(true))` 补进 modify。

**决定**：把全部 ship 的包（`shared-kernel` / `hyperliquid-auth` / `perps` / `spot` / `outcome` /
`apps/web`）的 `@nktkas/hyperliquid` 从 0.32.2 升到 0.33.1，做成单一版本；并在唯一写入点
`PerpsExchangeRepository.modifyOrder` 统一给 modify order body 带 `always_place: true`，覆盖**两条**改单
路径——新的表格 inline 改单与既有的图表拖线改单（ADR-0039）。隔离 spike `docs/spikes/.../sdk-spike`
不 ship，保持 0.32.2 不动。

这样 Sigla 作为 HL 的下游第三方平价客户端，改单语义（保留原 GTC、任意改价不被强制 ALO、cancel 竞态失败
仍放新单）与官方一致，而不是停在 0.32.2 的隐含 false 语义、让穿价改价被 HL 拒、让 GTC 被悄悄改写成 ALO。

## Considered Options

- **停在 0.32.2、接受 false 语义**：改单功能本身能跑（size 改单不受影响），实现最小、不碰 SDK。但
  改价穿价会被 HL 拒、GTC 被强制 ALO——与官方平价行为分叉，且和已上线的图表改单一样留着这个隐含限制。
- **只升 `apps/web` 一个包**：曾被误以为足够，实则 `features/perps` 仍从自己声明的 0.32.2 解析 SDK，
  改单拿不到 `a`；且 0.32.2 / 0.33.1 双版本并存是 split-brain（WS 类型/行为可能不一致）。
- **绕过 typed SDK、自拼带 `a:true` 的 low-level action**：能在 0.32.2 上拿 always_place，但破坏「写路径
  只走 `@sigla/shared-kernel` SDK 封装」的架构铁律，blast radius 比版本升级更糟。
- **（采纳）全仓升 0.33.1 + 统一 always_place=true**：一次性对齐官方平价、单一 SDK 版本、唯一提交点统一语义。

## Consequences

- 0.33 的 breaking change 实际只砸中三处，均做行为保持修复：① `hyperliquid-auth/OnboardingEngine`
  的 `extraAgents().validUntil` 由 `number` 变 `number|null`——port 类型放宽、映射处 `?? Infinity`
  （无到期 agent 视为永不过期，守 alive 语义）；② `spot` / `outcome` 的 `spotClearinghouseState().balances`
  变联合（新增 builder/EVM dex 余额 `coin:`+${n}`` 无 `token`）——`"token" in b` 守卫只留标准 spot 余额，
  保留升级前行为。其余订阅 API（`failureSignal` 删除等）本仓未使用，无影响。
- `validUntil ?? Infinity` 落在 onboarding / 签名活路径上，必须进 testnet QA 清单复跑。
- 0.33.1 要求 Node ≥22.12.0 且 ESM-only；本仓 runtime 已满足（package.json `engines` 仍写 `>=18`，
  未随本次收紧，如需对齐应另议）。
- `PerpsExchangeRepository.modifyOrder` 成为 always_place 的唯一注入点；图表与表格两条路径行为天然一致，
  不存在两套改单语义。
- 改单签名实下（oid 是否保留、盘口排队是否变、穿价改价是否如官方立即成交）HL 文档未明，须 testnet spike 实测。
