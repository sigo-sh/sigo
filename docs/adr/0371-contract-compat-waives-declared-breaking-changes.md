---
status: accepted
date: 2026-11-23
supersedes: []
amends:
  - 0319-contract-door-v1-routes-tolerant-rpc-and-min-client-version
superseded_by: []
amended_by: []
codified_in:
  - scripts/release/contract-compat.mjs
  - scripts/release/contract-compat.waivers.json
---

# 0371. 契约兼容欠账也走 waivers：声明式破坏性变更带票号与到期日放行

Date: 2026-11-23

## Status

Accepted（2026-11-23，SIG-265 流水线编排者代决，大佬确认「无存量用户，不留技术债」）。修订
[0319](./0319-contract-door-v1-routes-tolerant-rpc-and-min-client-version.md) §5。

## 背景

[0319](./0319-contract-door-v1-routes-tolerant-rpc-and-min-client-version.md) §5 的契约兼容闸只对
「描述符删除」开了 `contract-compat.waivers.json` 的 `removed` 口子；其它不兼容项（响应急删字段、入参加必填等）红了没有任何
合法出路，只能：

- 加兼容层（ADR-0370 明确禁止空数组 shim），或
- 走 `/v2` 并存（`0319` §3），等支持窗口滑过再删旧版本 —— 对一个**没有任何存量用户**的 testnet 产品是纯等待。

SIG-265（ADR-0370 硬删 Routine 的 `skillRefs` / `skillRefsUntrusted` 与两个 repin 端点）第一次撞上这个缺口：
线上 Deployment 与窗口内 iOS 1.0.0–1.0.2 的旧响应 schema 要求这两个字段，而产品确认这些客户端没有任何真实用户。

## 决定

1. `contract-compat.waivers.json` 增加 `breaks` 数组：条目形如
   `{ id, contains?, reason, ticket, until }`。`id` = 描述符 id（如 `GET /v1/bots/:botId/routines`）；`contains` = 可选的问题文本
   片段（如 `旧 response schema 拒`），缺省匹配该描述符上的**全部**不兼容项。
2. `removed` 与 `breaks` 同样校验结构与到期：缺 `id` / `reason` / `ticket` / `until`、`until` 非法或已过期即闸红。
3. 只有显式声明、且产品确认「该破坏不伤真实用户」的变更才许进 `breaks`；每条必须带负责票号与到期日，到期前要么清掉
   （旧版本已滑出窗口）、要么续期并写理由。
4. 兼容层（返回空字段 / 双路由）仍是最后手段，不进 `breaks`。

## 考虑过的选项

- **加空数组兼容层**：`skillRefs: []`、`skillRefsUntrusted: false` 喂旧客户端。运行期要一直输出已删除的概念，违反 ADR-0370 的
  「不做空数组兼容层」，且删除时点无人盯；否。
- **`/v2` 并存**：完全合 0319 §3，但为一套没人用的 testnet 客户端维护双份契约与双份测试，成本远大于收益；否。
- **改闸只比「有无真实用户」的客户端**：需要引入用户遥测，测试网没有；否。
- **直接关掉 contract-compat**：失去线上回归保护；否。

## 后果

- 破坏性变更可以落地，代价是 `waivers.json` 里可见的、带到期日的欠账条目；到期闸会主动提醒清理。
- 评审必须看 `breaks` 的理由与票号；没有产品确认的破坏不应出现在这里。
- `/v2` 与最低客户端版本闸仍是长寿客户端的正路；`breaks` 只服务「确认无人使用」的场景。
