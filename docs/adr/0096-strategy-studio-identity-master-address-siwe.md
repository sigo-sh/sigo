---
status: accepted
date: 2026-08-16
supersedes: []
amends:
  - 0093-no-first-party-user-session-local-favorites-and-scoped-builder-relayer
superseded_by: []
amended_by: []
codified_in: []
---

# 0096. Strategy Studio 身份体系：owner = master 钱包地址，自签 SIWE 会话

Date: 2026-08-16

## Status

accepted。关联 [#89](https://github.com/berthlab/berth/issues/89)（方案论证与四条前提推翻）、[#102](https://github.com/berthlab/berth/issues/102)（合约钱包不能当 master 定案）、`.scratch/strategy-studio/FINDINGS-db-schema.md`（触发本 ADR 的需求调研）。

本 ADR **部分 supersede** [ADR-0093](./0093-no-first-party-user-session-local-favorites-and-scoped-builder-relayer.md)：其 Decision 1「不建设第一方用户会话」按该 ADR 自身预留的出口条款（Consequences：「首个真正需要账号级跨设备数据的需求出现时，重新立 ADR」）被本 ADR 替换；其 Decision 2（收藏本地化）、Decision 3（Builder/Relayer 分治限域）、Decision 4（发布解耦）**继续有效，不受本 ADR 影响**。[ADR-0080](./0080-user-data-d1-foundation-and-worker-runtime.md) 的 D1 工程约定（业务主键 / 禁 ORM / 禁 JSON 查询 / RFC 3339 / expand-migrate-contract / 金融权威铁律）由本 ADR 引用并随 Strategy Studio 重新落地。

## Context

Strategy Studio（AI 创建策略 → 回测 → paper → 市场发布）是 ADR-0093 出口条款所述的「首个真正需要账号级跨设备数据的需求」：策略、版本、回测结果、部署状态、AI 会话必须挂在用户身份上并跨设备可见，本地 storage 方案（0093 收藏路线）在此量级上不成立。调研与表设计草案见 `.scratch/strategy-studio/FINDINGS-db-schema.md`，其未决问题 Q1 即本 ADR。

身份方案本身在 #89 已完整论证过一轮（当时为收藏/user-data 面设计，0093 以「需求价值不足以支付复杂度」取消建设，但未否定方案本身）。#89 沉淀的关键前提在今天依然成立且更强：

- **Privy DID 当不了主键**：外部钱包腿完全不经 Privy（ADR-0092/0093），纯外部钱包用户没有 DID；且 Privy 是 testnet/mainnet 双 app，同一人两网两个 DID。地址轴消掉这两个结构性问题，且 embedded wallet 导出私钥后当外部钱包连回来时，地址轴自动认成同一人。
- **HL 的身份就是 master 地址**：仓位、成交、权益全部按 master address 挂在 Hyperliquid 上；Strategy Studio 的 deployment/绩效迟早要按地址对齐 HL 数据，地址做主键 = 天然外键。
- **合约钱包不能当 master 已是既成事实**（#102：HL 纯 ecrecover，连接层已拦）→ SIWE 只做 EOA 离线 ecrecover 无悬念，#89 当年标注的假设已转为定案。
- **零存量用户**（2026-08-09 确认）且 0093 已删除 user-data 面 → 无 DID→address 迁移、无并存期，#89 当年最重的迁移包袱已消失。

## Decision

### 1. 身份主键 = lowercase master 钱包地址

- Strategy Studio 全部表的 `owner_id` = master 钱包地址（EOA，lowercase 归一化存储）。
- 是 **master** 地址，不是 agent 地址（ADR-0013 read-identity 轴；agent 是 write-capability，可轮换，不承载身份）。
- 一钱包一账号；跨设备 = 同钱包在另一设备完成 SIWE。不建「多钱包合并为一人」的账号层。
- 邮箱腿用户的身份 = 其 Privy embedded wallet 地址，由 embedded signer 签同一 SIWE。**`apps/server` 不认 Privy access token / DID**——两腿在服务端同轴。

### 2. 会话 = SIWE 换自签 JWT（承 #89 定案）

- 新增 `/api/v1/auth/challenge` + `/api/v1/auth/session` 两端点（EIP-4361）。
- 自签 HS256 JWT，`sub` = lowercase 地址，secret 在 Worker secret。
- nonce 用**无状态 HMAC（120s 窗口），不建 nonce 表**——不给 auth 面引入 D1 依赖。
- `exp` 30 天，**无 refresh token**：token 失窃影响面 = 策略数据读写与配额，不含资金（资金动作永远走钱包/agent 签名，与本会话无关）；给二等风险配一等防护没有收益。
- 客户端存储：IndexedDB AES 包裹（复用 #87 agent key 的包裹机制），按 `(leg, address)` 键取——切腿后结构上取不出上一条腿的 token（#88/#89 定案）。`leg` 值域与 custody 判别式（#86）同词同义。

### 3. 鉴权边界只圈 Strategy Studio 数据面

- JWT 门只加在 Strategy Studio 路由（`/api/v1/strategy-studio/*` 等本功能面）。
- 收藏维持纯前端本地（0093 D2）；prediction CLOB 直连与 Builder/Relayer 边界维持 0093 D3，不迁移到本会话体系。其他面将来要用本身份轴，各自立案，不默认扩散。

### 4. D1 随本功能重新引入，按 ADR-0080 全套约定

- 三环境数据库、wrangler binding、migrations 脚手架按 ADR-0080 §运维约定重建（0093 删除的是收藏落地，不是约定本身）。
- `owner_id` 直接使用本 ADR 地址轴，零迁移历史。金融权威铁律不变：server 永不成为订单/资产/仓位/成交的权威源，live 金融数据只做投影 + HL 引用。

## Consequences

- 用户为 Strategy Studio 面额外签一次 SIWE——0093 当年拒绝为收藏支付的成本，现在由策略数据的需求价值支付；纯浏览/回测模板等公开读路径不要求登录。
- web 与 mobile 共用同一身份轴与端点；服务端的门天然两壳生效（#89 教训 2），mobile 接线是发布前置而非事后补丁。
- 智能合约钱包用户不存在于 master 位（连接层已拦，#102），SIWE 无 EIP-1271 路径；若未来 HL 支持合约钱包，token 形状一字不动，只扩验签实现。
- Strategy Studio 的实盘执行拓扑（agent key 是否托管进服务端）是**独立威胁模型，单独立 ADR**；本 ADR 的会话 token 与资金能力零交集，不因执行 ADR 而变。

## Rejected Alternatives

- **Privy DID 做主键**：外部钱包腿无 DID；双 app 双 DID；导出私钥回连即身份分裂。#89 已清点，不复述。
- **每功能面各自独立身份**：策略/版本/部署/会话是同一聚合的切面，拆轴 = 自造 join 灾难。
- **无后端身份、纯本地**（0093 收藏路线平移）：策略资产跨设备与市场发布（他人可见）在本地 storage 上不可表达。
- **30 天 JWT + refresh token 全家桶**：风险面不含资金，refresh 机制的复杂度买不回等值安全。
- **等实盘执行 ADR 一起定**：身份轴不依赖执行拓扑结论，先行解锁 V1（paper-only）开工。
