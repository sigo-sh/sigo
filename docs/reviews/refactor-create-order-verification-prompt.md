# refactor/create-order 重构验证 Prompt

> 用途：验证 `refactor/create-order` vs `feature/perp-v2` 的业务逻辑零变更
> 重构主题：OrderIntent 判别联合（stage 1）+ 双向迁移路径
>   - `OrderDraft.toOrderIntent()` 把 IOrderDraft 投射到 5 分支 OrderIntent union
>   - `OrderParamsBuilderV2.buildFromIntent() / buildStrategyFromIntent()` 从 OrderIntent 构造下单 payload
>   - 与旧路径 `getOrderParams() → builder.build()` **共存**（stage 1 不删旧）
> 规模：11 文件 +2481/-130，全部集中在 `packages/trade-core/`，**未触碰 apps/web**
> 关键不变量：L2 签名字节级等价（新旧路径产出相同 l2Size / nonce / signature）
> 使用方式：喂给一个**新会话**或后台 subagent 单次全量执行

---

## Prompt 正文（直接复制喂给 AI）

```
你是 trade-core 的资深维护者。当前分支 refactor/create-order 基于 feature/perp-v2，
重构主题是「OrderIntent 判别联合（stage 1）+ buildFromIntent/buildStrategyFromIntent
双向迁移路径，与旧 getOrderParams/builder.build 共存」。

变更范围：11 文件 +2481/-130，全部集中在 packages/trade-core/，apps/web 零改动。

# 你的任务
逐文件验证「重构后业务逻辑零变更」（特别是 L2 签名字节级等价），输出可阻止上线的差异清单。
不修代码，只产出报告。

# 步骤 0：锁定基线（先做这一步，再做任何对比）
1. 跑 `git merge-base feature/perp-v2 refactor/create-order`，把结果记为 BASE_SHA。
   预期 BASE_SHA = 062b0f7a908f1be183e8cf5b6dd46677145c3a2b（若不一致以实跑为准）。
   后续所有对比都用 `git show <BASE_SHA>:<path>` 取旧版，禁止裸用 feature/perp-v2
   （远端可能被 rebase / force-push，会导致基线漂移）。
2. 跑 `git diff --name-only <BASE_SHA> HEAD` 列出全部变更文件，逐个标注分类：
   P0（金融红线 / 字节等价 / 共存契约）/ P1（新增构造路径等价）/ P2（测试 / fixture / re-export）/ skip（docs / lockfile）
   汇总表必须覆盖 100%，不能漏文件（预期 11 个，全在 packages/trade-core/）。
3. 跑 `rg "buildFromIntent|toOrderIntent" apps` 必须为空——stage 1 承诺「UI 零接入」。
   若 apps/web 出现引用 = P0 阻止（与共存策略矛盾）。

# 核心原则（重构红线）
重构 = 外部行为零变更。stage 1 共存语义下，特别红线：
- **旧路径产出零漂移**：getOrderParams() / builder.build() 在所有原有测试 fixture 下输出
  必须与 BASE_SHA 完全一致（包括字段名、字段顺序、数值字符串、null/undefined 默认值）
- **L2 签名字节等价**：对同一 IOrderDraft，新旧路径产出的 CreateOrderParamsV2.l2Signature /
  l2Size / l2Nonce / settleTime / l2ExpireTime 必须完全相等（这是阶段 1 的硬不变量，
  由 OrderParamsBuilderV2.fromIntent.test.ts 的 "L2 signature byte equivalence" 套件守护）
- **公共导出只增不删不改**：packages/trade-core/src/index.ts 不允许删除/重命名既有 export
- **OrderIntent kind 互斥**：5 个 kind（regular/tpsl/twap/segmented/trailingStop）由
  resolveIntentKind 派发，不允许有 IOrderDraft 落到 default 分支或被多 kind 同时命中

# 验证范围（按风险分层）

P0（必须验证，阻止上线）：
- packages/trade-core/src/domain/entities/OrderDraft/OrderIntent.ts
  · OrderIntent union 类型字段对 OrderParams / ITwapConfig 是否字段对齐
  · 字段类型是否仍是 string|number / Enum|string（stage 1 承诺继承 OrderParams 现状，
    禁止 string 收敛）—— 收敛会让 toOrderIntent 不再是零类型转换薄包装，破坏字节等价
  · assertNever 是否在所有 buildFromIntent / buildStrategyFromIntent 的 default 分支被调用
- packages/trade-core/src/domain/entities/OrderDraft/OrderDraft.ts
  · toOrderIntent() 的 5 个分支（regular/tpsl/twap/segmented/trailingStop）逐个验证：
    输出字段全集 ⊇ 旧 getOrderParams()/twap config 的字段全集（不丢字段）
  · resolveIntentKind 谓词互斥：把所有 IOrderDraft fixture 喂进去，每个 fixture 落到且仅落到
    一个 kind；特别核 tpsl vs regular(STOP_*/TAKE_PROFIT_*) 的边界，trailingStop vs regular
    的边界，twap vs segmented 的边界
  · validate() 仍调用旧 getOrderParams（CLAUDE.md 标注「stage 1 不标 deprecated」），
    确认 validate 行为零变更
- packages/trade-core/src/infrastructure/perpetuals/OrderParamsBuilderV2.ts
  · build() 旧入口的所有现有分支必须字面等价（diff 限制在新增 buildFromIntent/
    buildStrategyFromIntent 区域；若 build() 内部被改 = P0 列出）
  · buildFromIntent (regular/tpsl/trailingStop) 与 build() 对应路径产出 CreateOrderParamsV2
    时：
      - 字段集相同
      - 数值字符串相同（formatPrice / formatSize / 千分位 / 取整模式必须走 SymbolEntity）
      - settleTime / l2ExpireTime / l2Nonce / l2Size 公式相同
      - l2Signature 字节相等（独立测试用 frozen random sources 验证；本审计要复核测试
        是否 pin 住了 nonce 与时间源，确保是真等价而非偶然相等）
  · buildStrategyFromIntent (twap/segmented) 与 build() twap/segmented 路径产出
    CreateTwapStrategyParams / { childOrders } 时：
      - childOrders 数组长度、每个 child 的 l2Signature 全部字节相等
      - twap interval / randomOrder / triggerPrice 处理与旧路径等价
      - segmented 切分算法（minPrice/maxPrice/count/quantityMode）输出每条 child 字面等价
  · positionTPSLMode 透传链路：commit ec7a260b2 提到「pass positionTPSLMode through
    buildRegularFromIntent for l2Size parity」——确认 toOrderIntent 把 positionTPSLMode
    放进 RegularOrderIntent，buildRegularFromIntent 用它算 l2Size，与旧 build() 一致
- packages/trade-core/src/index.ts
  · 新增 export（OrderIntent / 各分支类型 / assertNever）只增不替换
  · 任何既有 export 名称、类型签名、re-export 路径不变

P1（必须验证）：
- packages/trade-core/src/domain/entities/OrderDraft/index.ts
  · re-export 列表与原 OrderDraft.ts 的 export 完全等价（别只看 OrderDraft 是否还在导出，
    要核每个 named export 都没改名 / 没换 default↔named）
- 新路径独立性：commit 8b374b7b8 标题「buildFromIntent regular branch independent of
  legacy build」——确认 buildFromIntent 不复用 build() 内部状态，纯函数链路；同时仍要
  与 build() 字节等价（独立 ≠ 不等价）

P2（确认即可）：
- packages/trade-core/src/tests/OrderDraft.getOrderParams.test.ts（-130 行：抽公共 fixture）
  · 测试缩减是否仅因 fixture 抽取到 __fixtures__/orderDraftFixtures.ts，断言行为零变更
  · 抽 3 个旧 fixture：在 BASE_SHA 旧 getOrderParams 上心算 → 结果与新测试期望一致
- packages/trade-core/src/tests/OrderDraft.toOrderIntent.test.ts（新增）
- packages/trade-core/src/tests/OrderIntent.types.test.ts（新增）
- packages/trade-core/src/tests/OrderParamsBuilderV2.fromIntent.test.ts（+816 新增）
- packages/trade-core/src/tests/__fixtures__/orderBuilderFixtures.ts（新增）
- packages/trade-core/src/tests/__fixtures__/orderDraftFixtures.ts（新增）

# 必查项（阻止上线，按优先级）

## A. 共存契约
- 旧路径 getOrderParams / builder.build 字面零变更：
  → `git diff <BASE_SHA> HEAD -- packages/trade-core/src/domain/entities/OrderDraft/OrderDraft.ts`
  → `git diff <BASE_SHA> HEAD -- packages/trade-core/src/infrastructure/perpetuals/OrderParamsBuilderV2.ts`
  → 旧函数体里任何字符变化都要列出并解释（缩进 / 注释除外）
- UI 层零接入：`rg "buildFromIntent|toOrderIntent|OrderIntent" apps/web/src` 必须为空
- validate() 仍走旧 getOrderParams 链路，未被切换到新路径

## B. L2 签名字节等价（金融红线 + 阶段 1 硬不变量）
对 5 个 kind 各举 2 组真实 fixture（覆盖正常 + 边界），实际跑：
```
const params = orderDraft.getOrderParams();
const oldOut = builder.build(params, ...);
const intent = orderDraft.toOrderIntent();
const newOut = (intent.kind === "twap" || intent.kind === "segmented")
  ? builder.buildStrategyFromIntent(intent, ...)
  : builder.buildFromIntent(intent, ...);
