---
status: accepted
date: 2026-09-27
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0146: Unit 地址信任严格对齐 HL 官方——不做 guardian 验签

## 状态

Accepted（2026-09-27，owner 明确选定「与官方严格保持一致」）。Supersede [ADR-0145](./0145-multi-asset-funding-unit-lifi-and-hl-usdc-routing.md) 决策 2（「Unit 地址 guardian 2/3 验签不过一律不展示」）。ADR-0145 其余决策不变。

## 背景

`.scratch/multi-asset-funding/FINDINGS.md`「SIGLA-873 spike」与「`/gen` 来源 host 与地址缓存」两节：

- Unit 文档公开的 guardian 公钥验不过当前 `/gen` 签名（testnet BTC / ETH / SOL / ZEC、mainnet BTC 全败），却能验过同文档 2025-03 的历史样本 ⇒ 公钥已轮换、文档未更新；Unit 自述公钥 out-of-band 分发，无公钥发现端点。
- HL 官方前端**不验签**：浏览器直连 `api.hyperunit(-testnet).xyz/gen/...`（无 HL 代理），响应虽带三段签名但直接取 `address` 使用；地址仅内存缓存，reload 重拉，不落任何浏览器存储。

照 ADR-0145 决策 2 执行 ⇒ Unit 充提对所有用户永远不可用，而官方用户从未享有这层校验。

## 决策

1. **Unit 充值收款地址与提现 protocol address 一律直接采用 Unit API（HTTPS）返回值**，与 HL 官方同一信任面：同 host、浏览器直连、仅内存缓存、不落盘。
2. **不做 guardian 验签，也不保留「填 roster 即启用」的休眠路径**——严格对齐官方，不留无人执行的分支。guardian gate、验签器、roster 配置及其测试随之删除。
3. Unit capability 发布只受 ADR-0145 的授权开关、manifest、实时报价三方交叉约束。
4. 防丢币措施不变：官方模板红框（最小额 / 只收某链某资产 / 低于最小额丢失）、提现目的地址按链校验、Unit 提现 mainnet 待 testnet 真跑留证（ADR-0145 放行门）。

## 考虑过、未选

- **维持验签门，等 Unit 给公钥**：功能无限期不可用，保护的是官方用户也没有的一层。
- **保留休眠验签（roster 非空才启用）**：比官方更严，但在拿到公钥前是死代码；owner 选择严格一致。日后要加回，写新 ADR。
- **验签失败时展示地址 + 警告**：警告会被习惯性忽略，实效等同本决策却暗示存在保护。

## 修订（2026-10-11，SIGLA-1398 包 G）

**guardian 验签仍是已接受的风险**（上线评审须写明），决策 1–3 不变。在不验签的前提下加两道**最低防线**，不引入新的信任源：

5. **按链格式校验**：充值地址按 capability 的 `chain.id` 校验（EVM `isAddress` 含 checksum、BTC bech32/bech32m + 网络 hrp、Solana base58 32B、Zcash t-addr 版本字节），与提现目的地共用同一套校验器（`isValidUnitDepositAddress`）。不合规当作不可用，不展示。真实样本见 `unitDepositAddress.test.ts`（Unit testnet `/gen` 实测）。
6. **会话内漂移检测**：同一会话内 `(network, chain, asset, master)` 记下第一次拿到的地址，之后重取不一致即停止展示地址与二维码，显示「地址变更，请刷新或联系支持」；漂移粘滞到会话结束。**不持久化**——本 ADR 决策 1 的「仅内存缓存、不落盘」不变。

边界：这两道只挡「格式错 / 会话内被换」，挡不住「Unit 从一开始就给了攻击者控制的合法地址」——那正是 guardian 验签才能防的，也是官方同样没有的一层。

