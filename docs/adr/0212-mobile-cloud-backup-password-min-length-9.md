---
status: accepted
date: 2026-10-30
supersedes: []
amends:
  - 0181-mobile-wallet-account-two-tier-model-aligned-with-metamask
  - 0183-mobile-cloud-backup-app-level-asymmetric-sealing
superseded_by: []
amended_by: []
codified_in: []
---

# 0212. mobile 云备份密码长度下限 12 → 9，zxcvbn ≥ 3 不变

Date: 2026-10-30

## Status

Accepted（SIGLA-1774，grilling 会话定稿）。

Supersede（均为部分）：

- [ADR-0181](0181-mobile-wallet-account-two-tier-model-aligned-with-metamask.md) 决策 4「策略不随设计稿降到 6 位，维持 ≥ 12 字符 + zxcvbn ≥ 3」中的**长度下限**。
- [ADR-0183](0183-mobile-cloud-backup-app-level-asymmetric-sealing.md)「延续：密码策略 ≥ 12 字符 + zxcvbn ≥ 3」中的**长度下限**。

两处的 zxcvbn ≥ 3、密码不落盘不进系统密码管理器、判官只在 Rust 核心一份，均不变。

## Context

云备份密码只保护密钥文件（Argon2id t=3、m=128 MiB、p=4 + XChaCha20-Poly1305，ADR-0183 决策 2）。密钥文件在 iCloud / Drive 上，是离线暴力破解的标靶（威胁模型 A5 / #13），所以 0181 拒绝了设计稿的 6 位，定了 ≥ 12 + zxcvbn ≥ 3 两道门。

实际用下来，12 位的长度门槛对「够强但不长」的密码是纯摩擦：它们 zxcvbn 已经 ≥ 3，却被长度拦下。真正挡弱密码的是 zxcvbn ≥ 3（score 3 =「safely unguessable: moderate protection from offline slow-hash scenario」，估算 ≥ 10^8 次猜测，<https://github.com/dropbox/zxcvbn#usage>），每次猜测又被 Argon2id 128 MiB 抬到高成本。

大佬最初要的是 8 位。实测（`src/password.rs` 单测）发现 8 位与 zxcvbn ≥ 3 不相容：zxcvbn 对无模式字符串按每位 10 种估暴力穷举（`BRUTEFORCE_CARDINALITY = 10`），8 位随机串封顶 10^8 + 1 次猜测，而 score 3 的门槛是 ≥ 10^8 + 5——任何 8 位密码最高只到 score 2（`Qz7#vLp2` 实测 score 2，`Qz7#vLp2a` score 3）。

## Decision

`MIN_PASSWORD_CHARS` 从 12 改为 **9**（NFC 后按 Unicode 标量计），zxcvbn ≥ 3 原样保留；两道门仍须同时满足。9 是保留 zxcvbn ≥ 3 时实际可达的最小长度，文案与判官一致。

考虑过的替代：

- **≥ 8 + zxcvbn ≥ 3**：「至少 8 个字符」那条会绿，但 8 位永远过不了强度条，文案误导。
- **≥ 8 + zxcvbn ≥ 2**：score 2 官方定义只防「unthrottled online attacks」，云文件被拖走后的离线爆破正是本场景，拒绝。
- **维持 12**：保留现状的摩擦。

适用于设定 / 修改 / 重置三条判策略的路径；加入既有备份与恢复只解密，不判策略。存量 ≥ 12 位密码天然满足新策略，无迁移。

## Consequences

- zxcvbn 若高估某个 9–11 位密码，长度门不再兜底——这是接受的代价；zxcvbn 门槛不降。
- 文案「At least 12 characters」→「At least 9 characters」，17 个 locale 手填；设计稿 `mobile-wallet-cloud-backup` 同步。
- 威胁模型 #13、wallet 词汇表「备份密码」、原生 / 替身 / 生成代码注释随实现改写。
