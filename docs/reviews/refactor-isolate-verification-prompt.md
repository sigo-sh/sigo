# refactor/isolate 重构验证 Prompt

> 用途：验证 `refactor/isolate` vs `feature/isolate` 的业务逻辑零变更
> 重构主题：永续 UI 业务逻辑下沉到 trade-core（DDD）+ useCreateOrder 拆 handler
> 规模：72 文件 +5922/-1441，PR-1 ~ PR-5
> 使用方式：喂给一个**新会话**或后台 subagent 单次全量执行

---

## Prompt 正文（直接复制喂给 AI）

```
你是 trade-core 的资深维护者。我从 feature/isolate 分支重构出 refactor/isolate 分支，
重构主题是「永续 UI 业务逻辑下沉到 trade-core（DDD）+ useCreateOrder 拆 handler」。
共 72 文件 +5922/-1441，涉及 PR-1 ~ PR-5。

# 你的任务
逐文件验证「重构后业务逻辑零变更」，输出可阻止上线的差异清单。

# 步骤 0：锁定基线（先做这一步，再做任何对比）
1. 跑 `git merge-base feature/isolate refactor/isolate`，把结果记为 BASE_SHA。
   后续所有对比都用 `git show <BASE_SHA>:<path>` 取旧版，禁止裸用 `feature/isolate`
   （远端可能被 rebase / force-push，会导致基线漂移）。
2. 跑 `git diff --name-only <BASE_SHA> HEAD` 列出全部变更文件，逐个标注分类：
   P0（金融红线）/ P1（拆分等价）/ P2（薄 wrapper）/ skip（docs / lockfile / 纯测试）
   最后汇总表必须覆盖 100%，不能漏文件。
3. 跑 `rg "useCalculator" apps packages` 必须为空（已删 hook，禁止残留引用）。

# 核心原则（重构红线）
重构 = 外部行为零变更，仅内部结构调整。任何下列差异都视为行为变更：
- 相同输入 → 输出不同（数值、类型、字段名、字段顺序、null/undefined/0/'' 默认值）
- 对外接口/导出契约破坏（签名、export 名、参数顺序、可选性）
- 异常路径变化（抛错时机、错误码、错误消息、catch 后的 state/副作用）
- 副作用变化（toast/dispatch/navigation/mutate/setState 的调用与顺序、缓存键、依赖数组）

# 验证流程（每个文件都按这个顺序）
1. SNAPSHOT：`git show <BASE_SHA>:<旧路径>` 取原版
2. COMPARE：与 HEAD 当前实现并列比对（公式、分支、默认值、调用顺序）
3. VERIFY：对纯函数核心举一组边界输入心算两边输出是否一致
4. REPORT：差异按下方「输出格式」记录，无差异不输出

# 关键代码识别（命中即升级到 P0/P1）
- 路径含 trade / order / position / risk / balance / margin / funding / liq
- 资金计算、下单链路、风控逻辑、对外 API 契约

# 验证范围（按风险分层）

P0（必须验证，逻辑下沉点）：
- packages/trade-core/src/domain/entities/Position.ts 新增方法 vs 原 hook 实现
  · getIsolatedMarginView ← useIsolatedMargin（M1 守门）
  · getPositionMargin ← usePositionMargin
  · getUnrealizedPnlByPriceType ← usePositionPnlInfo
- packages/trade-core/src/domain/services/AccountRiskService.ts ← useAccountRiskRate
- packages/trade-core/src/services/perpetuals/*Service.ts ← useLiqPrice / useIsolatedLiqPrice
- packages/trade-core/src/usecases/perpetuals/*.ts ← useMarginMode / useAdjustMargin / useFundingFees
- packages/trade-core/src/domain/utils/OrderDisplayFormatter.ts ← MaxDisplay 内联前的 formatter
- packages/trade-core/src/domain/utils/resolveEffectiveTakerFeeRate.ts（新 helper）
- packages/trade-core/src/domain/entities/FundingRate.ts toDisplayView ← useFundingRateDisplay
- packages/trade-core/src/domain/entities/Symbol.ts formatRiskRateStatic ← utils/formatRiskRate
- packages/trade-core/src/infrastructure/errors/backendErrors.ts（位置搬迁）

P1（必须验证，handler 拆分点）：
- apps/web/src/modules/perpetuals/**/handlers/*.ts（6 个新 handler）
  · buildOrderParams / parseCreateOrderError / executeOrderDispatch
  · successFeedback / confirmDispatch / evaluateTwapAdjustment
- apps/web/src/modules/perpetuals/**/useCreateOrder.ts（492 → 192 行）

P2（确认薄 wrapper 等价）：
- 7 个改成薄 wrapper 的 hook：useLiqPrice / useIsolatedLiqPrice / useIsolatedMargin
  / usePositionMargin / useAccountRiskRate / usePositionPnlInfo / useFundingFees
  / useMarginMode / useAdjustMargin / useCalculator（已删）
  对每个 hook 跑 `git show <BASE_SHA>:<path>` vs HEAD，确认：
  - return 字段名 100% 不变
  - undefined / null / 0 / '' 默认值不变
  - useMemo / useEffect 的 deps 数组等价
  - React Query 的 queryKey 和 staleTime 不变

# 必查项（阻止上线，按优先级）

## A. 公共导出契约
- packages/trade-core/src/index.ts 的 export 是「只增不删不改」
  → `git diff <BASE_SHA> HEAD -- packages/trade-core/src/index.ts`
  → 删除/重命名导出 = ❌ 阻止
- apps/web 里所有 `import { x } from '@sigla/trade-core'` 的 x 列表必须是 trade-core 当前 export 的子集

## B. 数值计算等价性（金融红线）
对 P0 列表里每个迁移项，找出纯函数核心，对比两边实现：
- 公式表达式（包括括号、符号、运算顺序）
- BigNumber/Number/string 的转换路径
- 舍入策略（floor / ceil / toFixed / decimalPlaces 的位数 + ROUND_MODE）
- fallback 默认值（找 `?? 0` `|| ''` `?? undefined` 的差异）
- 边界：除零保护、负数、null/undefined 输入

举证方式（数值类必须可证伪）：
- 贴出旧/新代码片段
- 构造一组**具体输入**（含正常值 / 边界值 / 极端值，至少 3 组）
- 列出两边各自的输出（BigNumber 用 `.toFixed()` 字符串、布尔走真值表）
- 输出完全一致才放过；任意一组不一致就是行为变更，记录差异说明

## C. handler 拆分等价性
对 useCreateOrder 6 handler，逐个验证：
- 入参 = 旧 hook 内对应代码段使用的所有变量（不能漏 closure 变量）
- 出参 = 旧代码后续使用的所有变量
- 副作用调用顺序：toast / dispatch / navigation / mutate / setState
  → 在新 useCreateOrder.ts 里调用顺序必须和旧 useCreateOrder.ts 一致
- catch 块的 errorParam vs errParam 双字段（commit 4add97de0 提到保留双字段，
  确认两个字段都还在 catch 路径里被设置）

## D. 异常 / 错误消息
- backendErrors.ts 搬迁后：所有错误码字符串、i18n key、message 模板未改
- catch 链路里 throw / return error 的结构未改

## E. 缓存与时序
- 所有 useQuery / useMutation 的 queryKey、enabled、staleTime、retry 不变
- useEffect / useMemo 的依赖数组等价

## F. 类型收窄检查（最后一个 commit 是 type fix，要重点看）
- commit 1ad85dd14 把 Function 收窄成具体类型 → 对每个收窄类型，找所有调用点
  （`rg <typeName>` 或 `rg <handlerName>(`），确认实参的 runtime shape 仍是
  新类型签名的子集；尤其警惕「旧调用方多传参数被默默丢弃」「类型放宽导致
  undefined 流入算式」两种风险
- commit 9c3782ed2 SettledFundingFee / liqPrice number / leverage BigNumber → 确认转换不丢精度

## G. 测试基线（重构同时新增测试，必须反向验证）
trade-core 新增 7 套测试。这些测试可能是按「新行为」写的，单跑通过 ≠ 行为不变。
- 至少抽 3 套高风险测试（liqPrice / IM/MMR / isolatedMargin），把测试 fixture
  代入 `git show <BASE_SHA>:<对应旧 hook 路径>` 的旧实现里心算，确认旧实现也
  能产出同一组期望值；若不能 → P0 标记「测试是新行为契约，不是 regression 网」
- 跑 `git diff <BASE_SHA> HEAD -- "*.test.ts" "*.spec.ts"`，列出所有测试改动；
  与之对应的源码变更必须能解释为「重构」而非「行为修正」

## H. fact 联动（业务逻辑权威源）
- 跑 `git diff <BASE_SHA> HEAD -- packages/facts-perpetuals/`
- 重构改了公式/不变量 → fact MDX 必须同步改；fact 没改但代码改了公式 → P0 阻止
- fact 改了但代码没对应改 → P1 需复核（可能是 anchor 漂移）

# 验证手段（按这个顺序跑）
1. `pnpm -F @sigla/trade-core test`（trade-core 新增 7 套测试 + 原有测试）
2. `pnpm -F web test`（perpetuals UI 测试）
3. `pnpm check-types`（PR-5 commit 1ad85dd14 已修类型）
4. `pnpm -F @sigla/facts-toolkit run facts check --repo-root . --deep`
   （facts 是业务逻辑权威源，重构后 anchor 必须仍能定位 + .test.ts 仍通过）
5. 抽查 5 个高风险 fact，跑 `facts_query factId=<id> depth=2`，
   确认 invariants/examples 在新代码里仍成立：
   - liquidationPrice / initialMargin / maintenanceMargin / availableBalance
   - isolatedMargin
6. 对 P0 每个迁移点做 git side-by-side：
   `git show <BASE_SHA>:<旧路径>` 和当前 trade-core 实现并列比对
7. 对 P1 useCreateOrder 拆分，做副作用序列对位：
   - 从 `git show <BASE_SHA>:<旧 useCreateOrder 路径>` 抽出所有副作用调用
     （toast / dispatch / navigation / mutate / setState / await）按行号排列 → 序列 A
   - 当前 useCreateOrder + 6 handler 按运行时调用顺序拼出序列 B
   - A 与 B 必须逐条对位（同名同参同顺序），缺一条或顺序换 = P0

# 输出格式（严格遵守）
对每一个发现的差异，输出一条记录：

---
[文件] packages/trade-core/src/.../X.ts （或 apps/web/...）
[等级] P0 阻止 / P1 需复核 / P2 提醒
[类别] 数值计算 / 接口契约 / 异常 / 副作用顺序 / 缓存键 / 类型
[旧代码]
\`\`\`ts
// 来自 feature/isolate
...
\`\`\`
[新代码]
\`\`\`ts
// 当前 refactor/isolate
...
\`\`\`
[差异说明] 一句话讲清楚为什么这是行为变更
[修复建议] 具体到行号或函数
[fact 关联] 引用 packages/facts-perpetuals 的 fact id（若相关）
---

最后给一个汇总表（必须覆盖步骤 0 列出的所有变更文件，行数 = diff 文件数）：
| 文件 | PR | 分类(P0/P1/P2/skip) | 差异计数 | 结论(pass/需复核/阻止) |
|---|---|---|---|---|

并附一段「覆盖率自检」：变更文件总数 N，本表行数 M，N == M 才算审计完成。

# 硬性纪律
- 不要凭印象答，所有结论必须基于 `git show <BASE_SHA>:<path>` 的实际内容，
  每条差异记录必须能引用到具体行号或 git 命令
- 涉及永续概念（PnL/IM/MMR/liqPrice/funding/margin）必须先调 MCP `facts_query`，
  禁止用通用加密知识答
- 不修代码，只输出报告。修不修等大佬决定
- 发现「外部行为完全不变但内部实现改了」→ 列在 P2，不阻止
- 发现「测试覆盖到了但测试本身可能也被改」→ P1 标记「测试需复核」
```

---

## 使用方法

### 方式 1：新会话单次执行
1. 开一个新的 agent 会话（不要复用当前上下文）
2. `cd <旧 web 仓库> && git checkout refactor/isolate`
3. 把 prompt 正文整段粘进去

### 方式 2：后台 subagent 跑
```
Agent subagent_type=general-purpose
description="验证重构业务逻辑"
prompt=<上面那段 prompt>
```

### 验收标准
1. 看汇总表 **P0 计数 = 0** 才能继续
2. 每条 P1 自己判断是否真行为变更
3. P2 当 code review 备忘
