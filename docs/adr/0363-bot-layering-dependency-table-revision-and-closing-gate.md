---
status: accepted
date: 2026-11-20
supersedes: []
amends:
  - 0327-bot-agent-layering-capability-contexts-and-composition-root
  - 0328-bot-cold-archive-to-r2-and-owner-storage-hard-cap
superseded_by: []
amended_by: []
codified_in:
  - CONTEXT-MAP.md
  - CLAUDE.md
---

# 0363. bot 分层收尾：依赖表按落地现状修订、AlarmParticipant / ApprovalRouter 现形、依赖方向闸以待反转清单落地

Date: 2026-11-20

## Status

Accepted（2026-11-20，SIG-148 实现会话按「不背历史包袱、最佳实践代拍板」授权）。落地票 SIG-148（父 SIG-51）。0327 / 0328 合入后正文冻结，本 ADR 记录它们与落地实现的出入；现行规则写在 `CONTEXT-MAP.md`「bot 分层」。

2026-11-21 补记：§6 待反转清单已由 SIG-234 清零，`scripts/arch-agent-layering.baseline.json` 已删，闸转严格（零豁免）。

## 背景

SIG-51 各批落地后，[0327-bot-agent-layering-capability-contexts-and-composition-root](./0327-bot-agent-layering-capability-contexts-and-composition-root.md) 与 [0328-bot-cold-archive-to-r2-and-owner-storage-hard-cap](./0328-bot-cold-archive-to-r2-and-owner-storage-hard-cap.md) 有几处与实现不一致，收尾要上依赖方向闸，需要一份与代码对得上的依赖表。

## 决定

1. **依赖表补登**（修订 0327 §1「允许依赖」）：
   - `@sigla/shared-kernel` 对所有单元恒可依赖（`wireGuards` / `decimal` / `base64url` / 信封加密已下沉其中）。
   - 能力 context（model-access / connectors / skills / routines / execution-target）的公共基座 = `agent-tooling`、`do-sqlite`、`runtime-registry`、`users`；connectors 与 execution-target 另可依赖 `approval-protocol`。
   - 核心 `bot` 另可依赖平台 context `conversation-store`、`durable-work`、`notifications`、`observability`、`runtime-registry`（既有依赖，表上漏列）。
   - 规则二改为「**核心不含其他能力的 tool 定义**」（模板、提案等核心概念自己的 tool 留核心）。
2. **AlarmParticipant**（修订 0327 §5）：落成「参与者认领 Agents SDK Scheduler 回调」（`apps/bot/src/owner/routineAlarms.ts` 的 `composeAlarmCallbacks`），不是 `nextDueAt()` / `fire()` 加 `BotOwner.alarm` 取最小——DO alarm 归 SDK Lifecycle，Think wake job 同表。
3. **ApprovalRouter**（修订 0327 §6）：「按 effect 路由审批在 before 段」实际落成 `@sigla/agent-harness` 的 `ApprovalRouter`（执行入口分派，理由见 SIG-147 偏差 3）。
4. **冷归档实现**（修订 0328 §1 / §2）：R2 对象存**水合后的 UIMessage**（不是 Think 私有表的原始行）；`ArchiveStore` 端口形状为 `writeGeneration` / `readGeneration` / `messagesAt` / `rewriteGeneration` / `deleteBot` / `deleteOwner`。
5. **旧版 schema 清库分支延后删除**（修订 0327 §4 的删除时机）：`resetLegacyStorage` 与 `owner_storage_reset_legacy_schema` 日志保留到 SIG-93 testnet 验收与 mainnet 首发都跑过之后再删。本分支未发版，testnet / mainnet 的 `BotOwner` 仍是旧版单序列 `schema_migrations`，先删会让它们在开库建账表时失败、DO 起不来。
6. **依赖方向闸落地方式**（落实 0327 §8，偏离「豁免 cap = 0」的过渡）：`arch:agent-layering`（`scripts/arch-agent-layering.mjs`）进 `arch:audit`，能力 / 包 / 交易侧单元零违规、零豁免；**核心 → 能力 context 的存量反转量大（约 110 条导入，涉及卡片解码分派、`OwnerDatabase` 组合、HL / Routine / Skill 视图投影），分批做**，现状记在 `scripts/arch-agent-layering.baseline.json`「待反转清单」：只许缩（新违规红、条目不再违规也红），清零后文件删除、闸转严格。反转由后续子票推进：`OwnerStores` + `createSkillHost` 迁 `apps/bot`、卡分派按 context 反转、`proposalModel` 投影原语抽包、venue 卡读模型迁 trade-execution、`AgentRuntime` 对 routines / skills 的残余导入。

7. **契约门按单元拆、核心契约可组合能力契约**（合入 develop 的契约门 ADR-0319 后）：能力 context 的端点契约住各自的 `/contract`
   （model-access / connectors / skills / routines / execution-target；委托与交易策略住 `@sigla/trade-execution/contract`），核心
   `@sigla/bot/contract` 只留 bot / Run / 确认卡 / 所有者面。`@sigla/contract-kit` 进能力基座。核心 `src/contract/**` 可以 import
   `@sigla/<能力>/contract`（线上形状的组合，如模板实例化回执里的 Routine 视图），分层闸只对这一处放行；反向（能力契约引核心契约）
   不放，需要时在能力契约里另描一份（如 routines 的 `routineRunViewSchema`）。

## 考虑过的选项

- **一次反转全部核心 → 能力导入再上闸**：改动面是核心近百个文件加两壳的卡片装配，含多个批次级设计决定（卡分派登记表落点、投影原语的包归属），塞进收尾票无法分批验证。否决，改上带清单的闸先卡住增量。
- **不带清单只对能力侧上闸**：核心是唯一的存量违规方，不卡它等于闸没咬到要害。否决。

## 后果

- 新增违规当场红；清单的每次缩减都是一次可审的提交。
- `docs/architecture/bot-agent-layering-boundary.md` 删除（使命完成，现行边界读各 context 的 `CONTEXT.md` 与 `CONTEXT-MAP.md`）。
