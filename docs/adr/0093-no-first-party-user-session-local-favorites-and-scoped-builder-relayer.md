---
status: accepted
date: 2026-08-11
supersedes: []
amends:
  - 0068-prediction-first-party-builder-signing-endpoint
  - 0080-user-data-d1-foundation-and-worker-runtime
  - 0092-web-login-two-legs-privy-email-and-self-hosted-wallet-connectors
superseded_by: []
amended_by:
  - 0096-strategy-studio-identity-master-address-siwe
  - 0196-web-desktop-login-external-wallet-and-sigla-app-pairing
  - 0205-mobile-user-favorites-offline-sync-and-item-level-merge
codified_in: []
---

# 0093. 暂不建设第一方用户会话：收藏本地化，Builder Relayer 单独限域

Date: 2026-08-11

## Status

accepted。关联 [#105](https://github.com/berthlab/berth/issues/105)、[#123](https://github.com/berthlab/berth/issues/123)、[#124](https://github.com/berthlab/berth/issues/124)。

> **2026-08-16 修订**：[ADR-0096](./0096-strategy-studio-identity-master-address-siwe.md) 按本文 Consequences 预留的出口条款**部分 supersede** Decision 1（不建设第一方用户会话）——Strategy Studio 作为首个账号级跨设备数据需求，重启第一方身份体系（owner = master 钱包地址 + 自签 SIWE）。Decision 2（收藏本地化）、Decision 3（Builder/Relayer 分治限域）、Decision 4（发布解耦）继续有效。

> **2026-10-22 修订**：[ADR-0189](./0189-mobile-user-foundation-stable-identity-and-social-profile.md) 进一步部分 supersede Decision 1，为 Mobile 个人资料与关注关系建立第一方用户身份和会话；不迁移 Strategy Studio 的身份约定。Decision 2、3、4 继续有效；后端已实现，远端部署与 Mobile 接线尚未完成。

> **2026-10-26 修订**：[ADR-0196](./0196-web-desktop-login-external-wallet-and-sigla-app-pairing.md) 让 Web / 桌面接入 ADR-0189 的 users 会话：外部钱包连上后签 SIWE。
> **2026-10-27 修订**：[ADR-0205](./0205-mobile-user-favorites-offline-sync-and-item-level-merge.md) 仅在 Mobile 已登录用户收藏的范围内部分 supersede Decision 2：新增跨设备收藏、显式导入与离线逐项合并。该决定尚未实现；Web 与未登录本机收藏继续沿用本文规则，Decision 3、4 继续有效。

本 ADR **部分 supersede** [ADR-0092](./0092-web-login-two-legs-privy-email-and-self-hosted-wallet-connectors.md) D6 与 D12 的三单元原子发布要求，**部分 supersede** [ADR-0068](./0068-prediction-first-party-builder-signing-endpoint.md) 的 Privy 会话门控 Addendum，并**部分 supersede** [ADR-0080](./0080-user-data-d1-foundation-and-worker-runtime.md) 中当前收藏/user-data 的 D1 落地决策。ADR-0080 的总原则“后端永不成为金融权威源”继续有效。

## Context

ADR-0092 原计划用 SIWE 换 Sigla 自签 HS256 JWT：外部钱包借此访问 `/api/builder/sign`，收藏与 user-data 同时把身份轴从 Privy DID 改成钱包地址。该方案会为两个需求引入一套第一方用户会话：challenge/session 两个端点、token 持久化、两壳接线、D1 主键迁移，以及 web/server/mobile 同批发布。

重新沿当前代码拆开三条链路后，原合并前提不成立：

- Prediction CLOB 下单直接由用户钱包派生 L2 credentials 并向 Polymarket 提交，builder attribution 是公开 `builderCode`，不调用 Sigla 后端。
- gasless deploy/approve/withdraw 需要的是 Polymarket Builder/Relayer HMAC；Privy token 只是 Sigla 为保护远程签名器自行加的门，不是协议要求。
- 收藏是低价值本地偏好；当前没有真实用户，也没有必须跨设备同步的产品要求。

为上述三件事建设通用用户身份与长期 JWT，复杂度与用户多一次签名的成本都不成立。

## Decision

### 1. 不建设第一方用户会话

- 不新增 `/api/v1/auth/challenge`、`/api/v1/auth/session`。
- 不引入 SIWE、Sigla 自签 JWT、refresh token、用户表、Privy DID→address 身份轴或 session token storage。
- Privy 继续只服务邮箱 OTP 与 embedded wallet 托管；Privy access token 不作为 Sigla 业务身份的长期方向。
- 外部钱包腿完全不经 Privy；邮箱腿使用 Privy session 是钱包供应商内部能力，不等于 Sigla 后端用户体系。

### 2. 收藏改为纯前端能力

- web/mobile 以各自平台 storage 本地持久化，按 network 与稳定 market key 隔离。
- 登录、登出、切腿不迁移、不合并、不清空收藏。
- 不跨设备同步；清除站点/App 数据可能丢失收藏。
- 删除 `/api/v1/user/favorites*`、`/api/v1/user/data` 及只为该面存在的 D1/runtime/鉴权/遥测接线，实施见 #123。
- 不在代码发布中 destructive drop 远端 D1；物理资源清理由单独运维决策处理。

### 3. Prediction 下单与 gasless 分治

- CLOB 下单保持 wallet → Polymarket 直连，不读取 Privy token，不引入 Sigla JWT。
- gasless deploy/approve/withdraw 仍可使用服务端保管的 Builder/Relayer secret，但不得因此建立通用用户会话。
- 当前 `/api/builder/sign` 是接受任意 `{method,path,body}` 的远程签名器；删除 Privy 门之前，必须先完成 #124 的协议实读与防滥用收窄。
- #124 优先采用服务端 scoped Relayer proxy：只允许实际需要的操作，验证动作已有的钱包签名，单独限制无用户签名的 deterministic deploy，并防 replay/quota exhaustion。
- 禁止把现端点直接 fail-open 成匿名通用签名预言机；若无法同时保住 gasless 与安全边界，停在决策点，不以公开 builder 凭证换取表面可用。

### 4. 发布边界恢复解耦

取消 ADR-0092 D12 的 web/server/mobile 鉴权原子切换。#105 的 web 外部 agent、#123 的收藏本地化、#124 的 Relayer 边界分别按自身依赖发布；签名活路径仍须 testnet QA。

## Consequences

- 用户连接外部钱包后不会为了 Sigla 后端身份额外签一次 SIWE。
- Sigla 暂无跨设备收藏、用户数据导出/删除 API 或通用账号数据面。
- 邮箱用户仍依赖 Privy 提供 embedded wallet，但 Sigla 不把 Privy token/DID 当作自己的业务身份。
- Builder secret 仍必须留在 Worker；“无用户体系”不等于“无防滥用边界”。#124 完成前，现有 Privy gate 是待替换实现，不能先删门再研究。
- 首个真正需要账号级跨设备数据的需求出现时，重新立 ADR，从需求与威胁模型设计身份体系，不预埋 JWT。

## Rejected Alternatives

- **为收藏建设 SIWE + 30 天 JWT**：价值不足以支付额外签名、存储和三单元耦合。
- **为了 gasless 复用同一 JWT 用户体系**：Relayer 要认证的是 builder/capability，不需要持久用户档案。
- **匿名开放现有 `/api/builder/sign`**：它会成为 builder HMAC 预言机并消耗 Sigla 配额。
- **把 builder secret 放进浏览器**：可复用凭证会直接泄漏。
- **立即放弃 gasless、全部让用户付 gas**：可作为 #124 证明确实无安全可行 seam 后的产品取舍，不在没有证据前默认采用。
