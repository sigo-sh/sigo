# Phase 0 Prep — Hyperliquid Builder Migration

> **状态**：零成本准备产物（pre-Phase 0）
> **关联 ADR**：[`docs/adr/0002-migrate-to-hyperliquid-builder.md`](../../adr/0002-migrate-to-hyperliquid-builder.md)
> **关联 PRD**：[`docs/prd/perpetuals/hyperliquid-builder-migration.md`](../../prd/perpetuals/hyperliquid-builder-migration.md)
> **创建日期**：2026-05-29

本目录是 Phase 0 启动前的「零成本准备」产物——不删任何代码、不动 main、不修 trade-core，仅为商务跑流程与工程动手前的探路工作。

## 4 份产物

| 文件 / 目录 | 用途 | 状态 |
|---|---|---|
| [`privy-upgrade-audit.md`](./privy-upgrade-audit.md) | Privy 当前版本 vs HL recipe 兼容版本核查 + 升级清单 | 已完成（read-only audit） |
| [`sdk-spike/`](./sdk-spike/) | `@nktkas/hyperliquid` testnet 连通 / order 拼装 / cloid / builder code 的隔离验证脚本 | 已就绪（npm install + 跑 spike 即可） |
| [`tdd-fixtures/`](./tdd-fixtures/) | HL 文档 examples 转 JSON ground truth，供 Phase 2 D3 Calculators TDD 直接消费 | 已就绪骨架 + 待 Phase 2 充实 |
| [`funxyz-bd-outreach.md`](./funxyz-bd-outreach.md) | fun.xyz 商务接洽邮件草稿（含产品定位 / 量级预估 / 集成需求 / 时间线） | 已就绪（待商务侧确认发送） |

## Phase 0 启动前置条件

工程侧（全部 ✅ 就绪）：

- [x] SDK 技术栈验证（spike 实测，commit `4243942`）
- [x] Privy v3 升级路径侦察（typecheck/lint baseline 都不动，commit `582ab14`）
- [x] PRD CRITICAL/HIGH 14 处全部修复 + 实测 F1 mids 过滤补丁
- [x] ADR + PRD + Phase 0 prep 全部 push 到 origin

商务侧：

- [x] **Builder 地址（mainnet primary）**：`0x1924b8561eef20e70ede628a296175d358be80e5`（2026-05-29 锁定）
- [x] **Builder Fee bps**：5 bps（`f: 50`、`maxFeeRate "0.05%"`，2026-05-29 锁定）
- [ ] HL **mainnet** builder 注册：master wallet 连 `https://app.hyperliquid.xyz/builder`，5 分钟操作（不阻塞工程——未注册时下单返回 reject，但开发期 Phase 0-3 仍可推进，仅 Phase 4 内测放量前必须就绪）
- [x] fun.xyz BD outreach：用户已表态短期不考虑商务侧，本项**跳过**
- [x] **战略调整（2026-05-29）**：工程团队**直接在 mainnet 调试**，testnet 角色降级为「用户练手可选项」，详见 ADR §决策 §8

**Phase 0 即可启动**（建 `hyperliquid-rewrite` branch + tag `v-legacy-final` + 删旧私有包 + 升 Privy v3/viem/wagmi）。

## 这些产物的生命周期

- Phase 2 启动时 `tdd-fixtures/` 会被 trade-core/src/domain/calculators/ 的测试文件直接 import
- `sdk-spike/` 在 Phase 1 验证通过后可归档（保留 git 历史）
- `privy-upgrade-audit.md` 在 Phase 0 执行升级完成后归档
- `funxyz-bd-outreach.md` 在 BD 成功对接 fun.xyz 后归档

完成的归档建议移至 `docs/spikes/_completed/` 子目录。
