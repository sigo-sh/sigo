# 交易执行环境：逐文件边界清单

> 🧊 **已执行，冻结**（SIG-92）：SIG-86 / 87 / 88 已按本表搬完，`apps/execution` 已上线。本文是搬迁当时的判定快照，不再维护；现行边界读 [`contexts/trade-execution/CONTEXT.md`](../../contexts/trade-execution/CONTEXT.md) 与 [ADR-0320](../adr/0320-trade-execution-environment-own-context-and-worker.md)。

> SIG-78 · 父票 SIG-47 · [ADR-0320](../adr/0320-trade-execution-environment-own-context-and-worker.md) / [ADR-0321](../adr/0321-generic-approval-protocol-package.md)
> 基线：`7be8638b4c`（SIG-24 `eacad2962e` 已在内）。**只是判定，不搬任何代码**；后续搬迁票照本表执行。

## 怎么读

- **归属**取 ADR-0320 / 0321 的目标落点：`trade-execution/{domain,application,infrastructure,venues/hl}`、`approval-protocol`、`bot`（留下）、`split`（一个文件两边都有，拆法写在最后一列）。
- **本表多加的一个取值 `execution-shell`**：`apps/execution`（ADR-0320 §1 的新 Worker 壳）里的文件——路由、平台适配（Secrets Store）、该 Worker 的集成测。`apps/bot` 里属于这一类的文件票面取值表放不下，故补一个，不改变其余取值的含义。
- **headless 取值**：两壳共用的 hook / 客户端读模型 / 客户端 API 住 `.` 门（headless），票面取值表没有 headless 桶。表里按层归（hook 与编排 → `application`，客户端 API → `infrastructure`），依据列标明，搬迁时落 `headless/`。
- **「只因 … 命中」**：这个文件被候选规则捞进来（路径或 import 命中），但它自己不是 trade 的东西，归 `bot`，那条 import 就是「跨边界引用」里的一行。
- **行数**用 `wc -l`（换行符个数）。

## 候选集枚举（机械核对）

候选 = 满足任一条的文件：

1. **就是** 写管线（`/write/`）、HL 读侧（`/hl/` 目录，含 `domain/connectors/hl`）、委托、审批、交易策略、执行账本（`venueExecution`）、Routine 交易授权（`autoTrade`）、策略部署名册 / 实盘部署（`strategyDeployment` / `liveDeployment`）、`infrastructure/{hyperliquid,crypto}`（路径命中）；
2. **import 了** 上述任一（`contexts/bot` 按 import 说明符；`apps/bot` 经 `@sigla/bot/{server,testing}` 门消费、说明符无信息，按符号词命中）；
3. **被 import**：第 1 条路径命中的非测试源文件，其相对 import 解析到的文件。

```bash
# 候选文件枚举（SIG-78）。在仓库根运行，输出排序去重的路径集合。
set -euo pipefail
# 第一段（import 了 / 就是 写管线·domain/connectors/hl·委托·审批·交易策略·执行账本·infrastructure/{hyperliquid,crypto}）
# contexts/bot：路径命中，或 import 说明符命中
PATHRE='(/write/|/hl/|connectors/hl|[dD]elegation|[aA]pproval|[tT]radingPolicy|[vV]enueExecution|[aA]utoTrade|[sS]trategyDeployment|[lL]iveDeployment|infrastructure/(hyperliquid|crypto)/)'
IMP='(from|import\()\s*"[^"]*(/write/|/write"|/hl/|connectors/hl|[dD]elegation|[aA]pproval|[tT]radingPolicy|[vV]enueExecution|[aA]utoTrade|[sS]trategyDeployment|[lL]iveDeployment|infrastructure/(hyperliquid|crypto)|\.\./(hyperliquid|crypto)/)'
# apps/bot：经 @sigla/bot/{server,testing} 门消费，import 路径无信息，改按符号词命中
TERM='[dD]elegation|[aA]pproval|[tT]radingPolicy|[vV]enueExecution|HlWrite|[wW]riteLane|[aA]utoTrade|[sS]trategyDeployment|StrategyWrite|StrategyToolService|[kK]ill[sS]witch|fakeHyperliquid|hyperliquid|DELEGATION_KEK|hlOrder'
stage1() {
  rg --files contexts/bot/src | rg "$PATHRE" || true
  rg -l -e "$IMP" contexts/bot/src || true
  rg --files apps/bot/src | rg "$PATHRE" || true
  rg -l -i -e "$TERM" apps/bot/src || true
}
# 第二段（被 import）：第一段里路径命中的非测试源文件，其相对 import 解析到的、不在第一段的文件
stage2() {
  stage1 | sort -u | PATHRE="$PATHRE" node -e '
    const fs=require("fs"),p=require("path");const re=new RegExp(process.env.PATHRE);
    const s1=fs.readFileSync(0,"utf8").trim().split("\n");const have=new Set(s1);
    for(const f of s1){ if(!f.startsWith("contexts/")||!re.test(f)||/\.test\.ts$/.test(f)) continue;
      for(const m of fs.readFileSync(f,"utf8").matchAll(/(?:from|import\()\s*"(\.[^"]+)"/g)){
        const b=p.normalize(p.join(p.dirname(f),m[1]));
        const hit=[b+".ts",b+".tsx",p.join(b,"index.ts")].find(x=>fs.existsSync(x));
        if(hit&&!have.has(hit)) console.log(hit);}}'
}
{ stage1; stage2; } | sort -u
```

把上面存成 `cands.sh` 在仓库根运行，输出与本表第一列的路径集合 diff 为空：