expect(JSON.stringify(newOut)).toEqual(JSON.stringify(oldOut));
```
关注差异点：
- l2Signature（核心）
- l2Nonce（commit 11dfa0687 用 frozen random sources 测，复核 mock 是否覆盖所有
  随机来源——若有遗漏的 random/Date.now，可能是「碰巧相等」）
- l2Size（commit ec7a260b2 修过 positionTPSLMode 透传，确认所有 fixture 该字段一致）
- settleTime / l2ExpireTime（time source 必须 mock 一致）
- 字段顺序（如果调用方做 JSON.stringify 后做签名，顺序差异 = 签名差异）

## C. resolveIntentKind 互斥与穷尽
- 找到 resolveIntentKind 实现，列出所有判别条件
- 给每个 IOrderDraft 测试 fixture 跑一遍，断言：恰好一个 kind 命中（互斥）
- 列出 IOrderDraft 字段所有可能的取值组合（基于 OrderType / triggerPrice / twap 字段
  / trailingStop 字段 / segment 字段 4 元组），确认无未覆盖象限会落到 assertNever
- commit 99546fd2f 标题「unify resolveIntentKind predicates」—— 复核 unify 前后判别
  谓词集合是否等价（不改变命中语义）

## D. 字段对齐
对每个 OrderIntent 子类型（5 个），列出：
- 该 kind 在 build() 旧路径里实际读了 OrderParams 的哪些字段
- 该 kind 在 OrderIntent 里声明了哪些字段
- 缺一即丢字段，多一不影响但要标注（说明 stage 1 类型策略未漂移）

特别核：
- RegularOrderIntent.openTp / openSl 形状对齐 OpenTpSlConfig（OrderIntent.ts 注释声明）
- TwapOrderIntent 字段对齐 ITwapConfig（types.ts:102-121）
- TrailingStopOrderIntent.size 类型 string|number（commit aa32714b6 删了 String fallback）

## E. 公共导出契约
- `git diff <BASE_SHA> HEAD -- packages/trade-core/src/index.ts`
- 新增条目可接受；删除 / 重命名 / 改类型签名 = ❌ 阻止
- 新增 export（OrderIntent / RegularOrderIntent / TpslOrderIntent / TwapOrderIntent /
  SegmentedOrderIntent / TrailingStopOrderIntent / OpenTpSlIntent / assertNever）的
  类型字段是否与 OrderIntent.ts 声明一致

## F. SymbolEntity 格式化纪律（trade-core/CLAUDE.md 硬性规则）
- 在 buildFromIntent / buildStrategyFromIntent 新代码里，所有价格 / 数量 / 计价币金额
  / PnL 的格式化必须走 SymbolEntity 方法（formatPrice / formatSize / formatQuoteValue
  / formatNotionalValue / formatPnL），不允许裸调 toThousandString /
  toPrecisionString / toTickSizeRoundString
- 不允许写死保证金精度 2，必须用 symbol.quoteCoinPrecision

## G. fact 联动
查 fact 后检查：
- `facts_query factId="orderDraft" depth=2` —— OrderDraft 是新增 toOrderIntent 的载体
- `facts_query factId="orderSigning" depth=2` —— L2 签名是字节等价的核心
- `facts_query factId="orderTypes" depth=2` —— 5 kind 划分对应 OrderType 分类
- `facts_query factId="tpslOrder" depth=2` —— TpslOrderIntent / openTp openSl
- `facts_query factId="trailingStopOrder" depth=2`
- `facts_query factId="orderLifecycle" depth=2` —— 共存 stage 1 是否破坏 lifecycle
- `git diff <BASE_SHA> HEAD -- packages/facts-perpetuals/`
- 若代码改了公式 / 字段含义但 fact MDX 未同步 = P0；fact 改了但代码未改 = P1
- 阶段 1 承诺「行为零变更」→ fact MDX 在本 PR 应基本无业务字段变更（除非补 anchor 引用
  新文件）；若出现公式 / invariant 修改 = P0 复核

## H. 测试基线（重构同时大量新增测试，必须反向验证）
新增 1167 行测试（fromIntent.test.ts + toOrderIntent.test.ts + types.test.ts +
2 个 fixture），独立测试通过 ≠ 行为不变。
- 抽 3 套高风险测试（L2 byte equivalence / tpsl branch / segmented per-child signing），
  把 fixture 代入 BASE_SHA 旧实现心算 → 验证旧实现产出同样结果
- 旧测试 OrderDraft.getOrderParams.test.ts 缩减 130 行，确认是 fixture 抽取而非断言
  弱化：`git diff <BASE_SHA> HEAD -- packages/trade-core/src/tests/OrderDraft.getOrderParams.test.ts`
  里删除的行必须能在 toOrderIntent.test.ts / fromIntent.test.ts / orderDraftFixtures.ts
  找到等价覆盖

# 验证手段（按这个顺序跑）
1. `pnpm -F @sigla/trade-core test`（旧 getOrderParams / 新 toOrderIntent / 新 fromIntent
   / OrderIntent.types 全套）—— 必须全绿
2. `pnpm check-types` —— 5 个分支的字段类型策略生效后类型推导正确
3. `pnpm -F @sigla/facts-toolkit run facts check --repo-root . --deep`
   —— 重构若动了 fact MDX 必须 anchor 不漂、examples 仍通过
4. 对 P0 每个迁移点做 git side-by-side：
   `git show <BASE_SHA>:<path>` vs HEAD 当前实现并列比对
5. 对 L2 签名等价做证伪尝试：
   - 构造 5 kind 各 2 组 fixture（共 10 组）
   - 逐组跑「老路径 vs 新路径」，比对 l2Signature / l2Size / l2Nonce / settleTime
   - 任何一组不字节相等 = P0 阻止
6. 跑 `rg "buildFromIntent|toOrderIntent|OrderIntent" apps/web/src` 必须为空

# 输出格式（严格遵守）
对每一个发现的差异，输出一条记录：

---
[文件] packages/trade-core/src/.../X.ts
[等级] P0 阻止 / P1 需复核 / P2 提醒
[类别] 共存契约 / L2 字节等价 / kind 互斥 / 字段对齐 / 导出契约 / 格式化纪律 / fact 联动 / 测试覆盖
[旧代码]
\`\`\`ts
// 来自 BASE_SHA
...
\`\`\`
[新代码]
\`\`\`ts
// 当前 refactor/create-order
...
\`\`\`
[差异说明] 一句话讲清楚为什么这是行为变更
[修复建议] 具体到行号或函数
[fact 关联] 引用 packages/facts-perpetuals 的 fact id（若相关）
---

最后给一个汇总表（必须覆盖步骤 0 列出的所有变更文件，行数 = diff 文件数）：
| 文件 | 分类(P0/P1/P2/skip) | 差异计数 | 结论(pass/需复核/阻止) |
|---|---|---|---|

并附一段「覆盖率自检」：变更文件总数 N，本表行数 M，N == M 才算审计完成（预期 N=11）。

并附一份「L2 字节等价矩阵」：
| kind | fixture | l2Signature 相等 | l2Size 相等 | l2Nonce 相等 | settleTime 相等 |
|---|---|---|---|---|---|
| regular | basic limit | … | … | … | … |
| regular | stop with openTp/openSl | … | … | … | … |
| tpsl | position tpsl | … | … | … | … |
| tpsl | order tpsl | … | … | … | … |
| twap | ratio mode | … | … | … | … |
| twap | spread mode + trigger | … | … | … | … |
| segmented | uniform | … | … | … | … |
| segmented | weighted | … | … | … | … |
| trailingStop | callbackRate | … | … | … | … |
| trailingStop | callbackSpread + activation | … | … | … | … |

# 硬性纪律
- 不要凭印象答，所有结论必须基于 `git show <BASE_SHA>:<path>` 的实际内容，
  每条差异记录必须能引用到具体行号或 git 命令
- 涉及永续概念（OrderType / TPSL / TWAP / segmented / trailingStop / L2 signing）
  必须先调 MCP `facts_query`，禁止用通用加密知识答
- 不修代码，只输出报告。修不修等大佬决定
- 「外部行为完全不变但内部实现改了」→ 列在 P2，不阻止
- 「测试覆盖到了但测试本身可能也被改」→ P1 标记「测试需复核」
- 阶段 1 共存策略硬性承诺：UI 层零变更 → apps/web 出现新路径引用 = P0
- 阶段 1 共存策略硬性承诺：旧路径字面零变更 → build() / getOrderParams() 内部字符
  变化（除注释 / 空白）= P0
```

---

## 使用方法

### 方式 1：新会话单次执行
1. 开一个新的 agent 会话（不要复用当前上下文）
2. `cd <旧 web 仓库> && git checkout refactor/create-order`
3. 把 prompt 正文整段粘进去

### 方式 2：后台 subagent 跑
```
Agent subagent_type=general-purpose
description="验证 create-order 重构"
prompt=<上面那段 prompt>
```

### 验收标准
1. 看汇总表 **P0 计数 = 0** 才能继续
2. **L2 字节等价矩阵 10 行全部 ✅** 才算 stage 1 不变量守住
3. 每条 P1 自己判断是否真行为变更
4. P2 当 code review 备忘