```bash
bash cands.sh > /tmp/cands.txt
rg -o '^\| `((contexts|apps)/bot/src/[^`]+)`' -r '$1' docs/architecture/trade-execution-boundary.md | sort > /tmp/table.txt
diff /tmp/cands.txt /tmp/table.txt && echo "diff 为空"
```

规模：共 **425** 个文件（`contexts/bot/src` 342 个 / `apps/bot/src` 83 个），合计 135,825 行。`contexts/bot/src` 共 1057 个文件、`apps/bot/src` 共 211 个，候选集之外的文件按上面三条都不命中，归 `bot`。

| 归属 | 文件数 | 行数 |
|---|---:|---:|
| `trade-execution/domain` | 29 | 4,439 |
| `trade-execution/application` | 27 | 5,069 |
| `trade-execution/infrastructure` | 11 | 1,756 |
| `trade-execution/venues/hl` | 111 | 24,016 |
| `approval-protocol` | 2 | 450 |
| `execution-shell` | 8 | 1,125 |
| `split` | 38 | 42,251 |
| `bot` | 199 | 56,719 |

## 判据（落到文件时怎么用）

- 签名、托管、闸、账本、委托、交易策略、名册、Routine 交易授权及其仓储 → `trade-execution`（venue 无关的在 `domain` / `application` / `infrastructure`，HL 专属的在 `venues/hl`）。
- HL 读 tool、写意图 tool 的定义（契约、卡片、协议、纯函数、读用例）→ `venues/hl`。读 tool 由 bot 注册、在 bot Worker 跑，所以 `venues/hl` 的 `/server` 门同时被 bot 与 execution 消费。
- 审批生命周期中与 kind 无关的部分 → `approval-protocol`；各 kind 的种类声明留各自持有方（`venue_write` / `live_deployment` 归 trade-execution，其余三种留 bot）。
- 线程、Run、污染、模型来源、connector 对外写 → `bot`。
- 定不下来的（venue 无关的写管线骨架、信封原语）标 `split` 并写明拆法，不硬塞一边。

## 一、`contexts/bot/src`

| 路径 | 行数 | 归属 | 依据 / 拆法 |
|---|---:|---|---|
| `contexts/bot/src/application/ConditionCheckService.integration.test.ts` | 347 | `bot` | 条件检查主缝测试，只读 HL（引用 venues/hl 的 `hlReaders` 读口），见「跨边界引用」 |
| `contexts/bot/src/application/ConditionCheckService.ts` | 759 | `bot` | 条件检查（Routine 条件触发），只读 HL，经 `hlReaders` 读口，见「跨边界引用」 |
| `contexts/bot/src/application/ProfileService.test.ts` | 309 | `bot` | 画像 / 推送投递：`persistent_change` 审批消费方、推送 outbox，只因引用 `approval` 命中 |
| `contexts/bot/src/application/ProfileService.ts` | 324 | `bot` | 画像 / 推送投递：`persistent_change` 审批消费方、推送 outbox，只因引用 `approval` 命中 |
| `contexts/bot/src/application/PushService.ts` | 513 | `bot` | 画像 / 推送投递：`persistent_change` 审批消费方、推送 outbox，只因引用 `approval` 命中 |
| `contexts/bot/src/application/RoutineService.skillRefs.test.ts` | 480 | `bot` | Routine 引用 skill 的可信判定；用例读授权存在与否（`routineAutoTradeReader`），见「跨边界引用」 |
| `contexts/bot/src/application/RoutineService.ts` | 981 | `split` | → `trade-execution/application`：Routine 交易授权的设置 / 清除 / 调高判定 / 预算现值（`autoTradeWidens` 调用、`db.routines.setAutoTrade`、`readRoutineAutoTradeBudget`），ADR-0320 §7 改走 execution 的 `routine_trade_grants`，删 Routine 调 `revokeRoutineGrant`；留 `bot`：Routine CRUD、触发器与排程、webhook、skillRefs（`autoTradeSkillRefs*` 判据改为向 execution 问「有无授权」） |
| `contexts/bot/src/application/WebhookIntakeService.ts` | 563 | `bot` | webhook 入件用例，只因引用 `routineWebhookSeal` 命中 |
| `contexts/bot/src/application/approval/ApprovalService.integration.test.ts` | 350 | `approval-protocol` | 用例全是 kind 无关的生命周期（建 / 答 / 过期 / 驱逐收口 / deadline），随 `ApprovalLifecycle` 搬走；样本里唯一的 `venue_write` 改成测试 kind（该测试 3 处 kind 字面量：2 个 `persistent_change`、1 个 `venue_write`） |
| `contexts/bot/src/application/approval/ApprovalService.ts` | 430 | `split` | → `approval-protocol`：kind 无关的生命周期编排（`request` 建单 / `answer` / `expire` / `recoverInterrupted` / `amendExecuted`）、`ApprovalDeadlines` 端口、`ApprovalExecutor` / `ApprovalRecoverer` 类型（ADR-0321 §2 `ApprovalLifecycle`）；→ `trade-execution/application`：`executeWithinPolicy`、`strategyWrite`、`resumeStrategyWrite`（venue_write 的闸内自动与策略部署来源幂等）；留 `bot`：执行表里 `persistent_change` / `external_write` / `computer_effect` 各项与 `onResolved` 钩子的装配 |
| `contexts/bot/src/application/client/activateDelegation.test.ts` | 175 | `trade-execution/application` | 手机 / 电脑端委托授权编排（签发 → 签名 → builder fee → 交回），调 execution 基址；落 `.` 门 headless 契约。取值表无 headless 桶，按应用层归，搬迁时落 `headless/` |
| `contexts/bot/src/application/client/activateDelegation.ts` | 97 | `trade-execution/application` | 手机 / 电脑端委托授权编排（签发 → 签名 → builder fee → 交回），调 execution 基址；落 `.` 门 headless 契约。取值表无 headless 桶，按应用层归，搬迁时落 `headless/` |
| `contexts/bot/src/application/client/batchOrderApprovalModel.test.ts` | 264 | `trade-execution/venues/hl` | HL 写意图的确认卡 / 回执卡读模型，按 `hl*Protocol` 的意图与预览形状渲染（`.` 门，两壳共用） |
| `contexts/bot/src/application/client/batchOrderApprovalModel.ts` | 359 | `trade-execution/venues/hl` | HL 写意图的确认卡 / 回执卡读模型，按 `hl*Protocol` 的意图与预览形状渲染（`.` 门，两壳共用） |
| `contexts/bot/src/application/client/botDeepLink.ts` | 101 | `bot` | 推送深链构造（Bot 设置页路由）；`to=delegation` 是指向 trade-execution 的字面量，见「跨边界引用」 |
| `contexts/bot/src/application/client/cancelApprovalModel.test.ts` | 192 | `trade-execution/venues/hl` | HL 写意图的确认卡 / 回执卡读模型，按 `hl*Protocol` 的意图与预览形状渲染（`.` 门，两壳共用） |
| `contexts/bot/src/application/client/cancelApprovalModel.ts` | 353 | `trade-execution/venues/hl` | HL 写意图的确认卡 / 回执卡读模型，按 `hl*Protocol` 的意图与预览形状渲染（`.` 门，两壳共用） |
| `contexts/bot/src/application/client/connectors/driveFileApprovalModel.ts` | 175 | `bot` | connector 对外写确认卡读模型（`external_write` 种类），ADR-0320 不动该种类，只因引用 `approval` 命中 |
| `contexts/bot/src/application/client/connectors/externalWriteApprovalModel.test.ts` | 215 | `bot` | connector 对外写确认卡读模型（`external_write` 种类），ADR-0320 不动该种类，只因引用 `approval` 命中 |
| `contexts/bot/src/application/client/connectors/externalWriteApprovalModel.ts` | 227 | `bot` | connector 对外写确认卡读模型（`external_write` 种类），ADR-0320 不动该种类，只因引用 `approval` 命中 |
| `contexts/bot/src/application/client/connectors/gmailApprovalModel.test.ts` | 46 | `bot` | connector 对外写确认卡读模型（`external_write` 种类），ADR-0320 不动该种类，只因引用 `approval` 命中 |
| `contexts/bot/src/application/client/connectors/gmailApprovalModel.ts` | 237 | `bot` | connector 对外写确认卡读模型（`external_write` 种类），ADR-0320 不动该种类，只因引用 `approval` 命中 |
| `contexts/bot/src/application/client/connectors/mcpWriteApprovalModel.test.ts` | 85 | `bot` | connector 对外写确认卡读模型（`external_write` 种类），ADR-0320 不动该种类，只因引用 `approval` 命中 |
| `contexts/bot/src/application/client/connectors/mcpWriteApprovalModel.ts` | 152 | `bot` | connector 对外写确认卡读模型（`external_write` 种类），ADR-0320 不动该种类，只因引用 `approval` 命中 |
| `contexts/bot/src/application/client/connectors/notionPageApprovalModel.ts` | 136 | `bot` | connector 对外写确认卡读模型（`external_write` 种类），ADR-0320 不动该种类，只因引用 `approval` 命中 |
| `contexts/bot/src/application/client/connectors/telegramMessageApprovalModel.ts` | 119 | `bot` | connector 对外写确认卡读模型（`external_write` 种类），ADR-0320 不动该种类，只因引用 `approval` 命中 |
| `contexts/bot/src/application/client/delegationOnPhone.test.ts` | 183 | `trade-execution/application` | 手机 / 电脑端委托授权编排（签发 → 签名 → builder fee → 交回），调 execution 基址；落 `.` 门 headless 契约。取值表无 headless 桶，按应用层归，搬迁时落 `headless/` |
| `contexts/bot/src/application/client/delegationOnPhone.ts` | 123 | `trade-execution/application` | 手机 / 电脑端委托授权编排（签发 → 签名 → builder fee → 交回），调 execution 基址；落 `.` 门 headless 契约。取值表无 headless 桶，按应用层归，搬迁时落 `headless/` |
| `contexts/bot/src/application/client/modifyApprovalModel.test.ts` | 158 | `trade-execution/venues/hl` | HL 写意图的确认卡 / 回执卡读模型，按 `hl*Protocol` 的意图与预览形状渲染（`.` 门，两壳共用） |
| `contexts/bot/src/application/client/modifyApprovalModel.ts` | 304 | `trade-execution/venues/hl` | HL 写意图的确认卡 / 回执卡读模型，按 `hl*Protocol` 的意图与预览形状渲染（`.` 门，两壳共用） |
| `contexts/bot/src/application/client/orderApprovalModel.test.ts` | 286 | `trade-execution/venues/hl` | HL 写意图的确认卡 / 回执卡读模型，按 `hl*Protocol` 的意图与预览形状渲染（`.` 门，两壳共用） |
| `contexts/bot/src/application/client/orderApprovalModel.ts` | 361 | `trade-execution/venues/hl` | HL 写意图的确认卡 / 回执卡读模型，按 `hl*Protocol` 的意图与预览形状渲染（`.` 门，两壳共用） |
| `contexts/bot/src/application/client/positionTpslApprovalModel.test.ts` | 108 | `trade-execution/venues/hl` | HL 写意图的确认卡 / 回执卡读模型，按 `hl*Protocol` 的意图与预览形状渲染（`.` 门，两壳共用） |
| `contexts/bot/src/application/client/positionTpslApprovalModel.ts` | 237 | `trade-execution/venues/hl` | HL 写意图的确认卡 / 回执卡读模型，按 `hl*Protocol` 的意图与预览形状渲染（`.` 门，两壳共用） |
| `contexts/bot/src/application/client/proposalModel.ts` | 849 | `split` | → `trade-execution/venues/hl`：对 `hl*Protocol` 的 7 处引用所在的 venue 写回执卡分支（`approvalReceiptCardsOf` 里 venue 写部分）与 `executionTargetsOf`；留 `bot`：profile / routine / connection-grant 提议卡、线程索引（`approvalIndexOf` `receiptsOn` `proposalsOf`）、污染与在场 skill 读取 |
| `contexts/bot/src/application/client/singleActionWriteApprovalModel.test.ts` | 172 | `trade-execution/venues/hl` | HL 写意图的确认卡 / 回执卡读模型，按 `hl*Protocol` 的意图与预览形状渲染（`.` 门，两壳共用） |
| `contexts/bot/src/application/client/singleActionWriteApprovalModel.ts` | 362 | `trade-execution/venues/hl` | HL 写意图的确认卡 / 回执卡读模型，按 `hl*Protocol` 的意图与预览形状渲染（`.` 门，两壳共用） |
| `contexts/bot/src/application/client/skills/skillWriteCardModel.ts` | 246 | `bot` | bot 自写 skill 确认卡（`persistent_change`），与交易无关，只因引用 `approval` 命中 |
| `contexts/bot/src/application/client/strategyDeploymentApprovalModel.test.ts` | 267 | `bot` | `strategy.deployment` 确认卡读模型（四个部署管理 tool 共用，`persistent_change` 种类），按 strategy 即时输出的预览渲染；文件无 live 分支 |
| `contexts/bot/src/application/client/strategyDeploymentApprovalModel.ts` | 177 | `bot` | `strategy.deployment` 确认卡读模型（四个部署管理 tool 共用，`persistent_change` 种类），按 strategy 即时输出的预览渲染；文件无 live 分支 |
| `contexts/bot/src/application/client/venueWriteCardBase.ts` | 151 | `trade-execution/application` | venue 写确认卡公共骨架（找建审批调用、取回执、归类完成 / 没做成 / 拒绝 / 过期）；现 import `orderApprovalModel` 的回执类型，搬迁时需倒置成 venue 无关类型 |
| `contexts/bot/src/application/client/webhookApprovalModel.test.ts` | 65 | `trade-execution/application` | webhook 审批卡头：读 venue 写即时输出里的 `webhook` 上下文与 `webhookSignalReasons`，两者都归 trade-execution/domain |
| `contexts/bot/src/application/client/webhookApprovalModel.ts` | 59 | `trade-execution/application` | webhook 审批卡头：读 venue 写即时输出里的 `webhook` 上下文与 `webhookSignalReasons`，两者都归 trade-execution/domain |
| `contexts/bot/src/application/compaction/CompactionOrchestrator.ts` | 593 | `bot` | 压缩编排，读审批台账块（`approvalLedger`），Run / 线程域 |
| `contexts/bot/src/application/connections/connectionAuthorization.ts` | 552 | `bot` | connector / 连接授权流程，只因引用 `connectOAuthState` / `credentialEnvelope` / `approval` / `ApprovalService`（external_write）命中 |
| `contexts/bot/src/application/connections/connectionGrantProposals.ts` | 89 | `bot` | connector / 连接授权流程，只因引用 `connectOAuthState` / `credentialEnvelope` / `approval` / `ApprovalService`（external_write）命中 |
| `contexts/bot/src/application/connections/connectionLink.ts` | 192 | `bot` | connector / 连接授权流程，只因引用 `connectOAuthState` / `credentialEnvelope` / `approval` / `ApprovalService`（external_write）命中 |
| `contexts/bot/src/application/connectors/connectionCredentialStore.ts` | 402 | `bot` | connector / 连接授权流程，只因引用 `connectOAuthState` / `credentialEnvelope` / `approval` / `ApprovalService`（external_write）命中 |
| `contexts/bot/src/application/connectors/custom-mcp/customMcpService.ts` | 1040 | `bot` | connector / 连接授权流程，只因引用 `connectOAuthState` / `credentialEnvelope` / `approval` / `ApprovalService`（external_write）命中 |
| `contexts/bot/src/application/connectors/externalWrites.ts` | 750 | `bot` | connector / 连接授权流程，只因引用 `connectOAuthState` / `credentialEnvelope` / `approval` / `ApprovalService`（external_write）命中 |
| `contexts/bot/src/application/core/toolSearch.test.ts` | 209 | `bot` | tool 检索测试，引用 `hlConnector` 清单做样本 |
| `contexts/bot/src/application/delegation/DelegationService.integration.test.ts` | 447 | `trade-execution/application` | 委托授权用例（签发 / 提交 / 巡检 / 续签 / 撤销 / 到期）与测试夹具，ADR-0320 §1 委托授权归 trade-execution；`DelegationService.testnet.test.ts` 是签名活路径真 testnet 实测 |
| `contexts/bot/src/application/delegation/DelegationService.renewal.integration.test.ts` | 369 | `trade-execution/application` | 委托授权用例（签发 / 提交 / 巡检 / 续签 / 撤销 / 到期）与测试夹具，ADR-0320 §1 委托授权归 trade-execution；`DelegationService.testnet.test.ts` 是签名活路径真 testnet 实测 |
| `contexts/bot/src/application/delegation/DelegationService.testnet.test.ts` | 303 | `trade-execution/application` | 委托授权用例（签发 / 提交 / 巡检 / 续签 / 撤销 / 到期）与测试夹具，ADR-0320 §1 委托授权归 trade-execution；`DelegationService.testnet.test.ts` 是签名活路径真 testnet 实测 |
| `contexts/bot/src/application/delegation/DelegationService.ts` | 423 | `trade-execution/application` | 委托授权用例（签发 / 提交 / 巡检 / 续签 / 撤销 / 到期）与测试夹具，ADR-0320 §1 委托授权归 trade-execution；`DelegationService.testnet.test.ts` 是签名活路径真 testnet 实测 |
| `contexts/bot/src/application/delegation/__fixtures__/delegationServiceHarness.ts` | 216 | `trade-execution/application` | 委托授权用例（签发 / 提交 / 巡检 / 续签 / 撤销 / 到期）与测试夹具，ADR-0320 §1 委托授权归 trade-execution；`DelegationService.testnet.test.ts` 是签名活路径真 testnet 实测 |
| `contexts/bot/src/application/delegation/delegationKeys.ts` | 133 | `trade-execution/application` | 委托授权用例（签发 / 提交 / 巡检 / 续签 / 撤销 / 到期）与测试夹具，ADR-0320 §1 委托授权归 trade-execution；`DelegationService.testnet.test.ts` 是签名活路径真 testnet 实测 |
| `contexts/bot/src/application/delegation/delegationSubmission.ts` | 413 | `trade-execution/application` | 委托授权用例（签发 / 提交 / 巡检 / 续签 / 撤销 / 到期）与测试夹具，ADR-0320 §1 委托授权归 trade-execution；`DelegationService.testnet.test.ts` 是签名活路径真 testnet 实测 |
| `contexts/bot/src/application/desktop/DesktopActionService.ts` | 1217 | `bot` | 桌面动作与节点编排，`desktop_action` 授权归执行器（ADR-0274 §11），只因引用 `desktopApproval*` 命中 |
| `contexts/bot/src/application/desktop/DesktopNodeService.ts` | 749 | `bot` | 桌面动作与节点编排，`desktop_action` 授权归执行器（ADR-0274 §11），只因引用 `desktopApproval*` 命中 |
| `contexts/bot/src/application/hl/HlActivityReads.integration.test.ts` | 415 | `trade-execution/venues/hl` | HL 读 tool 的用例与读端口（ADR-0221 §2）；读 tool 由 bot 注册、在 bot Worker 跑，定义与实现归 venues/hl |
| `contexts/bot/src/application/hl/HlReadService.integration.test.ts` | 496 | `trade-execution/venues/hl` | HL 读 tool 的用例与读端口（ADR-0221 §2）；读 tool 由 bot 注册、在 bot Worker 跑，定义与实现归 venues/hl |
| `contexts/bot/src/application/hl/HlReadService.ts` | 608 | `trade-execution/venues/hl` | HL 读 tool 的用例与读端口（ADR-0221 §2）；读 tool 由 bot 注册、在 bot Worker 跑，定义与实现归 venues/hl |
| `contexts/bot/src/application/hl/HlTraderReads.integration.test.ts` | 140 | `trade-execution/venues/hl` | HL 读 tool 的用例与读端口（ADR-0221 §2）；读 tool 由 bot 注册、在 bot Worker 跑，定义与实现归 venues/hl |
| `contexts/bot/src/application/hl/HlTrendReads.integration.test.ts` | 243 | `trade-execution/venues/hl` | HL 读 tool 的用例与读端口（ADR-0221 §2）；读 tool 由 bot 注册、在 bot Worker 跑，定义与实现归 venues/hl |
| `contexts/bot/src/application/hl/hlActivityReads.ts` | 398 | `trade-execution/venues/hl` | HL 读 tool 的用例与读端口（ADR-0221 §2）；读 tool 由 bot 注册、在 bot Worker 跑，定义与实现归 venues/hl |
| `contexts/bot/src/application/hl/hlLeaderboard.test.ts` | 132 | `trade-execution/venues/hl` | HL 读 tool 的用例与读端口（ADR-0221 §2）；读 tool 由 bot 注册、在 bot Worker 跑，定义与实现归 venues/hl |
| `contexts/bot/src/application/hl/hlLeaderboardReads.ts` | 40 | `trade-execution/venues/hl` | leaderboard 读端口（tool 用例只认这份语义）；适配器经 bot 的 server service binding 装配，留 `apps/bot` |
| `contexts/bot/src/application/hl/hlMarketMappers.ts` | 182 | `trade-execution/venues/hl` | HL 读 tool 的用例与读端口（ADR-0221 §2）；读 tool 由 bot 注册、在 bot Worker 跑，定义与实现归 venues/hl |
| `contexts/bot/src/application/hl/hlOrderMappers.ts` | 328 | `trade-execution/venues/hl` | HL 读 tool 的用例与读端口（ADR-0221 §2）；读 tool 由 bot 注册、在 bot Worker 跑，定义与实现归 venues/hl |
| `contexts/bot/src/application/hl/hlPerpMappers.ts` | 68 | `trade-execution/venues/hl` | HL 读 tool 的用例与读端口（ADR-0221 §2）；读 tool 由 bot 注册、在 bot Worker 跑，定义与实现归 venues/hl |
| `contexts/bot/src/application/hl/hlReaders.ts` | 85 | `trade-execution/venues/hl` | HL 读 tool 的用例与读端口（ADR-0221 §2）；读 tool 由 bot 注册、在 bot Worker 跑，定义与实现归 venues/hl |
| `contexts/bot/src/application/hl/hlTime.ts` | 9 | `trade-execution/venues/hl` | HL 读 tool 的用例与读端口（ADR-0221 §2）；读 tool 由 bot 注册、在 bot Worker 跑，定义与实现归 venues/hl |
| `contexts/bot/src/application/hl/hlTrendReads.ts` | 166 | `trade-execution/venues/hl` | HL 读 tool 的用例与读端口（ADR-0221 §2）；读 tool 由 bot 注册、在 bot Worker 跑，定义与实现归 venues/hl |
| `contexts/bot/src/application/model/ModelCredentialService.test.ts` | 634 | `bot` | 模型凭证与模型槽（`CREDENTIAL_KEK`），只因引用 `credentialEnvelope` 命中 |
| `contexts/bot/src/application/model/ModelCredentialService.ts` | 749 | `bot` | 模型凭证与模型槽（`CREDENTIAL_KEK`），只因引用 `credentialEnvelope` 命中 |
| `contexts/bot/src/application/ownerAccount.ts` | 44 | `bot` | 所有者账户模式摘要，被 HL 账户读 tool 引用，见「跨边界引用 · 反向引用」 |
| `contexts/bot/src/application/routineWire.ts` | 148 | `split` | → `trade-execution/application`：`RoutineAutoTradeRequestSchema` 与视图里 `autoTrade` / `budget` 投影；留 `bot`：Routine 增改、模板实例化请求与其余视图 |
| `contexts/bot/src/application/skills/SkillBotWrites.ts` | 357 | `bot` | skill 库与 bot 自写 skill（`persistent_change`），只因引用 `approval` / `ApprovalRepository` 命中 |
| `contexts/bot/src/application/skills/SkillService.botWriteCard.test.ts` | 165 | `bot` | skill 库与 bot 自写 skill（`persistent_change`），只因引用 `approval` / `ApprovalRepository` 命中 |
| `contexts/bot/src/application/skills/SkillService.ts` | 474 | `bot` | skill 库与 bot 自写 skill（`persistent_change`），只因引用 `approval` / `ApprovalRepository` 命中 |
| `contexts/bot/src/application/skills/skillServiceTypes.ts` | 136 | `bot` | skill 库与 bot 自写 skill（`persistent_change`），只因引用 `approval` / `ApprovalRepository` 命中 |
| `contexts/bot/src/application/strategy/StrategyDeploymentTools.test.ts` | 475 | `bot` | 部署管理 tool 的提议侧用例（读 strategy 检查 / 快照 → 建意图与卡，strategy 用假 RPC）；开实盘改由 execution 建审批后，`StrategyLiveDeploymentTools` 的批准段用例要改写 |
| `contexts/bot/src/application/strategy/StrategyLiveDeploymentTools.test.ts` | 410 | `bot` | 部署管理 tool 的提议侧用例（读 strategy 检查 / 快照 → 建意图与卡，strategy 用假 RPC）；开实盘改由 execution 建审批后，`StrategyLiveDeploymentTools` 的批准段用例要改写 |
| `contexts/bot/src/application/strategy/StrategyToolService.ts` | 242 | `bot` | bot 调 strategy Worker 的 RPC 客户端与部署管理服务，只因引用 `strategyDeployments` 命中 |
| `contexts/bot/src/application/strategy/strategyDeployments.ts` | 438 | `split` | 留 `bot`：模拟部署 prepare / execute，实盘的提议侧（`start_live_deployment` / `pause_live_deployment` / `stop_live_deployment` 的入参校验、读 strategy 检查、建预览，`prepareLiveStart` / `prepareOnLiveDeployment`）；→ `trade-execution/application`：`live_deployment` 审批的创建与结算、名册登记（ADR-0320 §6） |
| `contexts/bot/src/application/strategy/strategyRpcReach.ts` | 23 | `bot` | bot 调 strategy RPC 的触达封装，被 `strategyDeployments` 引用 |
| `contexts/bot/src/application/write/HlCancelPipeline.integration.test.ts` | 294 | `trade-execution/venues/hl` | HL 单个写 tool 的管线子类（建意图 / 报价 / wire / 回读差异点）；`*.testnet.test.ts` 与 `*.integration.test.ts` 随被测管线 |
| `contexts/bot/src/application/write/HlCancelPipeline.testnet.test.ts` | 298 | `trade-execution/venues/hl` | HL 单个写 tool 的管线子类（建意图 / 报价 / wire / 回读差异点）；`*.testnet.test.ts` 与 `*.integration.test.ts` 随被测管线 |
| `contexts/bot/src/application/write/HlCancelPipeline.ts` | 461 | `trade-execution/venues/hl` | HL 单个写 tool 的管线子类（建意图 / 报价 / wire / 回读差异点）；`*.testnet.test.ts` 与 `*.integration.test.ts` 随被测管线 |
| `contexts/bot/src/application/write/HlIsolatedMarginPipeline.ts` | 386 | `trade-execution/venues/hl` | HL 单个写 tool 的管线子类（建意图 / 报价 / wire / 回读差异点）；`*.testnet.test.ts` 与 `*.integration.test.ts` 随被测管线 |
| `contexts/bot/src/application/write/HlLeveragePipeline.ts` | 414 | `trade-execution/venues/hl` | HL 单个写 tool 的管线子类（建意图 / 报价 / wire / 回读差异点）；`*.testnet.test.ts` 与 `*.integration.test.ts` 随被测管线 |
| `contexts/bot/src/application/write/HlModifyPipeline.integration.test.ts` | 192 | `trade-execution/venues/hl` | HL 单个写 tool 的管线子类（建意图 / 报价 / wire / 回读差异点）；`*.testnet.test.ts` 与 `*.integration.test.ts` 随被测管线 |
| `contexts/bot/src/application/write/HlModifyPipeline.ts` | 593 | `trade-execution/venues/hl` | HL 单个写 tool 的管线子类（建意图 / 报价 / wire / 回读差异点）；`*.testnet.test.ts` 与 `*.integration.test.ts` 随被测管线 |
| `contexts/bot/src/application/write/HlModifyPositionTpsl.testnet.test.ts` | 324 | `trade-execution/venues/hl` | HL 逐仓保证金 / 杠杆 / TWAP / 仓位止盈止损的集成与 testnet 实测，随对应管线 |
| `contexts/bot/src/application/write/HlOrderPipeline.integration.test.ts` | 832 | `trade-execution/venues/hl` | HL 单个写 tool 的管线子类（建意图 / 报价 / wire / 回读差异点）；`*.testnet.test.ts` 与 `*.integration.test.ts` 随被测管线 |
| `contexts/bot/src/application/write/HlOrderPipeline.testnet.test.ts` | 422 | `trade-execution/venues/hl` | HL 单个写 tool 的管线子类（建意图 / 报价 / wire / 回读差异点）；`*.testnet.test.ts` 与 `*.integration.test.ts` 随被测管线 |
| `contexts/bot/src/application/write/HlOrderPipeline.ts` | 707 | `trade-execution/venues/hl` | HL 单个写 tool 的管线子类（建意图 / 报价 / wire / 回读差异点）；`*.testnet.test.ts` 与 `*.integration.test.ts` 随被测管线 |
| `contexts/bot/src/application/write/HlOrdersPipeline.integration.test.ts` | 279 | `trade-execution/venues/hl` | HL 单个写 tool 的管线子类（建意图 / 报价 / wire / 回读差异点）；`*.testnet.test.ts` 与 `*.integration.test.ts` 随被测管线 |
| `contexts/bot/src/application/write/HlOrdersPipeline.testnet.test.ts` | 245 | `trade-execution/venues/hl` | HL 单个写 tool 的管线子类（建意图 / 报价 / wire / 回读差异点）；`*.testnet.test.ts` 与 `*.integration.test.ts` 随被测管线 |
| `contexts/bot/src/application/write/HlOrdersPipeline.ts` | 526 | `trade-execution/venues/hl` | HL 单个写 tool 的管线子类（建意图 / 报价 / wire / 回读差异点）；`*.testnet.test.ts` 与 `*.integration.test.ts` 随被测管线 |
| `contexts/bot/src/application/write/HlPositionSettings.integration.test.ts` | 206 | `trade-execution/venues/hl` | HL 逐仓保证金 / 杠杆 / TWAP / 仓位止盈止损的集成与 testnet 实测，随对应管线 |
| `contexts/bot/src/application/write/HlPositionTpslPipeline.integration.test.ts` | 230 | `trade-execution/venues/hl` | HL 单个写 tool 的管线子类（建意图 / 报价 / wire / 回读差异点）；`*.testnet.test.ts` 与 `*.integration.test.ts` 随被测管线 |
| `contexts/bot/src/application/write/HlPositionTpslPipeline.ts` | 747 | `trade-execution/venues/hl` | HL 单个写 tool 的管线子类（建意图 / 报价 / wire / 回读差异点）；`*.testnet.test.ts` 与 `*.integration.test.ts` 随被测管线 |
| `contexts/bot/src/application/write/HlStrategyWrites.integration.test.ts` | 562 | `trade-execution/application` | strategy 实盘部署经写管线下单的主缝，随 `HlStrategyWrites` |
| `contexts/bot/src/application/write/HlStrategyWrites.ts` | 174 | `trade-execution/application` | `strategy_deployment` 来源的写入口（幂等、部署覆盖层、readiness），即 ADR-0320 §6 的 `request` / `readiness`；对 HL 管线的分派调用走 venues/hl |
| `contexts/bot/src/application/write/HlTwapMarginLeverage.testnet.test.ts` | 361 | `trade-execution/venues/hl` | HL 逐仓保证金 / 杠杆 / TWAP / 仓位止盈止损的集成与 testnet 实测，随对应管线 |
| `contexts/bot/src/application/write/HlTwapPipeline.integration.test.ts` | 200 | `trade-execution/venues/hl` | HL 单个写 tool 的管线子类（建意图 / 报价 / wire / 回读差异点）；`*.testnet.test.ts` 与 `*.integration.test.ts` 随被测管线 |
| `contexts/bot/src/application/write/HlTwapPipeline.ts` | 423 | `trade-execution/venues/hl` | HL 单个写 tool 的管线子类（建意图 / 报价 / wire / 回读差异点）；`*.testnet.test.ts` 与 `*.integration.test.ts` 随被测管线 |
| `contexts/bot/src/application/write/HlWebhookGate.integration.test.ts` | 125 | `trade-execution/application` | webhook 三条信号校验接进写管线 / 闸上下文跨全部写 tool 统一组装，测的是闸与上下文，随 `gateContextReader` 与 webhook 闸 |
| `contexts/bot/src/application/write/HlWriteGateContext.integration.test.ts` | 220 | `trade-execution/application` | webhook 三条信号校验接进写管线 / 闸上下文跨全部写 tool 统一组装，测的是闸与上下文，随 `gateContextReader` 与 webhook 闸 |
| `contexts/bot/src/application/write/TradingPolicyService.ts` | 128 | `trade-execution/application` | 交易策略与 kill switch 用例（读 / 改 / 收紧 / 调松只在手机），ADR-0320 §1 |
| `contexts/bot/src/application/write/__fixtures__/hlTestnetHarness.ts` | 165 | `trade-execution/venues/hl` | 写管线主缝夹具（真 schema + 真仓储 + 真委托签名口 + 真审批 + HL 内存替身）/ testnet 入金与 builder fee 辅助，随写管线进 venues/hl 的测试夹具 |
| `contexts/bot/src/application/write/__fixtures__/hlWriteHarness.ts` | 786 | `trade-execution/venues/hl` | 写管线主缝夹具（真 schema + 真仓储 + 真委托签名口 + 真审批 + HL 内存替身）/ testnet 入金与 builder fee 辅助，随写管线进 venues/hl 的测试夹具 |
| `contexts/bot/src/application/write/core/HlWritePipeline.ts` | 856 | `split` | → `trade-execution/application`：与 venue 无关的六段流程骨架（意图 → 策略闸 → 审批 → 执行账本 → 提交 → 审计）、幂等、闸上下文并入 claims；→ `trade-execution/venues/hl`：HL 专属的报价、wire、签名提交、按 cloid 回读钩子（各 `Hl*Pipeline` 子类实现的差异点） |
| `contexts/bot/src/application/write/core/dayPnlReader.ts` | 18 | `trade-execution/venues/hl` | HL 专属：日亏读 HL `portfolio.day` / 下单市场解析 / 执行阶段 HL 端口 / HL nonce 单调与串行车道 / HL 拒单原文分类 |
| `contexts/bot/src/application/write/core/gateContextReader.test.ts` | 204 | `trade-execution/application` | 策略闸上下文唯一组装处（SIG-24）：读 settings 快照、执行账本用量、日亏，并入调用方申报的收紧类 claims（ADR-0320 §2） |
| `contexts/bot/src/application/write/core/gateContextReader.ts` | 54 | `trade-execution/application` | 策略闸上下文唯一组装处（SIG-24）：读 settings 快照、执行账本用量、日亏，并入调用方申报的收紧类 claims（ADR-0320 §2） |
| `contexts/bot/src/application/write/core/hlOrderMarketReads.ts` | 72 | `trade-execution/venues/hl` | HL 专属：日亏读 HL `portfolio.day` / 下单市场解析 / 执行阶段 HL 端口 / HL nonce 单调与串行车道 / HL 拒单原文分类 |
| `contexts/bot/src/application/write/core/hlOrderPorts.ts` | 142 | `trade-execution/venues/hl` | HL 专属：日亏读 HL `portfolio.day` / 下单市场解析 / 执行阶段 HL 端口 / HL nonce 单调与串行车道 / HL 拒单原文分类 |
| `contexts/bot/src/application/write/core/hlWriteLane.ts` | 29 | `trade-execution/venues/hl` | HL 专属：日亏读 HL `portfolio.day` / 下单市场解析 / 执行阶段 HL 端口 / HL nonce 单调与串行车道 / HL 拒单原文分类 |
| `contexts/bot/src/application/write/core/meteredHlOrderGateway.test.ts` | 120 | `trade-execution/venues/hl` | HL `/exchange` 请求计量装饰（`hl_request` 指标原料），包的是 HL 下单网关 |
| `contexts/bot/src/application/write/core/meteredHlOrderGateway.ts` | 100 | `trade-execution/venues/hl` | HL `/exchange` 请求计量装饰（`hl_request` 指标原料），包的是 HL 下单网关 |
| `contexts/bot/src/application/write/core/routineAutoTradeReader.ts` | 94 | `trade-execution/application` | 按执行账本现算 Routine 自动下单预算 / 当日交易用量（账本归 trade-execution） |
| `contexts/bot/src/application/write/core/runModelOriginReader.ts` | 10 | `trade-execution/application` | 来源 Run 模型来源读口；ADR-0320 §2 改由 bot 申报 `claims`，此端口在搬迁时变成 claims 字段，类型落 application |
| `contexts/bot/src/application/write/core/tradingUsageReader.ts` | 22 | `trade-execution/application` | 按执行账本现算 Routine 自动下单预算 / 当日交易用量（账本归 trade-execution） |
| `contexts/bot/src/application/write/core/writeDenialMessages.ts` | 32 | `trade-execution/application` | 闸拒绝码 → 给模型的说明（闸理由码在 domain，文案随闸出） |
| `contexts/bot/src/application/write/core/writeRejection.ts` | 36 | `trade-execution/venues/hl` | HL 专属：日亏读 HL `portfolio.day` / 下单市场解析 / 执行阶段 HL 端口 / HL nonce 单调与串行车道 / HL 拒单原文分类 |
| `contexts/bot/src/application/write/hlCancelReads.ts` | 201 | `trade-execution/venues/hl` | 撤单 / 改单的读侧（挂单 + TWAP 快照与回读），只经 perps / spot `/server` 门 |
| `contexts/bot/src/application/write/hlModifyReads.ts` | 134 | `trade-execution/venues/hl` | 撤单 / 改单的读侧（挂单 + TWAP 快照与回读），只经 perps / spot `/server` 门 |
| `contexts/bot/src/application/write/hlOrderOutcome.ts` | 197 | `trade-execution/venues/hl` | HL 回执 / 拒单原文 / 按单号回读 → 结果映射 |
| `contexts/bot/src/application/write/hlOrdersOutcome.ts` | 106 | `trade-execution/venues/hl` | HL 回执 / 拒单原文 / 按单号回读 → 结果映射 |
| `contexts/bot/src/domain/calculators/approvalLedger.test.ts` | 122 | `bot` | 审批台账块 / 回执挂线程消息，线程与压缩域；输入改读 `ApprovalProjection` |
| `contexts/bot/src/domain/calculators/approvalLedger.ts` | 133 | `bot` | 审批台账块 / 回执挂线程消息，线程与压缩域；输入改读 `ApprovalProjection` |
| `contexts/bot/src/domain/calculators/approvalReceipts.test.ts` | 168 | `bot` | 审批台账块 / 回执挂线程消息，线程与压缩域；输入改读 `ApprovalProjection` |
| `contexts/bot/src/domain/calculators/approvalReceipts.ts` | 220 | `bot` | 审批台账块 / 回执挂线程消息，线程与压缩域；输入改读 `ApprovalProjection` |
| `contexts/bot/src/domain/calculators/compaction/compactionPlan.test.ts` | 167 | `bot` | 压缩计划 / 摘要序列化 / 约束账本，Run 与长对话域，只因引用 `approval` / `approvalLedger` 命中 |
| `contexts/bot/src/domain/calculators/compaction/summaryInput.ts` | 255 | `bot` | 压缩计划 / 摘要序列化 / 约束账本，Run 与长对话域，只因引用 `approval` / `approvalLedger` 命中 |
| `contexts/bot/src/domain/calculators/hl/candleSummary.test.ts` | 23 | `trade-execution/venues/hl` | HL 读 tool 的纯公式（TWAP 进度 / K 线区间摘要），读用例与撤单读侧共用 |
| `contexts/bot/src/domain/calculators/hl/candleSummary.ts` | 39 | `trade-execution/venues/hl` | HL 读 tool 的纯公式（TWAP 进度 / K 线区间摘要），读用例与撤单读侧共用 |
| `contexts/bot/src/domain/calculators/hl/hlRedline.test.ts` | 64 | `bot` | HL 两条红线判定（colo 权重预算 / 429 率，Analytics Engine 聚合），运营告警，只因路径在 `/hl/` 下命中 |
| `contexts/bot/src/domain/calculators/hl/hlRedline.ts` | 78 | `bot` | HL 两条红线判定（colo 权重预算 / 429 率，Analytics Engine 聚合），运营告警，只因路径在 `/hl/` 下命中 |
| `contexts/bot/src/domain/calculators/hl/twapProgress.test.ts` | 23 | `trade-execution/venues/hl` | HL 读 tool 的纯公式（TWAP 进度 / K 线区间摘要），读用例与撤单读侧共用 |
| `contexts/bot/src/domain/calculators/hl/twapProgress.ts` | 34 | `trade-execution/venues/hl` | HL 读 tool 的纯公式（TWAP 进度 / K 线区间摘要），读用例与撤单读侧共用 |
| `contexts/bot/src/domain/calculators/profileWritePolicy.ts` | 34 | `bot` | 画像写判定 / 推送判定 / 线程纯函数，只因引用 `approval` / `hlCards` 命中 |
| `contexts/bot/src/domain/calculators/pushPolicy.ts` | 59 | `bot` | 画像写判定 / 推送判定 / 线程纯函数，只因引用 `approval` / `hlCards` 命中 |
| `contexts/bot/src/domain/calculators/routine/autoTradeDraft.test.ts` | 30 | `trade-execution/domain` | Routine「允许自动下单」表单草稿（两壳共用，校验与 `RoutineAutoTradeRequestSchema` 同界），随授权归 execution |
| `contexts/bot/src/domain/calculators/routine/autoTradeDraft.ts` | 45 | `trade-execution/domain` | Routine「允许自动下单」表单草稿（两壳共用，校验与 `RoutineAutoTradeRequestSchema` 同界），随授权归 execution |
| `contexts/bot/src/domain/calculators/routine/routineTaskSource.ts` | 26 | `bot` | Routine task 来源可信判定 / webhook Run 结局：输入是本 Run 审批与账本摘要，由 bot 向 execution 读后判 |
| `contexts/bot/src/domain/calculators/routine/webhookRunOutcome.ts` | 39 | `bot` | Routine task 来源可信判定 / webhook Run 结局：输入是本 Run 审批与账本摘要，由 bot 向 execution 读后判 |
| `contexts/bot/src/domain/calculators/routineView.test.ts` | 275 | `bot` | Routine 窄视图（模型输入组装），Run 域，只因引用 `approvalLedger` 命中 |
| `contexts/bot/src/domain/calculators/routineView.ts` | 264 | `bot` | Routine 窄视图（模型输入组装），Run 域，只因引用 `approvalLedger` 命中 |
| `contexts/bot/src/domain/calculators/threadModel.ts` | 655 | `bot` | 画像写判定 / 推送判定 / 线程纯函数，只因引用 `approval` / `hlCards` 命中 |
| `contexts/bot/src/domain/calculators/write/deploymentOverrideGate.test.ts` | 80 | `trade-execution/domain` | 策略闸 / 部署覆盖层 / Routine 预算 / 当日用量 / webhook 信号闸 / strategy 写回执，venue 无关的闸语义与账本口径 |
| `contexts/bot/src/domain/calculators/write/deploymentOverrideGate.ts` | 59 | `trade-execution/domain` | 策略闸 / 部署覆盖层 / Routine 预算 / 当日用量 / webhook 信号闸 / strategy 写回执，venue 无关的闸语义与账本口径 |
| `contexts/bot/src/domain/calculators/write/hlCancel.test.ts` | 241 | `trade-execution/venues/hl` | HL 写意图的纯函数：展开快照 / 报价成 wire / 回执归结论（BigNumber，HL 5 位有效数字等规则） |
| `contexts/bot/src/domain/calculators/write/hlCancel.ts` | 234 | `trade-execution/venues/hl` | HL 写意图的纯函数：展开快照 / 报价成 wire / 回执归结论（BigNumber，HL 5 位有效数字等规则） |
| `contexts/bot/src/domain/calculators/write/hlModify.test.ts` | 286 | `trade-execution/venues/hl` | HL 写意图的纯函数：展开快照 / 报价成 wire / 回执归结论（BigNumber，HL 5 位有效数字等规则） |
| `contexts/bot/src/domain/calculators/write/hlModify.ts` | 452 | `trade-execution/venues/hl` | HL 写意图的纯函数：展开快照 / 报价成 wire / 回执归结论（BigNumber，HL 5 位有效数字等规则） |
| `contexts/bot/src/domain/calculators/write/hlOrderFill.test.ts` | 11 | `trade-execution/venues/hl` | HL 写意图的纯函数：展开快照 / 报价成 wire / 回执归结论（BigNumber，HL 5 位有效数字等规则） |
| `contexts/bot/src/domain/calculators/write/hlOrderFill.ts` | 9 | `trade-execution/venues/hl` | HL 写意图的纯函数：展开快照 / 报价成 wire / 回执归结论（BigNumber，HL 5 位有效数字等规则） |
| `contexts/bot/src/domain/calculators/write/hlOrderQuote.test.ts` | 210 | `trade-execution/venues/hl` | HL 写意图的纯函数：展开快照 / 报价成 wire / 回执归结论（BigNumber，HL 5 位有效数字等规则） |
| `contexts/bot/src/domain/calculators/write/hlOrderQuote.ts` | 236 | `trade-execution/venues/hl` | HL 写意图的纯函数：展开快照 / 报价成 wire / 回执归结论（BigNumber，HL 5 位有效数字等规则） |
| `contexts/bot/src/domain/calculators/write/hlOrdersQuote.test.ts` | 69 | `trade-execution/venues/hl` | HL 写意图的纯函数：展开快照 / 报价成 wire / 回执归结论（BigNumber，HL 5 位有效数字等规则） |
| `contexts/bot/src/domain/calculators/write/hlOrdersQuote.ts` | 38 | `trade-execution/venues/hl` | HL 写意图的纯函数：展开快照 / 报价成 wire / 回执归结论（BigNumber，HL 5 位有效数字等规则） |
| `contexts/bot/src/domain/calculators/write/hlPositionSettings.test.ts` | 138 | `trade-execution/venues/hl` | HL 写意图的纯函数：展开快照 / 报价成 wire / 回执归结论（BigNumber，HL 5 位有效数字等规则） |
| `contexts/bot/src/domain/calculators/write/hlPositionSettings.ts` | 211 | `trade-execution/venues/hl` | HL 写意图的纯函数：展开快照 / 报价成 wire / 回执归结论（BigNumber，HL 5 位有效数字等规则） |
| `contexts/bot/src/domain/calculators/write/hlPositionTpsl.test.ts` | 221 | `trade-execution/venues/hl` | HL 写意图的纯函数：展开快照 / 报价成 wire / 回执归结论（BigNumber，HL 5 位有效数字等规则） |
| `contexts/bot/src/domain/calculators/write/hlPositionTpsl.ts` | 295 | `trade-execution/venues/hl` | HL 写意图的纯函数：展开快照 / 报价成 wire / 回执归结论（BigNumber，HL 5 位有效数字等规则） |
| `contexts/bot/src/domain/calculators/write/hlTwap.test.ts` | 102 | `trade-execution/venues/hl` | HL 写意图的纯函数：展开快照 / 报价成 wire / 回执归结论（BigNumber，HL 5 位有效数字等规则） |
| `contexts/bot/src/domain/calculators/write/hlTwap.ts` | 160 | `trade-execution/venues/hl` | HL 写意图的纯函数：展开快照 / 报价成 wire / 回执归结论（BigNumber，HL 5 位有效数字等规则） |
| `contexts/bot/src/domain/calculators/write/permissionWidening.ts` | 29 | `bot` | 持久变更闸里的「放宽权限提议」（connection grant），与交易无关，只因路径在 `write/` 下命中 |
| `contexts/bot/src/domain/calculators/write/routineAutoTradeBudget.test.ts` | 48 | `trade-execution/domain` | 策略闸 / 部署覆盖层 / Routine 预算 / 当日用量 / webhook 信号闸 / strategy 写回执，venue 无关的闸语义与账本口径 |
| `contexts/bot/src/domain/calculators/write/routineAutoTradeBudget.ts` | 47 | `trade-execution/domain` | 策略闸 / 部署覆盖层 / Routine 预算 / 当日用量 / webhook 信号闸 / strategy 写回执，venue 无关的闸语义与账本口径 |
| `contexts/bot/src/domain/calculators/write/strategyWriteOutcome.test.ts` | 365 | `trade-execution/domain` | 策略闸 / 部署覆盖层 / Routine 预算 / 当日用量 / webhook 信号闸 / strategy 写回执，venue 无关的闸语义与账本口径 |
| `contexts/bot/src/domain/calculators/write/strategyWriteOutcome.ts` | 140 | `trade-execution/domain` | 策略闸 / 部署覆盖层 / Routine 预算 / 当日用量 / webhook 信号闸 / strategy 写回执，venue 无关的闸语义与账本口径 |
| `contexts/bot/src/domain/calculators/write/tradingUsage.test.ts` | 143 | `trade-execution/domain` | 策略闸 / 部署覆盖层 / Routine 预算 / 当日用量 / webhook 信号闸 / strategy 写回执，venue 无关的闸语义与账本口径 |
| `contexts/bot/src/domain/calculators/write/tradingUsage.ts` | 131 | `trade-execution/domain` | 策略闸 / 部署覆盖层 / Routine 预算 / 当日用量 / webhook 信号闸 / strategy 写回执，venue 无关的闸语义与账本口径 |
| `contexts/bot/src/domain/calculators/write/webhookSignalGate.test.ts` | 234 | `trade-execution/domain` | 策略闸 / 部署覆盖层 / Routine 预算 / 当日用量 / webhook 信号闸 / strategy 写回执，venue 无关的闸语义与账本口径 |
| `contexts/bot/src/domain/calculators/write/webhookSignalGate.ts` | 154 | `trade-execution/domain` | 策略闸 / 部署覆盖层 / Routine 预算 / 当日用量 / webhook 信号闸 / strategy 写回执，venue 无关的闸语义与账本口径 |
| `contexts/bot/src/domain/calculators/write/writePolicyGate.test.ts` | 1156 | `trade-execution/domain` | 策略闸 / 部署覆盖层 / Routine 预算 / 当日用量 / webhook 信号闸 / strategy 写回执，venue 无关的闸语义与账本口径 |
| `contexts/bot/src/domain/calculators/write/writePolicyGate.ts` | 613 | `trade-execution/domain` | 策略闸 / 部署覆盖层 / Routine 预算 / 当日用量 / webhook 信号闸 / strategy 写回执，venue 无关的闸语义与账本口径 |
| `contexts/bot/src/domain/channel/plainObject.ts` | 14 | `bot` | Telegram 审批分档与 update 路由（ADR-0306），只因引用 `approval` 命中 |
| `contexts/bot/src/domain/channel/telegramApproval.test.ts` | 246 | `bot` | Telegram 审批分档与 update 路由（ADR-0306），只因引用 `approval` 命中 |
| `contexts/bot/src/domain/channel/telegramApproval.ts` | 339 | `bot` | Telegram 审批分档与 update 路由（ADR-0306），只因引用 `approval` 命中 |
| `contexts/bot/src/domain/channel/telegramRender.ts` | 284 | `bot` | Telegram 审批分档与 update 路由（ADR-0306），只因引用 `approval` 命中 |
| `contexts/bot/src/domain/channel/telegramUpdate.ts` | 134 | `bot` | Telegram 审批分档与 update 路由（ADR-0306），只因引用 `approval` 命中 |
| `contexts/bot/src/domain/connections/connectionDraft.ts` | 211 | `bot` | 连接授权草稿形状，被 `connectOAuthState` 引用 |
| `contexts/bot/src/domain/connectors/connectorErrors.ts` | 74 | `bot` | connector 公共错误形状 / 代理与检索测试，被 venues/hl 的 tool 契约引用或引用 HL 清单做样本 |
| `contexts/bot/src/domain/connectors/connectorManifest.ts` | 101 | `bot` | connector 清单类型 / tool 输出外壳构建器 / 对外写意图，bot 的 connector 机制；venues/hl 的 tool 契约依赖前两者，见「跨边界引用 · 反向引用」 |
| `contexts/bot/src/domain/connectors/connectorOutput.ts` | 166 | `bot` | connector 清单类型 / tool 输出外壳构建器 / 对外写意图，bot 的 connector 机制；venues/hl 的 tool 契约依赖前两者，见「跨边界引用 · 反向引用」 |
| `contexts/bot/src/domain/connectors/connectorProxy.test.ts` | 113 | `bot` | connector 公共错误形状 / 代理与检索测试，被 venues/hl 的 tool 契约引用或引用 HL 清单做样本 |
| `contexts/bot/src/domain/connectors/contentProvenance.test.ts` | 61 | `bot` | connector 内容来源与对外写闸（`external_write`），只因引用 `approval*` 命中 |
| `contexts/bot/src/domain/connectors/contentProvenance.ts` | 43 | `bot` | connector 内容来源与对外写闸（`external_write`），只因引用 `approval*` 命中 |
| `contexts/bot/src/domain/connectors/custom-mcp/customMcp.ts` | 184 | `bot` | 各 connector 的 tool 契约，被对应对外写确认卡引用 |
| `contexts/bot/src/domain/connectors/custom-mcp/customMcpSearch.test.ts` | 73 | `bot` | connector 公共错误形状 / 代理与检索测试，被 venues/hl 的 tool 契约引用或引用 HL 清单做样本 |
| `contexts/bot/src/domain/connectors/externalWrite.ts` | 213 | `bot` | connector 清单类型 / tool 输出外壳构建器 / 对外写意图，bot 的 connector 机制；venues/hl 的 tool 契约依赖前两者，见「跨边界引用 · 反向引用」 |
| `contexts/bot/src/domain/connectors/externalWriteGate.ts` | 111 | `bot` | connector 内容来源与对外写闸（`external_write`），只因引用 `approval*` 命中 |
| `contexts/bot/src/domain/connectors/gmail/gmailTools.ts` | 220 | `bot` | 各 connector 的 tool 契约，被对应对外写确认卡引用 |
| `contexts/bot/src/domain/connectors/google-calendar/googleCalendarTools.ts` | 361 | `bot` | 各 connector 的 tool 契约，被对应对外写确认卡引用 |
| `contexts/bot/src/domain/connectors/google-drive/googleDriveTools.ts` | 236 | `bot` | 各 connector 的 tool 契约，被对应对外写确认卡引用 |
| `contexts/bot/src/domain/connectors/hl/hlAccount.ts` | 96 | `trade-execution/venues/hl` | HL connector 清单、读 tool 契约、写意图 tool 契约与卡片线上形状（`hlCards` / `hlToolNames` 零依赖，`.` 门也发布） |
| `contexts/bot/src/domain/connectors/hl/hlAdjustIsolatedMargin.ts` | 61 | `trade-execution/venues/hl` | HL connector 清单、读 tool 契约、写意图 tool 契约与卡片线上形状（`hlCards` / `hlToolNames` 零依赖，`.` 门也发布） |
| `contexts/bot/src/domain/connectors/hl/hlCancelOrders.ts` | 83 | `trade-execution/venues/hl` | HL connector 清单、读 tool 契约、写意图 tool 契约与卡片线上形状（`hlCards` / `hlToolNames` 零依赖，`.` 门也发布） |
| `contexts/bot/src/domain/connectors/hl/hlCandles.ts` | 81 | `trade-execution/venues/hl` | HL connector 清单、读 tool 契约、写意图 tool 契约与卡片线上形状（`hlCards` / `hlToolNames` 零依赖，`.` 门也发布） |
| `contexts/bot/src/domain/connectors/hl/hlCards.ts` | 195 | `trade-execution/venues/hl` | HL connector 清单、读 tool 契约、写意图 tool 契约与卡片线上形状（`hlCards` / `hlToolNames` 零依赖，`.` 门也发布） |
| `contexts/bot/src/domain/connectors/hl/hlClosePosition.ts` | 48 | `trade-execution/venues/hl` | HL connector 清单、读 tool 契约、写意图 tool 契约与卡片线上形状（`hlCards` / `hlToolNames` 零依赖，`.` 门也发布） |
| `contexts/bot/src/domain/connectors/hl/hlConnector.ts` | 177 | `trade-execution/venues/hl` | HL connector 清单、读 tool 契约、写意图 tool 契约与卡片线上形状（`hlCards` / `hlToolNames` 零依赖，`.` 门也发布） |
| `contexts/bot/src/domain/connectors/hl/hlLeaderboard.ts` | 95 | `trade-execution/venues/hl` | HL connector 清单、读 tool 契约、写意图 tool 契约与卡片线上形状（`hlCards` / `hlToolNames` 零依赖，`.` 门也发布） |
| `contexts/bot/src/domain/connectors/hl/hlMarkets.ts` | 234 | `trade-execution/venues/hl` | HL connector 清单、读 tool 契约、写意图 tool 契约与卡片线上形状（`hlCards` / `hlToolNames` 零依赖，`.` 门也发布） |
| `contexts/bot/src/domain/connectors/hl/hlModifyOrder.ts` | 79 | `trade-execution/venues/hl` | HL connector 清单、读 tool 契约、写意图 tool 契约与卡片线上形状（`hlCards` / `hlToolNames` 零依赖，`.` 门也发布） |
| `contexts/bot/src/domain/connectors/hl/hlOrders.ts` | 177 | `trade-execution/venues/hl` | HL connector 清单、读 tool 契约、写意图 tool 契约与卡片线上形状（`hlCards` / `hlToolNames` 零依赖，`.` 门也发布） |
| `contexts/bot/src/domain/connectors/hl/hlPerformance.ts` | 50 | `trade-execution/venues/hl` | HL connector 清单、读 tool 契约、写意图 tool 契约与卡片线上形状（`hlCards` / `hlToolNames` 零依赖，`.` 门也发布） |
| `contexts/bot/src/domain/connectors/hl/hlPlaceOrder.ts` | 115 | `trade-execution/venues/hl` | HL connector 清单、读 tool 契约、写意图 tool 契约与卡片线上形状（`hlCards` / `hlToolNames` 零依赖，`.` 门也发布） |
| `contexts/bot/src/domain/connectors/hl/hlPlaceOrders.ts` | 72 | `trade-execution/venues/hl` | HL connector 清单、读 tool 契约、写意图 tool 契约与卡片线上形状（`hlCards` / `hlToolNames` 零依赖，`.` 门也发布） |
| `contexts/bot/src/domain/connectors/hl/hlPlaceTwap.ts` | 80 | `trade-execution/venues/hl` | HL connector 清单、读 tool 契约、写意图 tool 契约与卡片线上形状（`hlCards` / `hlToolNames` 零依赖，`.` 门也发布） |
| `contexts/bot/src/domain/connectors/hl/hlSetLeverage.ts` | 55 | `trade-execution/venues/hl` | HL connector 清单、读 tool 契约、写意图 tool 契约与卡片线上形状（`hlCards` / `hlToolNames` 零依赖，`.` 门也发布） |
| `contexts/bot/src/domain/connectors/hl/hlSetPositionTpsl.ts` | 87 | `trade-execution/venues/hl` | HL connector 清单、读 tool 契约、写意图 tool 契约与卡片线上形状（`hlCards` / `hlToolNames` 零依赖，`.` 门也发布） |
| `contexts/bot/src/domain/connectors/hl/hlToolNames.ts` | 13 | `trade-execution/venues/hl` | HL connector 清单、读 tool 契约、写意图 tool 契约与卡片线上形状（`hlCards` / `hlToolNames` 零依赖，`.` 门也发布） |
| `contexts/bot/src/domain/connectors/hl/hlTradeHistory.ts` | 166 | `trade-execution/venues/hl` | HL connector 清单、读 tool 契约、写意图 tool 契约与卡片线上形状（`hlCards` / `hlToolNames` 零依赖，`.` 门也发布） |
| `contexts/bot/src/domain/connectors/hl/hlTrader.ts` | 93 | `trade-execution/venues/hl` | HL connector 清单、读 tool 契约、写意图 tool 契约与卡片线上形状（`hlCards` / `hlToolNames` 零依赖，`.` 门也发布） |
| `contexts/bot/src/domain/connectors/notion/notionTools.ts` | 99 | `bot` | 各 connector 的 tool 契约，被对应对外写确认卡引用 |
| `contexts/bot/src/domain/connectors/telegram/telegramTools.ts` | 96 | `bot` | 各 connector 的 tool 契约，被对应对外写确认卡引用 |
| `contexts/bot/src/domain/entities/approval.test.ts` | 100 | `approval-protocol` | `nextApproval` / `canonicalIntent` 的纯函数用例，随这两个导出搬走 |
| `contexts/bot/src/domain/entities/approval.ts` | 256 | `split` | → `approval-protocol`：`APPROVAL_STATUSES` / `ApprovalStatus` / `APPROVAL_OUTCOMES` / `ApprovalOutcome` / `isApprovalOutcome` / `ApprovalEvent` / `nextApproval` / `canonicalIntent` / `ApprovalClient` / `ApprovalAnswerer` / `ApprovalDecider` / `APPROVAL_DECIDERS`；→ `trade-execution/domain`：`VENUE_WRITE_APPROVAL_TTL_MS`、venue 理由码（`per_trade_confirmation` `exceeds_order_notional` `exceeds_daily_notional` `routine_not_opted_in` `delegation_inactive` `routine_budget_exhausted` `liquidation_distance_low` 与 5 个 `webhook_*`）、`venue_write` 种类声明；留 `bot`：`persistent_change` / `computer_effect` / `external_write` 三个种类、`PERSISTENT_CHANGE_APPROVAL_TTL_MS` / `EXTERNAL_WRITE_APPROVAL_TTL_MS`、其余理由码、`Approval` 里 bot 来源字段（`botId` `sourceRunId` `skillsInContext` `taintSources`）；`Approval` 本体拆成 `ApprovalProjection`（approval-protocol）+ 各 kind 的 origin |
| `contexts/bot/src/domain/entities/auditEvent.ts` | 62 | `split` | → `trade-execution/domain`：写管线 11 个 stage（`intent_created` `quoted` `gated` `approved` `denied` `expired` `requoted` `submitted` `settled` `unresolved` `recovered`）与所有者级 `kill_switch` / `policy_changed`；留 `bot`：`computer_*` / `desktop_*` / `tool_unloaded` / `connection_*` 等其余 stage。`AuditEvent` 形状同构，两份存储各持一份 |
| `contexts/bot/src/domain/entities/compaction.ts` | 106 | `bot` | 压缩花费账 / 对外写执行账本（`external_write`，沿用 `nextExecution`），ADR-0320 不动 |
| `contexts/bot/src/domain/entities/delegation.test.ts` | 198 | `trade-execution/domain` | 委托授权实体 / 交易策略实体（档位与闸维度） |
| `contexts/bot/src/domain/entities/delegation.ts` | 227 | `trade-execution/domain` | 委托授权实体 / 交易策略实体（档位与闸维度） |
| `contexts/bot/src/domain/entities/externalWriteExecution.ts` | 19 | `bot` | 压缩花费账 / 对外写执行账本（`external_write`，沿用 `nextExecution`），ADR-0320 不动 |
| `contexts/bot/src/domain/entities/liveDeploymentReport.test.ts` | 27 | `trade-execution/domain` | strategy 报来的实盘部署数（供委托续期提醒注明），随实盘名册归 execution |
| `contexts/bot/src/domain/entities/liveDeploymentReport.ts` | 24 | `trade-execution/domain` | strategy 报来的实盘部署数（供委托续期提醒注明），随实盘名册归 execution |
| `contexts/bot/src/domain/entities/owner.ts` | 78 | `bot` | 所有者实体（含 `SealedApiKey`），被 `credentialEnvelope` 引用 |
| `contexts/bot/src/domain/entities/routine.ts` | 102 | `split` | → `trade-execution/domain`：`RoutineAutoTrade` 接口与 `Routine.autoTrade` 字段（授权改存 execution）；留 `bot`：`Routine` 其余字段 |
| `contexts/bot/src/domain/entities/tradingPolicy.test.ts` | 107 | `trade-execution/domain` | 委托授权实体 / 交易策略实体（档位与闸维度） |
| `contexts/bot/src/domain/entities/tradingPolicy.ts` | 139 | `trade-execution/domain` | 委托授权实体 / 交易策略实体（档位与闸维度） |
| `contexts/bot/src/domain/entities/tradingPolicySchema.ts` | 63 | `trade-execution/domain` | 交易策略入参校验（形状 + 平台硬顶） |
| `contexts/bot/src/domain/entities/venueExecution.ts` | 73 | `trade-execution/domain` | 执行账本实体（一行一次 venue 写尝试，key = cloid） |
| `contexts/bot/src/domain/skills/content/skillNoTraining.test.ts` | 45 | `bot` | skill 库纯函数与协议，只因引用 `approval` / `approvalProtocol` / `hlConnector` 命中 |
| `contexts/bot/src/domain/skills/usage/routineSkillRefs.ts` | 346 | `bot` | skill 库纯函数与协议，只因引用 `approval` / `approvalProtocol` / `hlConnector` 命中 |
| `contexts/bot/src/domain/skills/usage/skillBotWrite.ts` | 225 | `bot` | skill 库纯函数与协议，只因引用 `approval` / `approvalProtocol` / `hlConnector` 命中 |
| `contexts/bot/src/domain/skills/usage/skillWriteProtocol.ts` | 170 | `bot` | skill 库纯函数与协议，只因引用 `approval` / `approvalProtocol` / `hlConnector` 命中 |
| `contexts/bot/src/domain/skills/usage/skillsInContext.ts` | 126 | `bot` | skill 库纯函数与协议，只因引用 `approval` / `approvalProtocol` / `hlConnector` 命中 |
| `contexts/bot/src/domain/templates/templateExamples.test.ts` | 68 | `bot` | 模板示例对话，只因引用 `hlToolNames` 命中 |
| `contexts/bot/src/domain/templates/templateExamples.ts` | 179 | `bot` | 模板示例对话，只因引用 `hlToolNames` 命中 |
| `contexts/bot/src/domain/tools/core/connectionGrantTool.test.ts` | 112 | `bot` | tool 注册表与 propose 类 tool 契约（bot 注册 HL 读 / 写意图 tool，定义来自 venues/hl），见「跨边界引用」 |
| `contexts/bot/src/domain/tools/core/connectionGrantTool.ts` | 178 | `bot` | tool 注册表与 propose 类 tool 契约（bot 注册 HL 读 / 写意图 tool，定义来自 venues/hl），见「跨边界引用」 |
| `contexts/bot/src/domain/tools/core/proposeTools.ts` | 534 | `bot` | tool 注册表与 propose 类 tool 契约（bot 注册 HL 读 / 写意图 tool，定义来自 venues/hl），见「跨边界引用」 |
| `contexts/bot/src/domain/tools/core/saveSkillTool.ts` | 256 | `bot` | tool 注册表与 propose 类 tool 契约（bot 注册 HL 读 / 写意图 tool，定义来自 venues/hl），见「跨边界引用」 |
| `contexts/bot/src/domain/tools/strategy/strategyCaller.ts` | 29 | `bot` | tool 注册表与 propose 类 tool 契约（bot 注册 HL 读 / 写意图 tool，定义来自 venues/hl），见「跨边界引用」 |
| `contexts/bot/src/domain/tools/strategy/strategyCards.ts` | 129 | `bot` | tool 注册表与 propose 类 tool 契约（bot 注册 HL 读 / 写意图 tool，定义来自 venues/hl），见「跨边界引用」 |
| `contexts/bot/src/domain/tools/strategy/strategyToolNames.ts` | 25 | `bot` | tool 注册表与 propose 类 tool 契约（bot 注册 HL 读 / 写意图 tool，定义来自 venues/hl），见「跨边界引用」 |
| `contexts/bot/src/domain/tools/strategy/strategyTools.ts` | 368 | `bot` | tool 注册表与 propose 类 tool 契约（bot 注册 HL 读 / 写意图 tool，定义来自 venues/hl），见「跨边界引用」 |
| `contexts/bot/src/domain/tools/textTrust.ts` | 138 | `bot` | tool 注册表与 propose 类 tool 契约（bot 注册 HL 读 / 写意图 tool，定义来自 venues/hl），见「跨边界引用」 |
| `contexts/bot/src/domain/tools/toolDefinitions.snapshot.test.ts` | 47 | `bot` | tool 注册表与 propose 类 tool 契约（bot 注册 HL 读 / 写意图 tool，定义来自 venues/hl），见「跨边界引用」 |
| `contexts/bot/src/domain/tools/toolFacts.ts` | 132 | `split` | → `trade-execution/domain`（或共享网络类型）：`ToolNetwork`（`mainnet` / `testnet`，trade 侧 29 个文件引用）；留 `bot`：`ToolLayer` / `ToolEffect` / `ExternalWriteClass` / `TaintedAuto` / `ToolRecovery` / `ToolFacts` / `ToolContract` / `BuiltinToolPack` / `recoveryOf`（tool 注册表事实，trade 侧不应依赖） |
| `contexts/bot/src/domain/tools/toolPacks.test.ts` | 621 | `bot` | tool 注册表与 propose 类 tool 契约（bot 注册 HL 读 / 写意图 tool，定义来自 venues/hl），见「跨边界引用」 |
| `contexts/bot/src/domain/tools/toolRegistry.ts` | 640 | `bot` | tool 注册表与 propose 类 tool 契约（bot 注册 HL 读 / 写意图 tool，定义来自 venues/hl），见「跨边界引用」 |
| `contexts/bot/src/domain/value-objects/agentAuthorization.ts` | 125 | `trade-execution/domain` | 委托授权签发请求与 attestation 域常量（`AGENT_AUTHORIZATION_DOMAIN`，手机金库对拍），只被委托授权用例 / hook / 夹具引用 |
| `contexts/bot/src/domain/value-objects/agentAuthorization.test.ts` | 103 | `trade-execution/domain` | 补列（SIG-136 遗留，SIG-86 落）：被测 `agentAuthorization.ts` 判 `trade-execution/domain`，本测试随它走 |
| `contexts/bot/src/domain/value-objects/approvalProtocol.ts` | 137 | `split` | → `approval-protocol`：`ApprovalReceipt` / `ApprovalView` / `ApprovalExecutionFailure` / `APPROVAL_NOT_PENDING`（线上投影，ADR-0321 `ApprovalProjection`）；→ `trade-execution/domain`：`WebhookApprovalContext`、`ExecutedWithinPolicyOutput` 里 venue 写的部分；留 `bot`：`AwaitingApprovalOutput`（tool 即时输出，进线程）、`APPROVAL_RECEIPTS_METADATA_KEY`、`CONFIRMATION_CARD_GUIDANCE` |
| `contexts/bot/src/domain/value-objects/botConfig.ts` | 571 | `split` | → `trade-execution/domain`：`placeOrdersMaxOf` 与 `ComputerConfigSchema.placeOrdersMax` 键（引用 `hlOrdersProtocol` 的 3 个常量；execution 自持配置，不再读 `BOT_CONFIG`）；留 `bot`：其余全部（含 `HlRedlineConfig`——它管 colo 的 HL 权重预算，与写无关） |
| `contexts/bot/src/domain/value-objects/decimal.ts` | 33 | `bot` | bot 域的通用 VO / 原语（十进制串 / 输出落精度 / 线上守卫 / Run 枚举含 `ModelOrigin` / 污染来源 / 会话能力），被 trade 侧大量引用：`ModelOrigin` 与 `TaintSource` 是 claims 字段类型，其余是通用原语，倒置方式见「跨边界引用 · 反向引用」 |
| `contexts/bot/src/domain/value-objects/desktop/desktopApproval.ts` | 149 | `bot` | 审批手机与桌面审批请求（`desktop_action`），不是 venue 审批 |
| `contexts/bot/src/domain/value-objects/desktop/desktopApprovalRequest.test.ts` | 70 | `bot` | 审批手机与桌面审批请求（`desktop_action`），不是 venue 审批 |
| `contexts/bot/src/domain/value-objects/desktop/desktopApprovalRequest.ts` | 144 | `bot` | 审批手机与桌面审批请求（`desktop_action`），不是 venue 审批 |
| `contexts/bot/src/domain/value-objects/enums.ts` | 80 | `bot` | bot 域的通用 VO / 原语（十进制串 / 输出落精度 / 线上守卫 / Run 枚举含 `ModelOrigin` / 污染来源 / 会话能力），被 trade 侧大量引用：`ModelOrigin` 与 `TaintSource` 是 claims 字段类型，其余是通用原语，倒置方式见「跨边界引用 · 反向引用」 |
| `contexts/bot/src/domain/value-objects/proposalProtocol.ts` | 218 | `bot` | propose 类 tool 线上契约（`persistent_change`），只因引用 `approvalProtocol` 命中 |
| `contexts/bot/src/domain/value-objects/routine/webhookDelivery.ts` | 248 | `bot` | webhook 来件与信号解码（Routine webhook 域）；信号经 claims 传给 execution 的 webhook 闸，见「跨边界引用」 |
| `contexts/bot/src/domain/value-objects/routine/webhookSignal.ts` | 257 | `bot` | webhook 来件与信号解码（Routine webhook 域）；信号经 claims 传给 execution 的 webhook 闸，见「跨边界引用」 |
| `contexts/bot/src/domain/value-objects/sessionCapabilities.ts` | 28 | `bot` | bot 域的通用 VO / 原语（十进制串 / 输出落精度 / 线上守卫 / Run 枚举含 `ModelOrigin` / 污染来源 / 会话能力），被 trade 侧大量引用：`ModelOrigin` 与 `TaintSource` 是 claims 字段类型，其余是通用原语，倒置方式见「跨边界引用 · 反向引用」 |
| `contexts/bot/src/domain/value-objects/taintSource.ts` | 135 | `bot` | bot 域的通用 VO / 原语（十进制串 / 输出落精度 / 线上守卫 / Run 枚举含 `ModelOrigin` / 污染来源 / 会话能力），被 trade 侧大量引用：`ModelOrigin` 与 `TaintSource` 是 claims 字段类型，其余是通用原语，倒置方式见「跨边界引用 · 反向引用」 |
| `contexts/bot/src/domain/value-objects/toolNumbers.ts` | 37 | `bot` | bot 域的通用 VO / 原语（十进制串 / 输出落精度 / 线上守卫 / Run 枚举含 `ModelOrigin` / 污染来源 / 会话能力），被 trade 侧大量引用：`ModelOrigin` 与 `TaintSource` 是 claims 字段类型，其余是通用原语，倒置方式见「跨边界引用 · 反向引用」 |
| `contexts/bot/src/domain/value-objects/venue.ts` | 7 | `trade-execution/domain` | venue 封闭集合（委托授权与执行账本按它记归属；`toolPacks` 测试守清单 id 在其中），bot 的 tool 注册表引用，见「跨边界引用」 |
| `contexts/bot/src/domain/value-objects/wireGuards.ts` | 14 | `bot` | bot 域的通用 VO / 原语（十进制串 / 输出落精度 / 线上守卫 / Run 枚举含 `ModelOrigin` / 污染来源 / 会话能力），被 trade 侧大量引用：`ModelOrigin` 与 `TaintSource` 是 claims 字段类型，其余是通用原语，倒置方式见「跨边界引用 · 反向引用」 |
| `contexts/bot/src/domain/value-objects/write/executionTargets.test.ts` | 24 | `trade-execution/domain` | 写意图来源标注类型（本 Run 用过哪些执行端包，不进 `intentHash`）；值由 bot 从 `run_tool_calls` 算出，作为 claim 传入 |
| `contexts/bot/src/domain/value-objects/write/executionTargets.ts` | 21 | `trade-execution/domain` | 写意图来源标注类型（本 Run 用过哪些执行端包，不进 `intentHash`）；值由 bot 从 `run_tool_calls` 算出，作为 claim 传入 |
| `contexts/bot/src/domain/value-objects/write/hlCancelProtocol.ts` | 124 | `trade-execution/venues/hl` | HL 写 tool 的线上契约（意图 + 预览 + tool 名常量，`.` 门，两壳确认卡按它渲染） |
| `contexts/bot/src/domain/value-objects/write/hlModifyProtocol.ts` | 143 | `trade-execution/venues/hl` | HL 写 tool 的线上契约（意图 + 预览 + tool 名常量，`.` 门，两壳确认卡按它渲染） |
| `contexts/bot/src/domain/value-objects/write/hlOrderProtocol.ts` | 157 | `trade-execution/venues/hl` | HL 写 tool 的线上契约（意图 + 预览 + tool 名常量，`.` 门，两壳确认卡按它渲染） |
| `contexts/bot/src/domain/value-objects/write/hlOrdersProtocol.ts` | 94 | `trade-execution/venues/hl` | HL 写 tool 的线上契约（意图 + 预览 + tool 名常量，`.` 门，两壳确认卡按它渲染） |
| `contexts/bot/src/domain/value-objects/write/hlPositionSettingsProtocol.ts` | 116 | `trade-execution/venues/hl` | HL 写 tool 的线上契约（意图 + 预览 + tool 名常量，`.` 门，两壳确认卡按它渲染） |
| `contexts/bot/src/domain/value-objects/write/hlPositionTpslProtocol.ts` | 114 | `trade-execution/venues/hl` | HL 写 tool 的线上契约（意图 + 预览 + tool 名常量，`.` 门，两壳确认卡按它渲染） |
| `contexts/bot/src/domain/value-objects/write/hlTwapProtocol.ts` | 76 | `trade-execution/venues/hl` | HL 写 tool 的线上契约（意图 + 预览 + tool 名常量，`.` 门，两壳确认卡按它渲染） |
| `contexts/bot/src/domain/value-objects/write/tradingPolicyProtocol.ts` | 39 | `trade-execution/domain` | 交易策略 / kill switch 的线上契约（`.` 门） |
| `contexts/bot/src/domain/value-objects/write/webhookSignalReasons.ts` | 17 | `trade-execution/domain` | webhook 交易闸理由码（闸与卡头共用） |
| `contexts/bot/src/headless/hooks/connections/useConnectConnector.ts` | 625 | `bot` | 连接 hook / bot runtime 注入槽（headless），被委托授权与交易策略 hook 引用；trade-execution 需要自己的 runtime 槽，见「跨边界引用 · 反向引用」 |
| `contexts/bot/src/headless/hooks/connections/useConnectionGrantApproval.ts` | 51 | `bot` | 「Allow writing」确认卡批准 hook，connection grant 与交易无关 |
| `contexts/bot/src/headless/hooks/connections/useConnections.ts` | 183 | `bot` | 连接 hook / bot runtime 注入槽（headless），被委托授权与交易策略 hook 引用；trade-execution 需要自己的 runtime 槽，见「跨边界引用 · 反向引用」 |
| `contexts/bot/src/headless/hooks/useBotDelegations.ts` | 200 | `trade-execution/application` | 委托授权 / 交易策略 hook（`.` 门 headless），改调 execution 基址；取值表无 headless 桶，按应用层归，搬迁时落 `headless/` |
| `contexts/bot/src/headless/hooks/useBotTradingPolicy.ts` | 87 | `trade-execution/application` | 委托授权 / 交易策略 hook（`.` 门 headless），改调 execution 基址；取值表无 headless 桶，按应用层归，搬迁时落 `headless/` |
| `contexts/bot/src/headless/providers/botRuntimeSlot.ts` | 12 | `bot` | 连接 hook / bot runtime 注入槽（headless），被委托授权与交易策略 hook 引用；trade-execution 需要自己的 runtime 槽，见「跨边界引用 · 反向引用」 |
| `contexts/bot/src/index.ts` | 1552 | `split` | 拆出的导出名全文见本表后「附：三个 split 行拆出的导出」；判定规则 = 按再导出源路径（命令：`rg -n 'from "\./(application/(write\|delegation\|approval\|hl\|client/(activateDelegation\|delegationOnPhone))\|domain/(calculators/write\|connectors/hl\|entities/(approval\|delegation\|tradingPolicy\|venueExecution)\|value-objects/(write\|approvalProtocol))\|infrastructure/client/(botDelegation\|botTrading)\|headless/hooks/(useBotDelegations\|useBotTradingPolicy))' contexts/bot/src/index.ts`）：命中的导出块随各源文件进 `trade-execution` 的 `.` 门；其余留 `bot` 的 `.` 门 |
| `contexts/bot/src/infrastructure/client/botApi.ts` | 558 | `split` | → `trade-execution/infrastructure`：确认卡答复端点 `/bots/:botId/approvals/:approvalId` 中 `venue_write` / `live_deployment` 的客户端（按 `ref.authority` 选 execution 基址，ADR-0320 §5）；留 `bot`：`/bots` CRUD、`/runs`、`/ws-ticket`、其余种类的答复 |
| `contexts/bot/src/infrastructure/client/botDelegationApi.test.ts` | 170 | `trade-execution/infrastructure` | 委托授权 / 交易策略端点客户端，基址换 execution |
| `contexts/bot/src/infrastructure/client/botDelegationApi.ts` | 318 | `trade-execution/infrastructure` | 委托授权 / 交易策略端点客户端，基址换 execution |
| `contexts/bot/src/infrastructure/client/botDesktopNodesApi.ts` | 374 | `bot` | 桌面节点设置端点客户端，只因引用 `desktopApprovalRequest` 命中 |
| `contexts/bot/src/infrastructure/client/botRuntime.ts` | 69 | `bot` | bot 客户端 runtime / 所有者会话存储，被委托授权与交易策略客户端引用，同上 |
| `contexts/bot/src/infrastructure/client/botTradingPolicyApi.test.ts` | 30 | `trade-execution/infrastructure` | 委托授权 / 交易策略端点客户端，基址换 execution |
| `contexts/bot/src/infrastructure/client/botTradingPolicyApi.ts` | 195 | `trade-execution/infrastructure` | 委托授权 / 交易策略端点客户端，基址换 execution |
| `contexts/bot/src/infrastructure/client/ownerSession.ts` | 45 | `bot` | bot 客户端 runtime / 所有者会话存储，被委托授权与交易策略客户端引用，同上 |
| `contexts/bot/src/infrastructure/crypto/agentAuthorizationAttestation.ts` | 75 | `trade-execution/infrastructure` | 委托 key 信封加密 / 签发 attestation key，只绑 execution（`DELEGATION_KEK`，ADR-0320 §9）；`delegationKeyCustody` 依赖 `credentialEnvelope` 的信封原语，见该行 |
| `contexts/bot/src/infrastructure/crypto/agentAuthorizationVectors.test.ts` | 60 | `trade-execution/infrastructure` | attestation 契约对拍（手机金库 Rust 验签同向量） |
| `contexts/bot/src/infrastructure/crypto/base64url.test.ts` | 32 | `bot` | 各 seal 共用的 base64url；`TOKEN_MAC_ROOT` 侧（desktopNodeSeal / wsTicketSeal / routineWebhookSeal / connectOAuthState）与 bot 同住。execution 侧目前不引用，不构成跨边界 |
| `contexts/bot/src/infrastructure/crypto/base64url.ts` | 27 | `bot` | 各 seal 共用的 base64url；`TOKEN_MAC_ROOT` 侧（desktopNodeSeal / wsTicketSeal / routineWebhookSeal / connectOAuthState）与 bot 同住。execution 侧目前不引用，不构成跨边界 |
| `contexts/bot/src/infrastructure/crypto/connectOAuthState.test.ts` | 96 | `bot` | OAuth state / 桌面节点 MAC / webhook 令牌 / WS ticket / 桌面审批密码学，归 `TOKEN_MAC_ROOT` 或桌面域（ADR-0320 §9） |
| `contexts/bot/src/infrastructure/crypto/connectOAuthState.ts` | 177 | `bot` | OAuth state / 桌面节点 MAC / webhook 令牌 / WS ticket / 桌面审批密码学，归 `TOKEN_MAC_ROOT` 或桌面域（ADR-0320 §9） |
| `contexts/bot/src/infrastructure/crypto/credentialEnvelope.test.ts` | 132 | `split` | 随 `credentialEnvelope.ts` 拆：通用信封用例随共享原语，模型凭证用例留 `bot` |
| `contexts/bot/src/infrastructure/crypto/credentialEnvelope.ts` | 209 | `split` | → 待定的共享原语（两边都用，`delegationKeyCustody` 依赖它）：`Kek` / `KekRing` / `CredentialKekError` / `parseKek` / `kekMaterial` / `EnvelopePurpose` / `sealEnvelope` / `openEnvelope` / `rewrapEnvelope`（建议下沉 `packages/shared-kernel` 的 server 门，见「未决」）；留 `bot`：`sealApiKey` / `openSealedKey` / `rewrapSealedKey`（模型凭证与连接密钥，`CREDENTIAL_KEK`） |
| `contexts/bot/src/infrastructure/crypto/delegationKeyCustody.ts` | 221 | `trade-execution/infrastructure` | 委托 key 信封加密 / 签发 attestation key，只绑 execution（`DELEGATION_KEK`，ADR-0320 §9）；`delegationKeyCustody` 依赖 `credentialEnvelope` 的信封原语，见该行 |
| `contexts/bot/src/infrastructure/crypto/desktopApprovalCrypto.test.ts` | 130 | `bot` | OAuth state / 桌面节点 MAC / webhook 令牌 / WS ticket / 桌面审批密码学，归 `TOKEN_MAC_ROOT` 或桌面域（ADR-0320 §9） |
| `contexts/bot/src/infrastructure/crypto/desktopApprovalCrypto.ts` | 108 | `bot` | OAuth state / 桌面节点 MAC / webhook 令牌 / WS ticket / 桌面审批密码学，归 `TOKEN_MAC_ROOT` 或桌面域（ADR-0320 §9） |
| `contexts/bot/src/infrastructure/crypto/desktopNodeSeal.test.ts` | 80 | `bot` | OAuth state / 桌面节点 MAC / webhook 令牌 / WS ticket / 桌面审批密码学，归 `TOKEN_MAC_ROOT` 或桌面域（ADR-0320 §9） |
| `contexts/bot/src/infrastructure/crypto/desktopNodeSeal.ts` | 95 | `bot` | OAuth state / 桌面节点 MAC / webhook 令牌 / WS ticket / 桌面审批密码学，归 `TOKEN_MAC_ROOT` 或桌面域（ADR-0320 §9） |
| `contexts/bot/src/infrastructure/crypto/routineWebhookSeal.test.ts` | 98 | `bot` | OAuth state / 桌面节点 MAC / webhook 令牌 / WS ticket / 桌面审批密码学，归 `TOKEN_MAC_ROOT` 或桌面域（ADR-0320 §9） |
| `contexts/bot/src/infrastructure/crypto/routineWebhookSeal.ts` | 104 | `bot` | OAuth state / 桌面节点 MAC / webhook 令牌 / WS ticket / 桌面审批密码学，归 `TOKEN_MAC_ROOT` 或桌面域（ADR-0320 §9） |
| `contexts/bot/src/infrastructure/crypto/wsTicketSeal.test.ts` | 55 | `bot` | OAuth state / 桌面节点 MAC / webhook 令牌 / WS ticket / 桌面审批密码学，归 `TOKEN_MAC_ROOT` 或桌面域（ADR-0320 §9） |
| `contexts/bot/src/infrastructure/crypto/wsTicketSeal.ts` | 50 | `bot` | OAuth state / 桌面节点 MAC / webhook 令牌 / WS ticket / 桌面审批密码学，归 `TOKEN_MAC_ROOT` 或桌面域（ADR-0320 §9） |
| `contexts/bot/src/infrastructure/hyperliquid/hlAgentApproval.test.ts` | 24 | `trade-execution/venues/hl` | HL 防腐层：`approveAgent` 提交与核验 / `order` `cancel` `twapCancel` 执行适配 / HL 读口实现 |
| `contexts/bot/src/infrastructure/hyperliquid/hlAgentApproval.ts` | 213 | `trade-execution/venues/hl` | HL 防腐层：`approveAgent` 提交与核验 / `order` `cancel` `twapCancel` 执行适配 / HL 读口实现 |
| `contexts/bot/src/infrastructure/hyperliquid/hlOrderExecution.ts` | 372 | `trade-execution/venues/hl` | HL 防腐层：`approveAgent` 提交与核验 / `order` `cancel` `twapCancel` 执行适配 / HL 读口实现 |
| `contexts/bot/src/infrastructure/hyperliquid/hlReaders.ts` | 74 | `trade-execution/venues/hl` | HL 防腐层：`approveAgent` 提交与核验 / `order` `cancel` `twapCancel` 执行适配 / HL 读口实现 |
| `contexts/bot/src/infrastructure/sqlite/__fixtures__/ownerDbHarness.ts` | 46 | `bot` | owner DB 测试夹具（node:sqlite 替身），被委托授权与写管线夹具引用；execution DO 另建同构夹具 |
| `contexts/bot/src/infrastructure/sqlite/ownerDatabase.ts` | 192 | `split` | → `trade-execution/infrastructure`：`approvals`（venue 部分）/ `delegations` / `tradingPolicy` / `executions` 四个仓储工厂，进 execution DO 自己的 `createExecutionRepositories`；留 `bot`：其余全部仓储工厂与 `openOwnerDatabase` |
| `contexts/bot/src/infrastructure/sqlite/repositories/ApprovalRepository.ts` | 340 | `split` | → `approval-protocol`：`ApprovalRepositoryPort`（行读写 / 乐观并发迁移 / 待办列表）；→ `trade-execution/infrastructure`：execution DO 的 SQLite 实现（`venue_write` / `live_deployment`）与 `source_deployment_id` 幂等查询；留 `bot`：bot DO 的实现（投影 + `persistent_change` / `external_write` / `computer_effect`）。同一份端口、两份存储 |
| `contexts/bot/src/infrastructure/sqlite/repositories/AuditEventRepository.ts` | 111 | `split` | 同一份只追加实现两边各持一份：`trade-execution/infrastructure` 的写 audit（venue 写 stage）与 `bot` 的 audit（其余 stage），随 `auditEvent.ts` 的 stage 拆分 |
| `contexts/bot/src/infrastructure/sqlite/repositories/DelegationRepository.ts` | 375 | `trade-execution/infrastructure` | `delegations`（+ `delegation_dek` / `delegation_removal_watch`）/ `trading_policy` / `venue_executions` 仓储 |
| `contexts/bot/src/infrastructure/sqlite/repositories/OwnerRepository.ts` | 99 | `split` | → `trade-execution/infrastructure`：`recordLiveDeployments` / `liveDeploymentReport`（`owner.live_deployments*` 两列，v47）；留 `bot`：`owner` 行其余读写 |
| `contexts/bot/src/infrastructure/sqlite/repositories/RunRepository.ts` | 742 | `bot` | 仓储公共 context / Run 仓储，被 trade 侧仓储与写管线引用（RunRepository 读 Run 模型来源与 taint，改由 claims 取代） |
| `contexts/bot/src/infrastructure/sqlite/repositories/TradingPolicyRepository.ts` | 76 | `trade-execution/infrastructure` | `delegations`（+ `delegation_dek` / `delegation_removal_watch`）/ `trading_policy` / `venue_executions` 仓储 |
| `contexts/bot/src/infrastructure/sqlite/repositories/VenueExecutionRepository.ts` | 178 | `trade-execution/infrastructure` | `delegations`（+ `delegation_dek` / `delegation_removal_watch`）/ `trading_policy` / `venue_executions` 仓储 |
| `contexts/bot/src/infrastructure/sqlite/repositories/connections/ExternalWriteExecutionRepository.ts` | 133 | `bot` | `external_write_executions` 仓储，只因引用 `venueExecution` 的迁移判定命中 |
| `contexts/bot/src/infrastructure/sqlite/repositories/context.ts` | 8 | `bot` | 仓储公共 context / Run 仓储，被 trade 侧仓储与写管线引用（RunRepository 读 Run 模型来源与 taint，改由 claims 取代） |
| `contexts/bot/src/infrastructure/sqlite/repositories/long-thread/CompactionRepository.test.ts` | 196 | `bot` | 压缩记录仓储（含审批台账快照列），只因引用 `approvalLedger` 命中 |
| `contexts/bot/src/infrastructure/sqlite/repositories/long-thread/CompactionRepository.ts` | 239 | `bot` | 压缩记录仓储（含审批台账快照列），只因引用 `approvalLedger` 命中 |
| `contexts/bot/src/infrastructure/sqlite/repositories/routine/RoutineRepository.ts` | 357 | `split` | → `trade-execution/infrastructure`：`setAutoTrade` 与 `auto_trade_budget_usd` / `auto_trade_since` 两列（v15）读写，改存 execution 的 `routine_trade_grants`；留 `bot`：`routines` 其余全部 |
| `contexts/bot/src/infrastructure/sqlite/rowCodec.ts` | 33 | `bot` | SQLite 行编解码原语，被 trade 侧仓储引用（下沉候选，见「未决」） |
| `contexts/bot/src/server.ts` | 2219 | `split` | 拆出的导出名全文见本表后「附：三个 split 行拆出的导出」；判定规则 = 按再导出源路径（命令：`rg -n 'from "\./(application/(write\|delegation\|approval\|hl)\|domain/(calculators/write\|connectors/hl\|entities/(approval\|delegation\|tradingPolicy\|venueExecution)\|value-objects/(write\|approvalProtocol))\|infrastructure/(hyperliquid\|crypto/(delegation\|agent)\|sqlite/repositories/(Approval\|Delegation\|TradingPolicy\|VenueExecution))\|testing/)' contexts/bot/src/server.ts`）：命中块进 `trade-execution` 的 `/server` 门（`approval.ts` 等 split 源按各自行拆）；`OWNER_SCHEMA_MIGRATIONS` 的 trade 相关迁移见「SQLite 表归属」；其余留 `bot` 的 `/server` 门 |
| `contexts/bot/src/testing.ts` | 151 | `split` | → `trade-execution/venues/hl` 的 `/testing`：`fakeHyperliquid` 相关再导出；→ `trade-execution` 的 `/testing`：`agentApprovalSigner`；留 `bot`：各 provider 的 HTTP 替身 |
| `contexts/bot/src/testing/agentApprovalSigner.ts` | 58 | `trade-execution/infrastructure` | 手机 `signAgentApproval` 测试替身，委托授权测试摆设，随 trade-execution 的 `/testing` 门 |
| `contexts/bot/src/testing/desktopApprovalVectors.ts` | 48 | `bot` | 审批手机跨端签名测试向量（桌面域） |
| `contexts/bot/src/testing/fakeHyperliquid.ts` | 708 | `trade-execution/venues/hl` | HL `/info` 预录替身，bot 读 tool 测试与 execution 写测试共用，随 venues/hl 的 `/testing` 门 |

## 二、`apps/bot/src`

| 路径 | 行数 | 归属 | 依据 / 拆法 |
|---|---:|---|---|
| `apps/bot/src/app.ts` | 75 | `split` | → `execution-shell`：`/delegations` / `/trading-policy` 路由挂载与 `StrategyWriteRpc` 相关装配；留 `bot`：其余路由、sessionGate、CORS |
| `apps/bot/src/approvalLedger.integration.test.ts` | 250 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/channel.integration.test.ts` | 1650 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/channelApproval.integration.test.ts` | 708 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/chat.integration.test.ts` | 2862 | `split` | → `execution-shell`：写管线与委托用例（约 20 处 `hl__place_order` 等写 tool 引用、11 处委托引用）；留 `bot`：bot CRUD、ThinkChat 分发、Run 落盘、取消、会话复验、驱逐恢复、删 bot 级联 |
| `apps/bot/src/coldArchive.integration.test.ts` | 539 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/compactionAccounting.integration.test.ts` | 383 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/computer/computerStartEnv.test.ts` | 94 | `bot` | 云电脑启动参数无密钥不变量，断言键集合里列了 `DELEGATION_ATTESTATION_KEY`，该 secret 迁 execution 后这行断言要改 |
| `apps/bot/src/computerEgress.integration.test.ts` | 254 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/connectionGrantProposal.integration.test.ts` | 461 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/connectorRetention.integration.test.ts` | 442 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/cors.integration.test.ts` | 144 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/customEndpointLongThread.integration.test.ts` | 276 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/customMcp.integration.test.ts` | 955 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/delegation.integration.test.ts` | 454 | `execution-shell` | 委托授权端到端（真路由 + 真 DO + Secrets Store + HL `/exchange` / `extraAgents` 替身），随 `ExecutionOwner` |
| `apps/bot/src/desktopApprover.integration.test.ts` | 421 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/desktopAudit.integration.test.ts` | 322 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/desktopBrowserRead.integration.test.ts` | 808 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/desktopPhoneApproval.integration.test.ts` | 401 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/desktopRoutine.integration.test.ts` | 739 | `bot` | Routine 绑定电脑的用例，其中约 4 处用到 HL 写、3 处委托引用为场景样本；写段改用 execution 的 binding 夹具，见「跨边界引用」 |
| `apps/bot/src/doMigrations.snapshot.json` | 806 | `split` | 只增不改闸：bot 的快照保留全部既有版本；execution 另起一份快照与测试（新 schema 无存量，不迁移）；bot 追加一个删旧表迁移的版本见「SQLite 表归属」 |
| `apps/bot/src/doMigrations.snapshot.test.ts` | 89 | `split` | 只增不改闸：bot 的快照保留全部既有版本；execution 另起一份快照与测试（新 schema 无存量，不迁移）；bot 追加一个删旧表迁移的版本见「SQLite 表归属」 |
| `apps/bot/src/drive.integration.test.ts` | 602 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/emailCondition.integration.test.ts` | 621 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/eval/NightlyEvalWorkflow.ts` | 177 | `bot` | 行为 eval 驱动 / 打分 / 摘要链，只因词面命中 approval / delegation / hyperliquid |
| `apps/bot/src/eval/runCase.ts` | 829 | `bot` | 行为 eval 驱动 / 打分 / 摘要链，只因词面命中 approval / delegation / hyperliquid |
| `apps/bot/src/eval/scoring.test.ts` | 174 | `bot` | 行为 eval 驱动 / 打分 / 摘要链，只因词面命中 approval / delegation / hyperliquid |
| `apps/bot/src/eval/scoring.ts` | 240 | `bot` | 行为 eval 驱动 / 打分 / 摘要链，只因词面命中 approval / delegation / hyperliquid |
| `apps/bot/src/eval/summaryChain.ts` | 227 | `bot` | 行为 eval 驱动 / 打分 / 摘要链，只因词面命中 approval / delegation / hyperliquid |
| `apps/bot/src/eval/syntheticCatalog.ts` | 493 | `bot` | 行为 eval 驱动 / 打分 / 摘要链，只因词面命中 approval / delegation / hyperliquid |
| `apps/bot/src/externalWrite.integration.test.ts` | 1107 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/gmail.integration.test.ts` | 506 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/index.ts` | 216 | `split` | → `execution-shell`：`export { StrategyWriteRpc }`（ADR-0320 §6 删除，由 execution 的 `request` 入口取代）、委托相关 binding 说明；留 `bot`：Worker 入口、DO / Queue / WS 装配 |
| `apps/bot/src/longThread.integration.test.ts` | 542 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/notion.integration.test.ts` | 359 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/owner.integration.test.ts` | 358 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/owner/BotOwner.ts` | 4205 | `split` | → `execution-shell`（`ExecutionOwner` DO）：字段与装配 `delegations` / `orders` / `cancels` / `modifies` / `positionTpsl` / `twaps` / `batchOrders` / `margins` / `leverages` / `strategyWrites` / `tradingPolicy`（L460-473、L1029-1050、L1098-1160）、venue 写的 execute / recover 表项 9+9（L1226-1234、L1265-1273）、对外方法 `tradingPolicyView` / `updateTradingPolicy` / `setKillSwitch` / `notifyKillSwitch` / strategy readiness 与 submit / `delegationsView` / `issueDelegation` / `submitDelegation` / `revokeDelegation` / `abandonDelegation`（L3225-3350）、`logDelegationEvent`；留 `bot`：线程 / Run / Routine / 模型 / connector / 桌面 / 通道 / 压缩 / 推送，`answerApproval` 对非 venue 种类的分支，`ApprovalService`（bot 侧）装配。行号取自基线 7be8638b4c |
| `apps/bot/src/owner/channelApprovals.ts` | 213 | `bot` | Channel 审批卡投影 / Telegram 入口 / 出站 / chat 协议 / connector / 推送 / system prompt，bot 侧投影与展示；venue 写审批改读 `ApprovalProjection`，见「跨边界引用」 |
| `apps/bot/src/owner/channelOutbox.ts` | 251 | `bot` | Channel 审批卡投影 / Telegram 入口 / 出站 / chat 协议 / connector / 推送 / system prompt，bot 侧投影与展示；venue 写审批改读 `ApprovalProjection`，见「跨边界引用」 |
| `apps/bot/src/owner/chatGate.ts` | 345 | `bot` | Channel 审批卡投影 / Telegram 入口 / 出站 / chat 协议 / connector / 推送 / system prompt，bot 侧投影与展示；venue 写审批改读 `ApprovalProjection`，见「跨边界引用」 |
| `apps/bot/src/owner/connectorRetention.ts` | 137 | `bot` | Channel 审批卡投影 / Telegram 入口 / 出站 / chat 协议 / connector / 推送 / system prompt，bot 侧投影与展示；venue 写审批改读 `ApprovalProjection`，见「跨边界引用」 |
| `apps/bot/src/owner/ownerChannel.ts` | 421 | `bot` | Channel 审批卡投影 / Telegram 入口 / 出站 / chat 协议 / connector / 推送 / system prompt，bot 侧投影与展示；venue 写审批改读 `ApprovalProjection`，见「跨边界引用」 |
| `apps/bot/src/owner/ownerConnectors.ts` | 1207 | `bot` | Channel 审批卡投影 / Telegram 入口 / 出站 / chat 协议 / connector / 推送 / system prompt，bot 侧投影与展示；venue 写审批改读 `ApprovalProjection`，见「跨边界引用」 |
| `apps/bot/src/owner/pushes.ts` | 60 | `bot` | Channel 审批卡投影 / Telegram 入口 / 出站 / chat 协议 / connector / 推送 / system prompt，bot 侧投影与展示；venue 写审批改读 `ApprovalProjection`，见「跨边界引用」 |
| `apps/bot/src/owner/routineAlarms.ts` | 258 | `split` | → `execution-shell`：`DELEGATION_SWEEP_CALLBACK` / `DelegationSweeps` / `onDelegationSweep`（委托巡检 schedule）与 venue_write 的 deadline 回调；留 `bot`：Routine 定时 / 条件检查 / Telegram 卡过期 / 其余种类审批 deadline |
| `apps/bot/src/owner/systemPrompt.ts` | 163 | `bot` | Channel 审批卡投影 / Telegram 入口 / 出站 / chat 协议 / connector / 推送 / system prompt，bot 侧投影与展示；venue 写审批改读 `ApprovalProjection`，见「跨边界引用」 |
| `apps/bot/src/owner/thinkRuntime.ts` | 4365 | `split` | → `trade-execution/venues/hl` 经 `/server` 门：`HlOrderPipeline` 等 8 个管线类型依赖（L255-264）与 `executeHlWrite` 内对管线 `request` 的调用（L3500 起）、deps 里 8 个管线端口（L458-469），改为一次 `TradeExecutionPort.request`；留 `bot`：tool 分派表（L1969-1986 的分派保留，函数体换成端口调用）、`executeHlReadTool`、Run / 线程 / 污染 / 工具结果记录 |
| `apps/bot/src/ownerSchemaUpgrade.integration.test.ts` | 223 | `bot` | bot DO 的 v78 重建 `approvals` / v79 重建 `connection_drafts` 在真 DO SQLite 上的升级测试；bot 侧 `approvals` 保留为投影表，测试继续有效 |
| `apps/bot/src/platform/delegation.test.ts` | 40 | `execution-shell` | 委托授权的 CF 平台适配（Secrets Store 现读 `DELEGATION_KEK` ring + HL approveAgent 网关出站装配） |
| `apps/bot/src/platform/delegation.ts` | 61 | `execution-shell` | 委托授权的 CF 平台适配（Secrets Store 现读 `DELEGATION_KEK` ring + HL approveAgent 网关出站装配） |
| `apps/bot/src/platform/desktopIncidents.test.ts` | 147 | `bot` | 桌面节点事故告警测试，只因词面命中 approval |
| `apps/bot/src/platform/hlInfo.integration.test.ts` | 245 | `bot` | bot 的 HL `/info` 读层（colo Cache API 装饰器 + 权重计量），部署相关；execution 写路径要读行情，需自装一份，见「未决」 |
| `apps/bot/src/platform/hlInfo.ts` | 247 | `bot` | bot 的 HL `/info` 读层（colo Cache API 装饰器 + 权重计量），部署相关；execution 写路径要读行情，需自装一份，见「未决」 |
| `apps/bot/src/platform/webSearch.test.ts` | 44 | `bot` | 网页检索测试，词面命中 approval 的断言 |
| `apps/bot/src/profileMemory.integration.test.ts` | 520 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/pushOutbox.integration.test.ts` | 92 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/routes/bots.ts` | 340 | `split` | → `execution-shell`：`POST /bots/:botId/approvals/:approvalId` 里 `venue_write` / `live_deployment` 的答复（客户端改直连 execution 结算）；留 `bot`：bot / thread / run / routine 路由与其余种类的答复 |
| `apps/bot/src/routes/delegation.ts` | 117 | `execution-shell` | 委托授权路由（签发 / 提交 / 撤销 / 放弃），随 `ExecutionOwner` 进 `apps/execution` |
| `apps/bot/src/routes/desktopNodes.ts` | 322 | `bot` | 桌面节点 / 画像 / skill / Telegram webhook 路由，只因词面命中 approval（桌面审批手机 / persistent_change / 账号绑定） |
| `apps/bot/src/routes/profile.ts` | 101 | `bot` | 桌面节点 / 画像 / skill / Telegram webhook 路由，只因词面命中 approval（桌面审批手机 / persistent_change / 账号绑定） |
| `apps/bot/src/routes/skills.ts` | 391 | `bot` | 桌面节点 / 画像 / skill / Telegram webhook 路由，只因词面命中 approval（桌面审批手机 / persistent_change / 账号绑定） |
| `apps/bot/src/routes/strategyWriteRpc.integration.test.ts` | 187 | `execution-shell` | `StrategyWriteRpc` 命名 RPC 入口（ADR-0320 §6 删除）；入口及其集成测由 execution 的 `request` 入口与用例取代 |
| `apps/bot/src/routes/strategyWriteRpc.ts` | 42 | `execution-shell` | `StrategyWriteRpc` 命名 RPC 入口（ADR-0320 §6 删除）；入口及其集成测由 execution 的 `request` 入口与用例取代 |
| `apps/bot/src/routes/telegram.ts` | 334 | `bot` | 桌面节点 / 画像 / skill / Telegram webhook 路由，只因词面命中 approval（桌面审批手机 / persistent_change / 账号绑定） |
| `apps/bot/src/routes/tradingPolicy.ts` | 57 | `execution-shell` | 交易策略与 kill switch 路由，随 `ExecutionOwner` 进 `apps/execution` |
| `apps/bot/src/routine.integration.test.ts` | 659 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/routineAutoTrade.integration.test.ts` | 405 | `split` | → `execution-shell`：闸 / 账本 / 委托签名断言（真委托授权 + 写管线 + fakeHyperliquid）；留 `bot`：Routine 触发、模型脚本、线程与视图断言；跨 Worker 的一条端到端用例留 bot，用 execution 的 service binding 夹具 |
| `apps/bot/src/routineView.integration.test.ts` | 629 | `split` | → `execution-shell`：闸 / 账本 / 委托签名断言（真委托授权 + 写管线 + fakeHyperliquid）；留 `bot`：Routine 触发、模型脚本、线程与视图断言；跨 Worker 的一条端到端用例留 bot，用 execution 的 service binding 夹具 |
| `apps/bot/src/routineWebhook.integration.test.ts` | 929 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/routineWebhookLimits.integration.test.ts` | 482 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/routineWebhookTradeGate.integration.test.ts` | 336 | `split` | → `execution-shell`：闸 / 账本 / 委托签名断言（真委托授权 + 写管线 + fakeHyperliquid）；留 `bot`：Routine 触发、模型脚本、线程与视图断言；跨 Worker 的一条端到端用例留 bot，用 execution 的 service binding 夹具 |
| `apps/bot/src/skillGating.integration.test.ts` | 391 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/skillSelfWrite.integration.test.ts` | 378 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/skillWriteCard.integration.test.ts` | 313 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/skillsInContext.integration.test.ts` | 230 | `split` | → `execution-shell`：闸 / 账本 / 委托签名断言（真委托授权 + 写管线 + fakeHyperliquid）；留 `bot`：Routine 触发、模型脚本、线程与视图断言；跨 Worker 的一条端到端用例留 bot，用 execution 的 service binding 夹具 |
| `apps/bot/src/strategyTools.integration.test.ts` | 655 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/telegram.integration.test.ts` | 608 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/threadIndex.integration.test.ts` | 262 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/threadSearch.integration.test.ts` | 250 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/threadSync.integration.test.ts` | 592 | `bot` | bot 侧集成测试，只因词面命中 approval / delegation / hyperliquid 等（场景样本或 `fakeHyperliquid` 读替身），不测写管线本身 |
| `apps/bot/src/tradingPolicy.integration.test.ts` | 167 | `execution-shell` | 交易策略与 kill switch 端到端（配对电脑与手机会话），随 `ExecutionOwner` |
| `apps/bot/src/worker-configuration.d.ts` | 16276 | `split` | wrangler 生成物：`DELEGATION_*` 与 `STRATEGY` 里 `StrategyWriteRpc` 相关 binding 随 execution 的 wrangler 配置另生成；bot 的在 `pnpm wrangler types` 后自然变小。不手改 |
| `apps/bot/src/wranglerConfig.test.ts` | 277 | `split` | → `execution-shell`：`DELEGATION_ATTESTATION_KEY` binding 的两 env 镜像断言（L143-145）与委托 secret 命名；留 `bot`：其余部署配置不变量 |

### 附：`index.ts` / `server.ts` / `testing.ts` 三个 split 行拆出的导出

三个门文件只做再导出，拆法 = 「每个 `export … from` 随它的源文件走」。下面按源文件归属列出名字（`rg` 解析 `export { … } from "./…"` 得到，源文件归属取上表）。

#### `contexts/bot/src/index.ts`（再导出名共 1166 个）

- → `trade-execution/domain`（29）：`AttestedAgentAuthorization` `AutoTradeBudgetError` `AutoTradeDraft` `BotAgentAuthorization` `CONNECTION_DEEP_LINK_TARGET` `CurrentDelegation` `DEFAULT_TRADING_POLICY` `DELEGATION_DEEP_LINK_TARGET` `Delegation` `DelegationPhase` `DelegationStatus` `DelegationSubmitFailure` `EXECUTION_TARGETS` `ExecutionTargetKind` `KillSwitch` `TRADING_MODES` `TRADING_POLICY_BOUNDS` `TradingMode` `TradingPolicy` `TradingPolicyDimension` `TradingPolicyView` `TradingPolicyWriteError` `TradingUsageView` `WebhookSignalReason` `autoTradeBudgetError` `autoTradeDraftOf` `autoTradeOf` `currentDelegation` `loosenedDimensions`
- → `trade-execution/application`（14）：`DelegationApprovalSigner` `DelegationPhoneRelay` `DelegationSignRequestReceipts` `WebhookApprovalHeader` `delegationRequestFor` `useActivateBotDelegation` `useActivateBotDelegationOnPhone` `useBotDelegationPhoneDecision` `useBotDelegations` `useBotTradingPolicy` `useRevokeBotDelegation` `useRevokeBotDelegationOnPhone` `useSaveBotTradingPolicy` `useSetBotKillSwitch`
- → `trade-execution/infrastructure`（7）：`BotDelegationError` `BotDelegationFailure` `BotDelegations` `BotSignedAgentApproval` `BotTradingPolicyError` `BotTradingPolicyFailure` `decodeTradingPolicyView`
- → `trade-execution/venues/hl`（101）：`BatchOrderApprovalCard` `BatchOrderLegOutcome` `BatchOrderLegStatus` `BatchOrderReceiptCard` `BatchOrderRow` `BatchOrderStatus` `BatchOrderTally` `CancelApprovalCard` `CancelApprovalStatus` `CancelCardRow` `CancelFailureCode` `CancelOutcome` `CancelReceiptCard` `HL_ADJUST_ISOLATED_MARGIN_TOOL` `HL_CANCEL_ORDERS_TOOL` `HL_CLOSE_POSITION_TOOL` `HL_MODIFY_ORDER_TOOL` `HL_PLACE_ORDERS_TOOL` `HL_PLACE_ORDER_TOOL` `HL_PLACE_TWAP_TOOL` `HL_READ_TOOL_NAMES` `HL_SET_LEVERAGE_TOOL` `HL_SET_POSITION_TPSL_TOOL` `HlAccountCard` `HlAccountCardPosition` `HlCancelIntent` `HlCancelRow` `HlCancelTargetOutcome` `HlCancelTargetStatus` `HlCandlesCard` `HlCardMarket` `HlCardOrder` `HlCardPerpTrades` `HlCardSpotTrades` `HlCardTwap` `HlFillsCard` `HlIsolatedMarginIntent` `HlIsolatedMarginQuote` `HlLeverageIntent` `HlLeverageQuote` `HlMarginMode` `HlMarketCard` `HlMarketsCard` `HlModifyIntent` `HlModifyTarget` `HlModifyTargetOutcome` `HlModifyTargetStatus` `HlOrderIntent` `HlOrderQuote` `HlOrdersCard` `HlOrdersIntent` `HlOrdersLeg` `HlPerformanceCard` `HlPositionStop` `HlPositionTpslIntent` `HlPositionTpslLegOutcome` `HlPositionTpslPreview` `HlPositionTpslReplaced` `HlPositionTpslReplacedOutcome` `HlReadToolName` `HlTraderCardUser` `HlTradersCard` `HlTradersCardRow` `HlTwapIntent` `HlTwapQuote` `ModifyApprovalCard` `ModifyApprovalStatus` `ModifyCardRow` `ModifyChange` `ModifyFailureCode` `ModifyOutcome` `ModifyReceiptCard` `ModifyRowDirection` `OrderApprovalCard` `OrderApprovalStatus` `OrderFailureCode` `OrderOutcome` `OrderReceiptCard` `PositionTpslApprovalCard` `PositionTpslApprovalStatus` `PositionTpslFailureCode` `PositionTpslOutcome` `PositionTpslReceiptCard` `SINGLE_ACTION_WRITE_TOOLS` `SingleActionWriteCard` `SingleActionWriteFailureCode` `SingleActionWriteOutcome` `SingleActionWriteReceiptCard` `SingleActionWriteStatus` `batchOrderApprovalsOf` `batchOrderReceiptCardsOf` `cancelApprovalsOf` `cancelReceiptCardsOf` `modifyApprovalsOf` `modifyReceiptCardsOf` `orderApprovalsOf` `orderReceiptCardsOf` `positionTpslApprovalsOf` `positionTpslReceiptCardsOf` `singleActionWriteApprovalsOf` `singleActionWriteReceiptCardsOf`
- split 源文件的导出（按各 split 行的拆法归属，下面是名字）（41）：`APPROVAL_NOT_PENDING` `ApprovalReceipt` `ApprovalReceiptCard` `ApprovalStatus` `ApprovalThreadIndex` `ApprovalView` `AwaitingApprovalOutput` `BotApi` `BotApiError` `BotApiFailure` `BotInput` `BotPatch` `ComputerUploadFile` `ComputerUploadReceipt` `ConnectionGrantProposalCard` `ProfileProposalCard` `ProfileProposalReasons` `ProfileRetireProposalCard` `ProposalCard` `ProposalStatus` `ProposedConnectionGrant` `ProposedRoutine` `ProposedRoutineRevision` `ProposedRoutineUpdate` `ROUTINE_AUTO_TRADE_BUDGET_BOUNDS` `ROUTINE_NAME_MAX_LENGTH` `ROUTINE_TASK_MAX_LENGTH` `RUNS_PAGE_LIMIT` `RoutineProposalCard` `RoutineRejection` `RoutineUpdateProposalCard` `RoutineWebhookChange` `approvalIndexOf` `approvalReceiptCardsOf` `createBotApi` `decodeBotEnvelope` `decodeBots` `decodeRuns` `decodeTicket` `profileProposalReasons` `proposalsOf`
- 留 `bot`：其余 974 个（源文件不在候选集，或源文件归属 `bot`）

#### `contexts/bot/src/server.ts`（再导出名共 1629 个）

- → `trade-execution/domain`（26）：`AGENT_AUTHORIZATION_DOMAIN` `AGENT_AUTHORIZATION_MAX_TTL_MS` `AGENT_AUTHORIZATION_TYPES` `AgentAuthorizationKind` `AttestedAgentAuthorization` `BotAgentAuthorization` `CONNECTION_DEEP_LINK_TARGET` `DELEGATION_DEEP_LINK_TARGET` `DELEGATION_END_REASONS` `DELEGATION_MAX_VALIDITY_MS` `DELEGATION_SCOPES` `DELEGATION_STATUSES` `Delegation` `DelegationEndReason` `DelegationStatus` `DelegationSubmitFailure` `ExecutionTargetKind` `HL_BOT_AGENT_NAME` `TradingPolicyView` `VENUES` `Venue` `delegationRenewalNoticeAt` `delegationUsable` `executionTargetsOfTools` `isDelegationTerminal` `renewalNoticeLiveDeployments`
- → `trade-execution/application`（15）：`AbandonDelegationError` `AbandonDelegationResult` `DelegationService` `DelegationServiceDeps` `DelegationSweeps` `DelegationsView` `HlStrategyWrites` `IssueDelegationError` `IssueDelegationResult` `RevokeDelegationResult` `SetKillSwitchResult` `SubmitDelegationError` `SubmitDelegationResult` `TradingPolicyService` `UpdateTradingPolicyResult`
- → `trade-execution/infrastructure`（4）：`AttestationKeyError` `AttestationSigner` `deriveDelegationKek` `parseAttestationKey`
- → `trade-execution/venues/hl`（37）：`AgentApprovalGateway` `HL_ADJUST_ISOLATED_MARGIN_TOOL` `HL_CANCEL_ORDERS_TOOL` `HL_CLOSE_POSITION_TOOL` `HL_CONNECTOR` `HL_MODIFY_ORDER_TOOL` `HL_PLACE_ORDERS_TOOL` `HL_PLACE_ORDER_TOOL` `HL_PLACE_TWAP_TOOL` `HL_READ_TOOL_NAMES` `HL_SET_LEVERAGE_TOOL` `HL_SET_POSITION_TPSL_TOOL` `HlCancelPipeline` `HlIsolatedMarginPipeline` `HlLeaderboardReader` `HlLeaderboardTraderEntry` `HlLeaderboardTraderUser` `HlLeveragePipeline` `HlModifyPipeline` `HlOrderIntent` `HlOrderPipeline` `HlOrderQuote` `HlOrderResult` `HlOrdersPipeline` `HlOrdersPipelineDeps` `HlPositionTpslPipeline` `HlReadContext` `HlReadResult` `HlReadService` `HlReadToolName` `HlTwapPipeline` `HlWriteLane` `HyperliquidInfoClient` `createHlAgentApprovalGateway` `createHlOrderGateway` `createHyperliquidReaders` `meteredHlOrderGateway`
- split 源文件的导出（按各 split 行的拆法归属，下面是名字）（125）：`APPROVAL_KINDS` `APPROVAL_NOT_PENDING` `APPROVAL_STATUSES` `AnswerApprovalResult` `Approval` `ApprovalAnswerer` `ApprovalClient` `ApprovalDeadlines` `ApprovalExecutor` `ApprovalKind` `ApprovalReasonCode` `ApprovalRecoverer` `ApprovalService` `ApprovalServiceDeps` `ApprovalStatus` `ApprovalView` `AuditStage` `AwaitingApprovalOutput` `BOT_CONFIG_KEYS` `BotAccess` `BudgetCircuitState` `BudgetCircuitStateSchema` `BuiltinToolLayer` `BuiltinToolPack` `ChannelLimits` `CircuitState` `ComputerArtifactLimits` `ConditionRoutinePorts` `ConditionSnapshot` `ConditionSnapshotSchema` `ConditionState` `ContextThresholds` `ContextThresholdsConfig` `CreateRoutineInput` `CreateRoutineRequest` `CreateRoutineRequestSchema` `CredentialKekError` `DEFAULT_COMPUTER_ARTIFACTS_PER_RUN` `DEFAULT_COMPUTER_ARTIFACT_MAX_MB` `DEFAULT_COMPUTER_DAILY_BUDGET_USD` `DEFAULT_COMPUTER_MAX_CONCURRENT` `DEFAULT_CONTEXT_THRESHOLDS` `DEFAULT_DAILY_ALLOWANCE_MICRO_USD` `DEFAULT_HL_REDLINE` `DEFAULT_MAX_ACTIVE_ROUTINES` `DEFAULT_PUSH_COOLDOWN_MIN` `DEFAULT_PUSH_PER_DAY` `ExternalWriteClass` `FromTemplateRequest` `FromTemplateRequestSchema` `HlOrderRequestContext` `HlOrderRequestOutcome` `HlOrderSigning` `HlRedlineConfig` `HlRedlineConfigSchema` `HlWritePipelineDeps` `HostedConfigSchema` `Kek` `KekRing` `MAX_FIRE_LATENESS_MS` `NIGHTLY_EVAL_BUDGET_USD` `OwnerDatabaseOptions` `OwnerRepositories` `PERSISTENT_CHANGE_APPROVAL_TTL_MS` `Paused` `PausedSchema` `PushQuota` `QuotaConfigSchema` `ROUTINE_NAME_MAX_LENGTH` `ROUTINE_TASK_MAX_LENGTH` `Routine` `RoutineAlarms` `RoutineFireContext` `RoutineFireOutcome` `RoutineLimits` `RoutineService` `RoutineServiceDeps` `RoutineWriteResult` `TemplateInstantiationError` `TemplateInstantiationResult` `ToolContract` `ToolEffect` `ToolFacts` `ToolLayer` `ToolNetwork` `ToolRecovery` `UpdateRoutineInput` `UpdateRoutineRequest` `UpdateRoutineRequestSchema` `VENUE_WRITE_APPROVAL_TTL_MS` `WebhookLimits` `approvalBotId` `channelLimitsOf` `computerArtifactLimitsOf` `computerBootTimeoutMsOf` `computerCircuitOf` `computerDailyBudgetUsdOf` `computerIdleStandbyMsOf` `computerMaxConcurrentOf` `computerOwnerStorageWarnBytesOf` `contextThresholdsFor` `contextThresholdsOf` `createOwnerRepositories` `customEndpointsEnabledOf` `dailyAllowanceOverrideMicroUsdOf` `hlRedlineOf` `hostedCircuitOf` `hostedDailyBudgetUsdOf` `maxActiveRoutinesOf` `nightlyEvalBudgetUsdOf` `openOwnerDatabase` `parseKek` `placeOrdersMaxOf` `providerBalanceAlertOf` `pushQuotaOf` `recoveryOf` `resolveBotAccess` `routineIntentOf` `routineIsolationEnabledOf` `routineSharePercentOf` `routineSourceUntrusted` `starterAllowanceMicroUsdOf` `templateRoutineTrigger` `toRoutineView` `webhookLimitsOf`
- 留 `bot`：其余 1421 个（源文件不在候选集，或源文件归属 `bot`）

#### `contexts/bot/src/testing.ts`（再导出名共 114 个）

- → `trade-execution/infrastructure`（4）：`FAKE_MASTER_ADDRESS` `FAKE_MASTER_PRIVATE_KEY` `SignedAgentApprovalBody` `signAgentApprovalForTest`
- → `trade-execution/venues/hl`（7）：`FAKE_EXCHANGE_AGENT_LIMIT_MARK` `FAKE_HL_INFO_URL` `FAKE_HL_NOW` `FAKE_HL_TESTNET_INFO_URL` `FAKE_HL_USER` `RECORDED_HL_INFO` `handleFakeHyperliquidRequest`
- 留 `bot`：其余 103 个（源文件不在候选集，或源文件归属 `bot`）


## 三、跨边界引用

### 3.1 留在 bot 的文件 → 将进 trade-execution 的符号

这些引用就是将来 trade-execution 各门（`.` / `/server` / `/testing`）要发布的东西，也是搬迁后 bot 要改成经端口 / 经门的调用点。`contexts/bot` 的行按相对 import 解析；`apps/bot` 的行按 `@sigla/bot/{server,testing}` 的名字解析回源文件。归属为 `split` 的目标，符号按对应 split 行的拆法再分。表头路径前缀 `C:` = `contexts/bot/src/`，`A:` = `apps/bot/src/`。

| 留在 bot 的文件 | 引用的目标文件 | 目标归属 | 符号 |
|---|---|---|---|
| `A:approvalLedger.integration.test.ts` | `C:domain/entities/approval.ts` | `split` | `Approval` |
| `A:approvalLedger.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:channel.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:channelApproval.integration.test.ts` | `C:domain/entities/approval.ts` | `split` | `Approval` |
| `A:channelApproval.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:coldArchive.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:compactionAccounting.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:connectionGrantProposal.integration.test.ts` | `C:domain/entities/approval.ts` | `split` | `Approval` |
| `A:connectionGrantProposal.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:connectorRetention.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:customEndpointLongThread.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:customMcp.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:desktopAudit.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:desktopBrowserRead.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:desktopRoutine.integration.test.ts` | `C:domain/value-objects/agentAuthorization.ts` | `trade-execution/domain` | `AttestedAgentAuthorization` |
| `A:desktopRoutine.integration.test.ts` | `C:domain/value-objects/write/tradingPolicyProtocol.ts` | `trade-execution/domain` | `TradingPolicyView` |
| `A:desktopRoutine.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:desktopRoutine.integration.test.ts` | `C:testing/agentApprovalSigner.ts` | `trade-execution/infrastructure` | `signAgentApprovalForTest` |
| `A:drive.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:emailCondition.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:eval/NightlyEvalWorkflow.ts` | `C:application/hl/HlReadService.ts` | `trade-execution/venues/hl` | `HlReadService` |
| `A:eval/NightlyEvalWorkflow.ts` | `C:infrastructure/hyperliquid/hlReaders.ts` | `trade-execution/venues/hl` | `createHyperliquidReaders` |
| `A:eval/runCase.ts` | `C:application/hl/HlReadService.ts` | `trade-execution/venues/hl` | `HlReadService` |
| `A:eval/runCase.ts` | `C:domain/connectors/hl/hlToolNames.ts` | `trade-execution/venues/hl` | `HL_READ_TOOL_NAMES` `HlReadToolName` |
| `A:eval/runCase.ts` | `C:domain/entities/approval.ts` | `split` | `Approval` |
| `A:eval/runCase.ts` | `C:domain/tools/toolFacts.ts` | `split` | `ToolNetwork` |
| `A:eval/syntheticCatalog.ts` | `C:domain/tools/toolFacts.ts` | `split` | `ToolContract` `ToolFacts` |
| `A:externalWrite.integration.test.ts` | `C:domain/entities/approval.ts` | `split` | `Approval` |
| `A:externalWrite.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:gmail.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:longThread.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:notion.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:owner.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:owner/channelApprovals.ts` | `C:application/approval/ApprovalService.ts` | `split` | `AnswerApprovalResult` |
| `A:owner/channelApprovals.ts` | `C:domain/entities/approval.ts` | `split` | `Approval` |
| `A:owner/channelApprovals.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `OwnerRepositories` |
| `A:owner/channelOutbox.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `OwnerRepositories` |
| `A:owner/chatGate.ts` | `C:domain/value-objects/botConfig.ts` | `split` | `BotAccess` |
| `A:owner/connectorRetention.ts` | `C:domain/tools/toolFacts.ts` | `split` | `ToolContract` |
| `A:owner/connectorRetention.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `OwnerRepositories` |
| `A:owner/ownerChannel.ts` | `C:application/approval/ApprovalService.ts` | `split` | `AnswerApprovalResult` |
| `A:owner/ownerChannel.ts` | `C:domain/entities/approval.ts` | `split` | `Approval` |
| `A:owner/ownerChannel.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `OwnerRepositories` |
| `A:owner/ownerConnectors.ts` | `C:application/approval/ApprovalService.ts` | `split` | `ApprovalService` |
| `A:owner/ownerConnectors.ts` | `C:domain/entities/approval.ts` | `split` | `Approval` |
| `A:owner/ownerConnectors.ts` | `C:domain/entities/auditEvent.ts` | `split` | `AuditStage` |
| `A:owner/ownerConnectors.ts` | `C:infrastructure/crypto/credentialEnvelope.ts` | `split` | `KekRing` |
| `A:owner/ownerConnectors.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `OwnerRepositories` |
| `A:platform/hlInfo.ts` | `C:domain/tools/toolFacts.ts` | `split` | `ToolNetwork` |
| `A:platform/hlInfo.ts` | `C:infrastructure/hyperliquid/hlReaders.ts` | `trade-execution/venues/hl` | `HyperliquidInfoClient` |
| `A:profileMemory.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:routine.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:routineWebhook.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:routineWebhookLimits.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:skillGating.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:skillSelfWrite.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:skillWriteCard.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:strategyTools.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:telegram.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:threadIndex.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:threadSearch.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `A:threadSync.integration.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `createOwnerRepositories` |
| `C:application/ConditionCheckService.integration.test.ts` | `C:application/routineWire.ts` | `split` | `toRoutineView` |
| `C:application/ConditionCheckService.integration.test.ts` | `C:infrastructure/hyperliquid/hlReaders.ts` | `trade-execution/venues/hl` | `createHyperliquidReaders` |
| `C:application/ConditionCheckService.integration.test.ts` | `C:testing.ts` | `split` | `FAKE_HL_NOW` `FAKE_HL_USER` `RECORDED_HL_INFO` `handleFakeHyperliquidRequest` |
| `C:application/ConditionCheckService.ts` | `C:application/hl/hlReaders.ts` | `trade-execution/venues/hl` | `HlReaders` |
| `C:application/ConditionCheckService.ts` | `C:domain/entities/routine.ts` | `split` | `Routine` |
| `C:application/ConditionCheckService.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `OwnerRepositories` |
| `C:application/ProfileService.test.ts` | `C:domain/entities/approval.ts` | `split` | `Approval` |
| `C:application/ProfileService.ts` | `C:domain/entities/approval.ts` | `split` | `Approval` |
| `C:application/PushService.ts` | `C:domain/entities/approval.ts` | `split` | `Approval` |
| `C:application/PushService.ts` | `C:domain/entities/routine.ts` | `split` | `Routine` |
| `C:application/PushService.ts` | `C:domain/value-objects/botConfig.ts` | `split` | `PushQuota` |
| `C:application/PushService.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `OwnerRepositories` |
| `C:application/RoutineService.skillRefs.test.ts` | `C:application/RoutineService.ts` | `split` | `ProposalOrigin` |
| `C:application/RoutineService.skillRefs.test.ts` | `C:application/write/core/routineAutoTradeReader.ts` | `trade-execution/application` | `readRunRoutineTaskUntrusted` |
| `C:application/RoutineService.skillRefs.test.ts` | `C:domain/entities/routine.ts` | `split` | `routineSourceUntrusted` |
| `C:application/WebhookIntakeService.ts` | `C:domain/entities/routine.ts` | `split` | `Routine` |
| `C:application/WebhookIntakeService.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `OwnerRepositories` |
| `C:application/client/botDeepLink.ts` | `C:domain/entities/delegation.ts` | `trade-execution/domain` | `DELEGATION_DEEP_LINK_TARGET` |
| `C:application/client/connectors/driveFileApprovalModel.ts` | `C:application/client/proposalModel.ts` | `split` | `ApprovalThreadIndex` |
| `C:application/client/connectors/driveFileApprovalModel.ts` | `C:application/client/venueWriteCardBase.ts` | `trade-execution/application` | `settledOf` `venueWriteCallsOf` |
| `C:application/client/connectors/externalWriteApprovalModel.test.ts` | `C:application/client/proposalModel.ts` | `split` | `approvalIndexOf` |
| `C:application/client/connectors/externalWriteApprovalModel.ts` | `C:application/client/proposalModel.ts` | `split` | `ApprovalThreadIndex` |
| `C:application/client/connectors/externalWriteApprovalModel.ts` | `C:application/client/venueWriteCardBase.ts` | `trade-execution/application` | `VenueWriteCardStatus` `settledOf` `venueWriteCallsOf` |
| `C:application/client/connectors/gmailApprovalModel.ts` | `C:application/client/proposalModel.ts` | `split` | `ApprovalThreadIndex` |
| `C:application/client/connectors/gmailApprovalModel.ts` | `C:application/client/venueWriteCardBase.ts` | `trade-execution/application` | `settledOf` `venueWriteCallsOf` |
| `C:application/client/connectors/mcpWriteApprovalModel.test.ts` | `C:application/client/proposalModel.ts` | `split` | `approvalIndexOf` |
| `C:application/client/connectors/mcpWriteApprovalModel.test.ts` | `C:domain/value-objects/approvalProtocol.ts` | `split` | `APPROVAL_RECEIPTS_METADATA_KEY` |
| `C:application/client/connectors/mcpWriteApprovalModel.ts` | `C:application/client/proposalModel.ts` | `split` | `ApprovalThreadIndex` |
| `C:application/client/connectors/mcpWriteApprovalModel.ts` | `C:application/client/venueWriteCardBase.ts` | `trade-execution/application` | `settledOf` `venueWriteCallsOf` |
| `C:application/client/connectors/notionPageApprovalModel.ts` | `C:application/client/proposalModel.ts` | `split` | `ApprovalThreadIndex` |
| `C:application/client/connectors/notionPageApprovalModel.ts` | `C:application/client/venueWriteCardBase.ts` | `trade-execution/application` | `settledOf` `venueWriteCallsOf` |
| `C:application/client/connectors/telegramMessageApprovalModel.ts` | `C:application/client/proposalModel.ts` | `split` | `ApprovalThreadIndex` |
| `C:application/client/connectors/telegramMessageApprovalModel.ts` | `C:application/client/venueWriteCardBase.ts` | `trade-execution/application` | `settledOf` `venueWriteCallsOf` |
| `C:application/client/skills/skillWriteCardModel.ts` | `C:application/client/proposalModel.ts` | `split` | `ApprovalThreadIndex` `awaitingApprovalIdOf` `callKey` `skillsInContextOutputOf` `taintSourcesOf` |
| `C:application/client/skills/skillWriteCardModel.ts` | `C:domain/entities/approval.ts` | `split` | `ApprovalReasonCode` |
| `C:application/client/strategyDeploymentApprovalModel.test.ts` | `C:application/client/proposalModel.ts` | `split` | `approvalIndexOf` |
| `C:application/client/strategyDeploymentApprovalModel.ts` | `C:application/client/proposalModel.ts` | `split` | `ApprovalThreadIndex` |
| `C:application/client/strategyDeploymentApprovalModel.ts` | `C:application/client/venueWriteCardBase.ts` | `trade-execution/application` | `VenueWriteCallBase` `VenueWriteCardStatus` `settledOf` `venueWriteCallsOf` |
| `C:application/compaction/CompactionOrchestrator.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `OwnerRepositories` |
| `C:application/connections/connectionAuthorization.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `OwnerRepositories` |
| `C:application/connections/connectionGrantProposals.ts` | `C:domain/entities/approval.ts` | `split` | `Approval` |
| `C:application/connections/connectionGrantProposals.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `OwnerRepositories` |
| `C:application/connections/connectionLink.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `OwnerRepositories` |
| `C:application/connectors/connectionCredentialStore.ts` | `C:infrastructure/crypto/credentialEnvelope.ts` | `split` | `KekRing` `openEnvelope` `rewrapEnvelope` `sealEnvelope` |
| `C:application/connectors/custom-mcp/customMcpService.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `OwnerRepositories` |
| `C:application/connectors/externalWrites.ts` | `C:application/approval/ApprovalService.ts` | `split` | `ApprovalService` |
| `C:application/connectors/externalWrites.ts` | `C:domain/entities/approval.ts` | `split` | `Approval` `ApprovalReasonCode` |
| `C:application/connectors/externalWrites.ts` | `C:domain/tools/toolFacts.ts` | `split` | `ToolContract` |
| `C:application/connectors/externalWrites.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `OwnerRepositories` |
| `C:application/core/toolSearch.test.ts` | `C:domain/connectors/hl/hlConnector.ts` | `trade-execution/venues/hl` | `HL_CONNECTOR` |
| `C:application/core/toolSearch.test.ts` | `C:domain/tools/toolFacts.ts` | `split` | `ToolContract` |
| `C:application/model/ModelCredentialService.test.ts` | `C:infrastructure/crypto/credentialEnvelope.ts` | `split` | `KekRing` `parseKek` |
| `C:application/model/ModelCredentialService.ts` | `C:infrastructure/crypto/credentialEnvelope.ts` | `split` | `KekRing` `openSealedKey` `rewrapSealedKey` `sealApiKey` |
| `C:application/model/ModelCredentialService.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `OwnerRepositories` |
| `C:application/skills/SkillBotWrites.ts` | `C:domain/entities/approval.ts` | `split` | `Approval` |
| `C:application/skills/SkillService.botWriteCard.test.ts` | `C:domain/entities/approval.ts` | `split` | `Approval` |
| `C:application/skills/SkillService.ts` | `C:domain/entities/approval.ts` | `split` | `Approval` |
| `C:application/skills/skillServiceTypes.ts` | `C:domain/entities/approval.ts` | `split` | `ApprovalReasonCode` |
| `C:application/skills/skillServiceTypes.ts` | `C:domain/entities/auditEvent.ts` | `split` | `AuditEvent` |
| `C:application/skills/skillServiceTypes.ts` | `C:infrastructure/sqlite/repositories/ApprovalRepository.ts` | `split` | `ApprovalRepository` |
| `C:application/strategy/StrategyToolService.ts` | `C:application/strategy/strategyDeployments.ts` | `split` | `DeploymentChangeExecuted` `DeploymentChangePrepared` `executeDeploymentChange` `prepareDeploymentChange` |
| `C:application/strategy/StrategyToolService.ts` | `C:domain/entities/approval.ts` | `split` | `ApprovalDecider` |
| `C:domain/calculators/approvalLedger.test.ts` | `C:domain/entities/approval.ts` | `split` | `Approval` `ApprovalStatus` |
| `C:domain/calculators/approvalLedger.ts` | `C:domain/entities/approval.ts` | `split` | `APPROVAL_DECIDERS` `APPROVAL_KINDS` `APPROVAL_OUTCOMES` `Approval` `ApprovalKind` `isApprovalOutcome` |
| `C:domain/calculators/approvalLedger.ts` | `C:domain/value-objects/approvalProtocol.ts` | `split` | `ApprovalReceipt` |
| `C:domain/calculators/approvalReceipts.test.ts` | `C:domain/entities/approval.ts` | `split` | `Approval` `ApprovalStatus` |
| `C:domain/calculators/approvalReceipts.ts` | `C:domain/entities/approval.ts` | `split` | `Approval` `isApprovalOutcome` |
| `C:domain/calculators/approvalReceipts.ts` | `C:domain/value-objects/approvalProtocol.ts` | `split` | `APPROVAL_RECEIPTS_METADATA_KEY` `ApprovalReceipt` `ApprovalView` `AwaitingApprovalOutput` `ExecutedWithinPolicyOutput` `WebhookApprovalContext` |
| `C:domain/calculators/approvalReceipts.ts` | `C:domain/value-objects/write/executionTargets.ts` | `trade-execution/domain` | `ExecutionTargetKind` |
| `C:domain/calculators/compaction/summaryInput.ts` | `C:domain/entities/approval.ts` | `split` | `Approval` |
| `C:domain/calculators/hl/hlRedline.test.ts` | `C:domain/value-objects/botConfig.ts` | `split` | `DEFAULT_HL_REDLINE` `hlRedlineOf` |
| `C:domain/calculators/hl/hlRedline.ts` | `C:domain/value-objects/botConfig.ts` | `split` | `HlRedlineConfig` |
| `C:domain/calculators/profileWritePolicy.ts` | `C:domain/entities/approval.ts` | `split` | `ApprovalReasonCode` |
| `C:domain/calculators/pushPolicy.ts` | `C:domain/entities/approval.ts` | `split` | `ApprovalReasonCode` |
| `C:domain/calculators/pushPolicy.ts` | `C:domain/value-objects/botConfig.ts` | `split` | `PushQuota` |
| `C:domain/calculators/routine/routineTaskSource.ts` | `C:domain/entities/approval.ts` | `split` | `ApprovalReasonCode` |
| `C:domain/calculators/routine/routineTaskSource.ts` | `C:domain/entities/routine.ts` | `split` | `RoutineTaskSource` |
| `C:domain/calculators/routine/webhookRunOutcome.ts` | `C:domain/entities/approval.ts` | `split` | `Approval` |
| `C:domain/calculators/routine/webhookRunOutcome.ts` | `C:domain/entities/venueExecution.ts` | `trade-execution/domain` | `VenueExecution` |
| `C:domain/calculators/routineView.ts` | `C:domain/entities/approval.ts` | `split` | `ApprovalKind` |
| `C:domain/calculators/threadModel.ts` | `C:domain/connectors/hl/hlCards.ts` | `trade-execution/venues/hl` | `HL_CANDLE_INTERVALS` `HL_PERFORMANCE_RANGES` `HlAccountCard` `HlAccountCardPosition` `HlCandlesCard` `HlCardMarket` `HlCardOrder` `HlCardPerpTrades` `HlCardSpotTrades` `HlCardTwap` `HlFillsCard` `HlMarketCard` `HlMarketsCard` `HlOrdersCard` `HlPerformanceCard` `HlTraderCardUser` `HlTradersCard` `HlTradersCardRow` |
| `C:domain/calculators/threadModel.ts` | `C:domain/connectors/hl/hlLeaderboard.ts` | `trade-execution/venues/hl` | `LEADERBOARD_METRICS` `LEADERBOARD_WINDOWS` |
| `C:domain/channel/telegramApproval.test.ts` | `C:domain/entities/approval.ts` | `split` | `Approval` |
| `C:domain/channel/telegramApproval.ts` | `C:domain/entities/approval.ts` | `split` | `Approval` `ApprovalKind` |
| `C:domain/connectors/connectorManifest.ts` | `C:domain/tools/toolFacts.ts` | `split` | `ToolContract` |
| `C:domain/connectors/connectorOutput.ts` | `C:domain/tools/toolFacts.ts` | `split` | `ToolNetwork` |
| `C:domain/connectors/connectorProxy.test.ts` | `C:domain/connectors/hl/hlConnector.ts` | `trade-execution/venues/hl` | `HL_CONNECTOR` |
| `C:domain/connectors/custom-mcp/customMcpSearch.test.ts` | `C:domain/connectors/hl/hlConnector.ts` | `trade-execution/venues/hl` | `HL_CONNECTOR` |
| `C:domain/connectors/externalWriteGate.ts` | `C:domain/entities/approval.ts` | `split` | `ApprovalReasonCode` |
| `C:domain/connectors/externalWriteGate.ts` | `C:domain/tools/toolFacts.ts` | `split` | `ExternalWriteClass` `TaintedAuto` |
| `C:domain/entities/externalWriteExecution.ts` | `C:domain/entities/venueExecution.ts` | `trade-execution/domain` | `VenueExecutionStatus` |
| `C:domain/skills/content/skillNoTraining.test.ts` | `C:domain/connectors/hl/hlConnector.ts` | `trade-execution/venues/hl` | `HL_CONNECTOR` |
| `C:domain/skills/usage/skillBotWrite.ts` | `C:domain/entities/approval.ts` | `split` | `ApprovalReasonCode` |
| `C:domain/skills/usage/skillWriteProtocol.ts` | `C:domain/value-objects/approvalProtocol.ts` | `split` | `AwaitingApprovalOutput` |
| `C:domain/templates/templateExamples.test.ts` | `C:domain/connectors/hl/hlToolNames.ts` | `trade-execution/venues/hl` | `HL_READ_TOOL_NAMES` |
| `C:domain/templates/templateExamples.ts` | `C:domain/connectors/hl/hlToolNames.ts` | `trade-execution/venues/hl` | `HlReadToolName` |
| `C:domain/tools/core/connectionGrantTool.ts` | `C:domain/value-objects/approvalProtocol.ts` | `split` | `CONFIRMATION_CARD_GUIDANCE` |
| `C:domain/tools/core/proposeTools.ts` | `C:domain/entities/approval.ts` | `split` | `Approval` |
| `C:domain/tools/core/proposeTools.ts` | `C:domain/entities/routine.ts` | `split` | `ROUTINE_NAME_MAX_LENGTH` `ROUTINE_TASK_MAX_LENGTH` `Routine` |
| `C:domain/tools/core/proposeTools.ts` | `C:domain/value-objects/approvalProtocol.ts` | `split` | `CONFIRMATION_CARD_GUIDANCE` |
| `C:domain/tools/core/saveSkillTool.ts` | `C:domain/entities/approval.ts` | `split` | `Approval` |
| `C:domain/tools/strategy/strategyTools.ts` | `C:domain/value-objects/approvalProtocol.ts` | `split` | `CONFIRMATION_CARD_GUIDANCE` |
| `C:domain/tools/toolDefinitions.snapshot.test.ts` | `C:domain/connectors/hl/hlConnector.ts` | `trade-execution/venues/hl` | `HL_CONNECTOR` |
| `C:domain/tools/toolPacks.test.ts` | `C:domain/connectors/hl/hlConnector.ts` | `trade-execution/venues/hl` | `HL_CONNECTOR` |
| `C:domain/tools/toolPacks.test.ts` | `C:domain/connectors/hl/hlLeaderboard.ts` | `trade-execution/venues/hl` | `HlLeaderboardInputSchema` |
| `C:domain/tools/toolPacks.test.ts` | `C:domain/connectors/hl/hlTrader.ts` | `trade-execution/venues/hl` | `HlTraderInputSchema` |
| `C:domain/tools/toolPacks.test.ts` | `C:domain/value-objects/venue.ts` | `trade-execution/domain` | `VENUES` |
| `C:domain/tools/toolRegistry.ts` | `C:domain/entities/approval.ts` | `split` | `ApprovalKind` |
| `C:domain/tools/toolRegistry.ts` | `C:domain/tools/toolFacts.ts` | `split` | `BuiltinToolPack` `ToolContract` `ToolFacts` `ToolRecovery` `recoveryOf` |
| `C:domain/value-objects/proposalProtocol.ts` | `C:domain/value-objects/approvalProtocol.ts` | `split` | `ApprovalExecutionFailure` |
| `C:headless/hooks/connections/useConnectConnector.ts` | `C:infrastructure/client/botApi.ts` | `split` | `BotApiError` |
| `C:headless/hooks/connections/useConnectionGrantApproval.ts` | `C:application/client/proposalModel.ts` | `split` | `ProposedConnectionGrant` |
| `C:headless/hooks/connections/useConnections.ts` | `C:infrastructure/client/botApi.ts` | `split` | `BotApiError` |
| `C:infrastructure/crypto/connectOAuthState.ts` | `C:infrastructure/crypto/credentialEnvelope.ts` | `split` | `kekMaterial` |
| `C:infrastructure/crypto/desktopNodeSeal.ts` | `C:infrastructure/crypto/credentialEnvelope.ts` | `split` | `kekMaterial` |
| `C:infrastructure/crypto/wsTicketSeal.test.ts` | `C:infrastructure/crypto/credentialEnvelope.ts` | `split` | `CredentialKekError` |
| `C:infrastructure/crypto/wsTicketSeal.ts` | `C:infrastructure/crypto/credentialEnvelope.ts` | `split` | `kekMaterial` |
| `C:infrastructure/sqlite/__fixtures__/ownerDbHarness.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `openOwnerDatabase` |
| `C:infrastructure/sqlite/repositories/connections/ExternalWriteExecutionRepository.ts` | `C:domain/entities/venueExecution.ts` | `trade-execution/domain` | `VenueExecutionEvent` `nextExecution` |
| `C:infrastructure/sqlite/repositories/long-thread/CompactionRepository.test.ts` | `C:infrastructure/sqlite/ownerDatabase.ts` | `split` | `openOwnerDatabase` |

#### 发布面草案：各归属要对 bot 公开的符号（上表去重汇总）

- `trade-execution/domain`（9）：`AttestedAgentAuthorization` `DELEGATION_DEEP_LINK_TARGET` `ExecutionTargetKind` `TradingPolicyView` `VENUES` `VenueExecution` `VenueExecutionEvent` `VenueExecutionStatus` `nextExecution`
- `trade-execution/application`（5）：`VenueWriteCallBase` `VenueWriteCardStatus` `readRunRoutineTaskUntrusted` `settledOf` `venueWriteCallsOf`
- `trade-execution/infrastructure`（1）：`signAgentApprovalForTest`
- `trade-execution/venues/hl`（29）：`HL_CANDLE_INTERVALS` `HL_CONNECTOR` `HL_PERFORMANCE_RANGES` `HL_READ_TOOL_NAMES` `HlAccountCard` `HlAccountCardPosition` `HlCandlesCard` `HlCardMarket` `HlCardOrder` `HlCardPerpTrades` `HlCardSpotTrades` `HlCardTwap` `HlFillsCard` `HlLeaderboardInputSchema` `HlMarketCard` `HlMarketsCard` `HlOrdersCard` `HlPerformanceCard` `HlReadService` `HlReadToolName` `HlReaders` `HlTraderCardUser` `HlTraderInputSchema` `HlTradersCard` `HlTradersCardRow` `HyperliquidInfoClient` `LEADERBOARD_METRICS` `LEADERBOARD_WINDOWS` `createHyperliquidReaders`
- `split`（71）：`APPROVAL_DECIDERS` `APPROVAL_KINDS` `APPROVAL_OUTCOMES` `APPROVAL_RECEIPTS_METADATA_KEY` `AnswerApprovalResult` `Approval` `ApprovalDecider` `ApprovalExecutionFailure` `ApprovalKind` `ApprovalReasonCode` `ApprovalReceipt` `ApprovalRepository` `ApprovalService` `ApprovalStatus` `ApprovalThreadIndex` `ApprovalView` `AuditEvent` `AuditStage` `AwaitingApprovalOutput` `BotAccess` `BotApiError` `BuiltinToolPack` `CONFIRMATION_CARD_GUIDANCE` `CredentialKekError` `DEFAULT_HL_REDLINE` `DeploymentChangeExecuted` `DeploymentChangePrepared` `ExecutedWithinPolicyOutput` `ExternalWriteClass` `FAKE_HL_NOW` `FAKE_HL_USER` `HlRedlineConfig` `KekRing` `OwnerRepositories` `ProposalOrigin` `ProposedConnectionGrant` `PushQuota` `RECORDED_HL_INFO` `ROUTINE_NAME_MAX_LENGTH` `ROUTINE_TASK_MAX_LENGTH` `Routine` `RoutineTaskSource` `TaintedAuto` `ToolContract` `ToolFacts` `ToolNetwork` `ToolRecovery` `WebhookApprovalContext` `approvalIndexOf` `awaitingApprovalIdOf` `callKey` `createOwnerRepositories` `executeDeploymentChange` `handleFakeHyperliquidRequest` `hlRedlineOf` `isApprovalOutcome` `kekMaterial` `openEnvelope` `openOwnerDatabase` `openSealedKey` `parseKek` `prepareDeploymentChange` `recoveryOf` `rewrapEnvelope` `rewrapSealedKey` `routineSourceUntrusted` `sealApiKey` `sealEnvelope` `skillsInContextOutputOf` `taintSourcesOf` `toRoutineView`

### 3.2 反向引用：trade-execution 侧文件 → 仍留 bot 的文件

上面是 bot 依赖 trade-execution。反过来，trade-execution 的文件现在还引用着 bot 的这些文件（只列非测试文件）；搬迁前要么下沉成共享原语、要么倒置成 trade-execution 自己的类型 / 端口，不然 `trade-execution` 会反向依赖 `bot`，违背 ADR-0320 §4 的方向（bot → execution，execution 不绑 bot）。

| 被引用的 bot 文件 | 引用它的 trade 文件数 | 符号 |
|---|---:|---|
| `C:application/ownerAccount.ts` | 1 | `ownerAccountModeSummary` |
| `C:domain/connectors/connectorErrors.ts` | 3 | `CommonToolErrorCode` `ConnectorToolError` `toConnectorToolFailure` |
| `C:domain/connectors/connectorManifest.ts` | 1 | `ConnectorManifest` |
| `C:domain/connectors/connectorOutput.ts` | 9 | `TOOL_NETWORKS` `buildConnectorReadOutput` `connectorEnvelopeShape` |
| `C:domain/skills/usage/routineSkillRefs.ts` | 1 | `routineSkillsInContextPinned` |
| `C:domain/skills/usage/skillsInContext.ts` | 5 | `SkillInContext` |
| `C:domain/tools/textTrust.ts` | 12 | `passesSymbolWhitelist` `structuredText` `symbolText` `untrustedText` |
| `C:domain/value-objects/decimal.ts` | 16 | `DECIMAL_PATTERN` `DecimalStringSchema` `PositiveDecimalSchema` `decimalInRange` |
| `C:domain/value-objects/enums.ts` | 2 | `ModelOrigin` |
| `C:domain/value-objects/routine/webhookDelivery.ts` | 1 | `RunDelivery` |
| `C:domain/value-objects/routine/webhookSignal.ts` | 1 | `WebhookSignal` |
| `C:domain/value-objects/sessionCapabilities.ts` | 1 | `sessionCan` |
| `C:domain/value-objects/taintSource.ts` | 5 | `TaintSource` |
| `C:domain/value-objects/toolNumbers.ts` | 12 | `hlDecimal` `ratioToPct` `toPct` `toUsd` |
| `C:domain/value-objects/wireGuards.ts` | 10 | `isNullableString` `isOneOf` `isRecord` |
| `C:headless/providers/botRuntimeSlot.ts` | 2 | `useBotRuntime` |
| `C:infrastructure/client/botRuntime.ts` | 2 | `BotOwnerSession` `BotRuntime` |
| `C:infrastructure/client/ownerSession.ts` | 2 | `withOwnerSession` |
| `C:infrastructure/sqlite/repositories/RunRepository.ts` | 2 | `RunRepository` |
| `C:infrastructure/sqlite/repositories/context.ts` | 3 | `RepositoryContext` |
| `C:infrastructure/sqlite/rowCodec.ts` | 3 | `fromBlob` `fromFlag` `fromJson` `isoTime` `toBlob` `toFlag` `toJson` |

## 四、SQLite 表归属（`OwnerDatabase`）

依据：回放 `apps/bot/src/doMigrations.snapshot.json` 的 80 个迁移得到的最终 schema（`node:sqlite` 内存库，80 个版本 0 条失败），共 81 张表（含 FTS 虚表与影子表）。ADR-0320 §3：每所有者一个 `ExecutionOwner` DO，**无存量用户，不迁移**——execution 的新 schema 从头建，bot 侧旧表在收尾票里用一个新增迁移版本删掉（`doMigrations` 闸「只增不改」，已发布版本不动）。

### 搬到 `ExecutionOwner`（`trade-execution/infrastructure`）

| 表 | 去向与说明 | 触及它的迁移版本 |
|---|---|---|
| `delegations` | 整表搬走（委托授权与加密 key，终态 key 置 NULL） | v10 v12 v39 |
| `delegation_dek` | 整表搬走；包裹它的 KEK 由 `CREDENTIAL_KEK` 派生改为 `DELEGATION_KEK`（ADR-0320 §9），旧 DEK 无法在新根下解开，随「不迁移」重建 | v10 |
| `delegation_removal_watch` | 整表搬走（pending agent removal 巡检） | v12 |
| `trading_policy` | 整表搬走（单行：策略 JSON + kill switch 三列） | v14 |
| `venue_executions` | 整表搬走（执行账本；`approval_id` 随审批一起迁，`deployment_id` 保留） | v13 v14 v38 v46 v55 |
| `approvals`（venue 部分） | **split**：`kind IN ('venue_write')`（+ 新 `live_deployment`）的行属 execution 的 `approvals`；bot 的 `approvals` 保留为 `persistent_change` / `external_write` / `computer_effect` 与 `venue_write` 的**投影**（ADR-0320 §5）。`source_deployment_id` 列与 `ApprovalRef.authority` 落在 execution 一侧 | v11 v13 v14 v18 v33 v44 v46 v48 v49 v55 v70 v78 |
| `audit_events`（写管线 stage） | **split**：两份存储同构，execution 记 venue 写 11 个 stage + `kill_switch` / `policy_changed`，bot 记其余（见 `auditEvent.ts` 行） | v13 v14 |
| `routines.auto_trade_budget_usd` / `routines.auto_trade_since` | 两列从 `routines` 摘出，改存 execution 的新表 `routine_trade_grants`（键 `(ownerId, routineId)`，ADR-0320 §7）；已花额度仍按执行账本现算 | v15 |
| `owner.live_deployments` / `owner.live_deployments_reported_at` | 两列摘出，随「实盘部署名册」改存 execution 的新表（ADR-0320 §6：`deploymentId, network, coin, 脚本版本哈希, 状态`） | v47 |

execution 新增的表（bot 侧没有对应物）：`routine_trade_grants`、实盘部署名册、事件 outbox（往 `EXECUTION_EVENTS` 投 `approval.changed` / `kill_switch.changed`，形态同 bot 的 `outbox`）。

### 留在 bot 的表

| 类别 | 表 |
|---|---|
| 所有者 / 模型 | `owner`（去掉上面两列）、`model_access`、`model_credentials`、`model_providers`、`model_slots`、`entitlement_snapshot`、`quota_counters`、`allowance_buckets`、`allowance_claims`、`routine_allowance_days`（plan 额度，与交易 notional 无关） |
| 线程 / Run / 压缩 | `bots`、`runs`、`run_tool_calls`、`bot_run_labels`、`thread_heads`、`thread_versions`、`bot_thread_*`（8 张，含 FTS 虚表与影子表）、`bot_compactions`、`bot_compaction_calls`、`bot_compaction_jobs`、`bot_context_budget`、`bot_loaded_tools`、`profile_entries` |
| Routine / webhook | `routines`（去掉 auto_trade 两列）、`condition_states`、`routine_webhook_tokens`、`webhook_*`（4 张） |
| 审批投影与 bot 自有种类 | `approvals`（投影 + 三种自有 kind）、`telegram_approval_cards`、`external_write_executions`、`audit_events`（其余 stage） |
| connector | `connections`、`connection_grants`、`connection_secrets`、`connection_drafts`、`connector_tool_calls`、`mcp_*`（4 张）、`drive_*`（2 张） |
| Channel | `channel_identities`、`channel_turns`、`channel_updates`、`telegram_topics` |
| 桌面 / 云电脑 | `desktop_*`（8 张）、`computer_artifacts`、`computer_settlements` |
| skill | `skills`、`skill_*`（6 张） |
| 基础设施 | `schema_migrations`、`outbox`（推送 outbox，SIG-131）、`ws_tickets` |

迁移版本归属：v10 / v12 / v13 / v14 / v38 / v39 / v46 的**建表**部分属 execution 的初始 schema；v11 / v15 / v47 的相关列变更同理。已发布版本一个字都不改，bot 追加新版本 DROP 旧表 / 旧列。

## 五、未决（交给后续搬迁票或大佬）

1. **信封原语的归属**：`credentialEnvelope.ts` 里的 `Kek` / `KekRing` / `sealEnvelope` / `openEnvelope` 等被 `delegationKeyCustody` 依赖，且与业务无关。建议下沉 `packages/shared-kernel`（server 门）；备选是 execution 复制一份。本表标 `split` 但不替搬迁票拍板。
2. **反向引用的下沉清单**：3.2 里 `decimal` / `toolNumbers` / `wireGuards` / `rowCodec` / `context` 属通用原语，倾向下沉 shared-kernel；`taintSource` / `ModelOrigin` / `skillsInContext` 是 claims 字段类型，倾向在 trade-execution 定义、bot 引用。
3. **`apps/bot/src/platform/hlInfo.ts`**：colo Cache API 装饰器 + 权重计量，是部署相关，CLAUDE.md 落点表把它归 `apps/bot`。execution 的写路径同样要读行情，需要自装一份（或抽成两个 Worker 壳共用的包）。本表标 `bot`。
4. **`HlWritePipeline` 的拆法**只到「venue 无关六段 / HL 专属差异点」这一层；具体接口形状（`VenueAdapter`）由「建 `contexts/trade-execution`」那张票定。
5. **headless 桶**：票面取值没有，已按层归并并标注（见「怎么读」）；搬迁时落 `headless/`。
6. **集成测试的拆分**：标 `split` 的 `apps/bot` 集成测（`chat` / `routineAutoTrade` / `routineView` / `routineWebhookTradeGate` / `skillsInContext`）要等 `apps/execution` 的 service binding 夹具落地才能最终拆开，拆法在行内写了方向。

## 六、SIG-87 落地记录（application / infrastructure / venues/hl）

本节记 SIG-87 搬迁时对上表的补充与对「五、未决」的裁决；上表各行的「归属」不改，偏离处以本节为准。

**补列的文件（SIG-136 遗留：HL 读 tool 原料随适配器归 trade-execution）**

| 路径（搬迁前） | 落点 | 说明 |
|---|---|---|
| `contexts/bot/src/domain/calculators/hl/{candleSummary,twapProgress}.ts`（含单测） | `trade-execution/venues/hl/calculators/` | 上表已判 `venues/hl`；`hlRedline.ts` 仍归 `bot`（colo 权重红线，与写无关） |
| `contexts/bot/src/testing/fakeHyperliquid{,Activity,Base}.ts` | `trade-execution/src/testing/`（`/testing` 门） | 上表只列了 `fakeHyperliquid.ts`；后两个是它拆出的预录数据 |
| `contexts/bot/src/application/ownerAccount.ts` | `trade-execution/venues/hl/read/ownerAccount.ts` | 上表未列；HL 账户总览读口，bot 的条件检查经 `/server` 门消费 |
| `contexts/bot/src/application/write/core/runEntryReader.ts`（SIG-80 新增） | 删除 | 并进 bot 的 `runWriteOriginClaims`（`WriteOriginClaimsReader` 的实现） |
| `readNetwork` | 已在 `packages/agent-tooling`（SIG-139） | 无需再搬 |
| `contexts/trade-execution/src/domain/calculators/write/strategyWriteOutcome.ts`（SIG-86） | `trade-execution/venues/hl/calculators/` | HL 写结果 → 实盘写结论的映射，是 HL 专属 |
| 4 个 `hl*Protocol`（SIG-86 暂放 `domain/value-objects/write/`）+ `hl{Modify,Orders,Twap}Protocol` | `trade-execution/venues/hl/protocol/` | domain 不再 import HL 协议（只剩 venue 无关的写意图形状） |

**split 行的拆法（定稿）**

- `HlWritePipeline.ts`：venue 无关六段 → `application/write/core/WritePipeline.ts`（`WritePipeline<I, P, R, D, G>`，`G` = 闸事实类型）；HL 钩子 → `venues/hl/write/core/HlWritePipeline.ts`（`venue = "hl"`、`venueCloidOf` = `hlCloidOf`、`opensPosition` / `verdictOf` = `opensPositionOf` / `gateHlWrite`、`readDayPnl` 读 HL `portfolio`，deps 加 `readers` / `gateway`）。写管线读的 bot 事实改成端口 `WriteOriginClaimsReader`，审批与审计改成端口 `VenueWriteApprovals` / `WriteAuditLog`（`writePorts.ts`），由 bot 实现、组合根注入。
- `botConfig.ts`：`placeOrdersMaxOf` + `placeOrdersMax` 键 → `venues/hl/calculators/placeOrdersMax.ts`（独立的 `looseObject` 解析；bot 的 `ComputerConfigSchema` 不再声明该键）。KV 仍由 apps/bot 读，SIG-88 起 execution 自持。
- `approvals` / `audit_events` 两表的 venue 部分、`ApprovalService` 的 `executeWithinPolicy` / `strategyWrite` / `resumeStrategyWrite`：本票**不拆**，仍在 bot（经端口满足）；随 SIG-88 的审批结算权威一起拆。
- `routines.auto_trade_*` 两列：SIG-91 已移入执行环境的 `te_routine_trade_grants`（bot v9 删列），闸经 `WriteOriginClaimsReader.routineGrant` 读执行环境自己的表。

**未决的裁决**

1. 信封原语：KEK 钥匙圈（`Kek` / `KekRing` / `CredentialKekError` / `parseKek` / `kekMaterial`）下沉 `packages/shared-kernel`（`/server` 门）；信封本身（`sealEnvelope` 等）与模型凭证 / 连接凭据的用途留 bot。
2. 反向引用：tool 协议原语——污染来源词表与判定（`taintSource` 的词表部分）、`toolNumbers`、`untrustedContent` + `webLinks` / `webProtocol`、connector 读外壳 `connectorOutput` 与公共错误 `connectorErrors`、`CONFIRMATION_CARD_GUIDANCE`——下沉 `packages/agent-tooling`（bot 的 tool 与本包的 HL tool 共用；`connectorOutput` / `connectorErrors` 原判 `connectors`，因本包要用而先进 agent-tooling，SIG-143 不再搬它们）。`SkillInContext` / `ModelOrigin` / `RunEntry` 在本包定义、bot 编译期对拍。`RepositoryContext` 各持一份（三行接口）。
3. `apps/bot/src/platform/hlInfo.ts`：不动（SIG-88 再定）。
4. 见上「split 行」。
5. headless 桶：两壳的委托 / 交易策略客户端 API、hook、`activateDelegation` / `delegationOnPhone`、venue 写确认卡读模型（`*ApprovalModel` / `venueWriteCardBase`）本票**不搬**——它们依赖 bot 的线程投影（`proposalModel`）与客户端运行时，`venueWriteCardBase` 还被 bot 的对外写卡共用；随 SIG-89（两壳改连 execution）一起搬。
6. 写管线主缝集成测（`Hl*Pipeline.integration.test.ts` / `*.testnet.test.ts` 与 `hlWriteHarness`）留在 `contexts/bot/src/application/write/`：被测的就是「bot 实现的端口（真审批服务、Run / Routine 事实）+ 本包写管线」的组合；`FakeHl` 与委托服务主缝夹具进本包 `/testing`。
