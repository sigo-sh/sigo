# 合约下单参数类型 Union 化（阶段 1）设计

- 日期：2026-05-08
- 范围：`packages/trade-core` 内部
- 状态：草案，待评审

## 1. 背景与动机

### 1.1 现状梳理

合约下单数据流当前为：

```
IOrderDraft (UI 表单状态)
  → OrderDraft.getOrderParams()
  → OrderParams (flat, ~33 字段，17 个 optional)
  → OrderParamsBuilderV2.build()
  → CreateOrderParamsV2 (业务 + L2 签名 + extraData 混杂)
  → POST /v2/private/order/createOrder
```

涉及类型集中在：

- `packages/trade-core/src/domain/entities/OrderDraft/types.ts`（`IOrderDraft`、`OrderParams`、`OpenTpSlConfig`、`ITwapConfig` 等）
- `packages/trade-core/src/infrastructure/perpetuals/OrderParamsBuilderV2.ts`（`CreateOrderParamsV2`、`TpSlParamsV2`）
- `packages/trade-core/src/infrastructure/perpetuals/HttpOrderRepositoryV2.ts`（`CreateTwapStrategyParams` 等）

`OrderParams` 类型的消费方分布广泛，**远超 `OrderDraft` 与 `OrderParamsBuilderV2` 两点**：

| 位置 | 消费方式 |
|---|---|
| `packages/trade-core/src/application/services/TPSLParamsBuildingService.ts` | 返回 `OrderParams` |
| `packages/trade-core/src/application/use-cases/ReversePositionUseCase.ts` | `as OrderParams` 二次构造 |
| `packages/trade-core/src/application/use-cases/perpetuals/{CreateOrderUseCaseV2,CreateSegmentOrdersUseCaseV2,CreateTwapOrderUseCaseV2}.ts` | `params: OrderParams` 入参 |
| `packages/trade-core/src/domain/services/MarketOrderCalculator.ts` | `buildMarketOrderParams` 等 |
| `packages/trade-core/src/domain/services/OrderFactory.ts` / `OrderExecutionService.ts` | 内部消费 |
| `apps/web/src/modules/perpetuals/hooks/createOrder/handlers/buildOrderParams.ts` | **直接构造** `const orderParams: OrderParams = {...}` |
| `apps/web/src/modules/perpetuals/**`（其他 22 个非测试文件） | 类型签名 / props 类型 |

### 1.2 核心混乱点

1. **缺少 Discriminated Union（最痛根因）**：`OrderParams` 是扁平大对象，所有 order type（限价/市价/条件单/独立 TPSL/TWAP/分段/跟踪止损/反向开仓）字段共存，用 `optional` 表达可选；`type: OrderType` 仅在运行时区分单种。后果：
   - 编译期无法约束"市价单不该有 `triggerPrice`"
   - 新增 order type 改动面在 4-5 处，易漏改
2. **类型宽度逐层放大**：`price` / `size` / `orderValue` 等字段在表单层是 `string`，到 domain / API 层变成 `string | number`；偶有 `lastPrice: number`、`l2Value: string` 局部例外。
3. **业务字段与基础设施字段在 builder 内混杂**：`OrderParamsBuilderV2` 同时拼装业务字段（`price` / `size` / `triggerPrice` / `openTp` / `openSl`）与基础设施字段（`l2Nonce` / `l2Value` / `l2Signature` / `extraDataJson` / `accountId`），每次改 API 契约都需联动改 domain 模型。

### 1.3 验收期望与边界

通过引入 discriminated union 消除根因 1，顺势解决根因 2 的"出口形状不一致"，为根因 3 的解构铺路（独立类抽出留到阶段 2）。

**重要边界声明**：阶段 1 仅在 trade-core 内部交付 `OrderIntent` 类型与 `buildFromIntent` 路径，**UI 层下单实际链路在阶段 1 内仍走旧 `OrderParams` 路径**。新 `OrderIntent` 在阶段 1 没有 production caller（除新增测试）；阶段 1 的价值是建立**未来切换的目标态与编译期约束基础**，而**不是**对 UI 实际下单流程产生立即可见的收益。真正的"UI 切换到 OrderIntent"在阶段 3a。这条边界避免对阶段 1 价值产生过度承诺。

## 2. 目标与非目标

### 2.1 目标

- 在 `trade-core` 内部引入 `OrderIntent` discriminated union，作为下单参数的"业务规范模型"。
- `OrderDraft.toOrderIntent()` 与 `OrderParamsBuilderV2.buildFromIntent(intent, ctx)` / `buildStrategyFromIntent(intent, ctx)` 提供完整的"UI 状态 → API payload"路径。
- exhaustive `switch` + `assertNever`：未来新增 order type 必须在编译期补齐分支。
- 后端 wire format `CreateOrderParamsV2` / `CreateTwapStrategyParams` / 分段订单 payload 不变；`l2Signature` 输入与改动前完全一致。

**显式不在阶段 1 内的目标（推到阶段 2 与 OrderInfraAdapter 抽出一起做）**：

- ❌ 收敛 `string | number`：`OrderIntent` 字段类型在阶段 1 内**继承 `OrderParams` 现状**（`price` / `size` / `value` / `lastPrice` 等保持 `string | number`，`triggerPriceWithType` 同此）。
- ❌ 收敛 `enum | string` 双重表示。

**为什么推迟**：阶段 1 若强行 `String()` 归一化，会让 `OrderIntent` 字段类型与 `OrderParams` 不一致，`buildFromIntent` 在送签前必须反向转回旧路径的类型才能保证 `l2Signature` 字节等价（§5.2 不变量 2）。这种"前转 string、后转回 number"的双向桥既增加复杂度，又掩盖真正的目标（discriminated union 本身）。阶段 1 保持类型继承，让 `toOrderIntent` 是零类型转换的薄形状包装；阶段 2 抽出 `OrderInfraAdapter` 时统一收敛。

### 2.2 非目标

- ❌ 修改 `IOrderDraft` 类型与表单实现。
- ❌ 修改 `apps/web/src/modules/perpetuals/**` 的任何文件（路径 Y 关键边界）。
- ❌ 修改 `CreateOrderParamsV2` wire format 或后端契约。
- ❌ 抽出 `OrderInfraAdapter` 独立类（阶段 2）。
- ❌ `RegularOrderIntent` 内部细分 Limit/Market/Conditional 子 union（阶段 3）。
- ❌ BigNumber 计算路径改造或 `SymbolEntity` 格式化路径调整。
- ❌ 删除旧 `OrderParams` / `getOrderParams()`（阶段 2）。

## 3. 阶段化路标

| 阶段 | 范围 | 单 PR? | 状态 |
|---|---|---|---|
| **阶段 1（本设计）** | trade-core 内引入 `OrderIntent` union 与 `buildFromIntent`；旧路径保留；UI 不动 | 是 | 待评审 |
| 阶段 2 | 抽出 `OrderInfraAdapter`（L2 签名 / extraData / fee 等基础设施字段）；`buildFromIntent` 仅处理业务字段 | 是 | 待规划 |
| 阶段 3a | trade-core 内 use-case / service 层 caller 切到 `OrderIntent`：`CreateOrderUseCaseV2` / `CreateSegmentOrdersUseCaseV2` / `CreateTwapOrderUseCaseV2` / `ReversePositionUseCase` / `TPSLParamsBuildingService` 入参签名改造 | 是 | 待规划 |
| 阶段 3b | UI 层 23 处消费点切到 `OrderIntent`，包括 `buildOrderParams.ts` 直接构造点；删除旧 `OrderParams` / `getOrderParams()` | 可能拆 | 待规划 |
| 阶段 3c | `RegularOrderIntent` 内部细分 Limit / Market / Conditional 子 union；评估 `IOrderDraft` 重构 | 是 | 待规划 |

## 4. 阶段 1 详细设计

### 4.1 Union 边界

仅在 `OrderParams` 等价位置引入 union（命名为 `OrderIntent` 避免冲突）。`IOrderDraft`（UI 表单临时状态）与 `CreateOrderParamsV2`（后端 wire format）不动。

```ts
type OrderIntent =
  | RegularOrderIntent      // 限价 / 市价 / 条件单（可带开仓 TPSL；可反向）
  | TpslOrderIntent         // 独立 TPSL（含仓位 TPSL）
  | TwapOrderIntent         // TWAP 策略
  | SegmentedOrderIntent    // 分段订单
  | TrailingStopOrderIntent // 跟踪止损

// discriminator: kind: 'regular' | 'tpsl' | 'twap' | 'segmented' | 'trailingStop'
```

设计判断：

- 限价 / 市价 / 条件单合并进 `RegularOrderIntent`，内部仍用 `OrderType` 字段区分；阶段 3 再细化。
- 反向开仓不单独成支，作为 `RegularOrderIntent` 的参数组合（`isReverse: true`）。
- 开仓 TPSL（`openTp` / `openSl`）只能出现在 `RegularOrderIntent` 内。

### 4.2 各分支字段

> ⚠️ **阶段 1 类型继承说明**：以下代码示意为可读性而省略 `string | number` 与 `Enum | string` 双重表示。**实际类型一律继承 `OrderParams` 现状**——详见 §4.3 表。例如示意写 `price: string`，实际阶段 1 实现为 `price: string | number`；示意写 `side: OrderSide`，实际为 `side: OrderSide | string`。

```ts
interface BaseOrderIntent {
  kind: 'regular' | 'tpsl' | 'twap' | 'segmented' | 'trailingStop';
  symbol: string;
  contractId: string;
  side: OrderSide;              // 实际类型继承为 OrderSide | string
  reduceOnly: boolean;
  marginMode?: MarginModeCode;  // '0' 全仓 / '1' 逐仓
  lastPrice: string;            // 实际类型继承为 number（OrderParams 原始类型）
}

interface RegularOrderIntent extends BaseOrderIntent {
  kind: 'regular';
  type: OrderType;              // LIMIT | MARKET | STOP_LIMIT | STOP_MARKET | ...
  price: string;
  size: string;
  orderValue?: string;
  orderBasis: OrderBasis;
  timeInForce: TimeInForce;
  maxSellSize: string;
  maxBuySize: string;
  // 条件单字段（type 为 STOP_* 时必填，运行时校验）
  triggerPriceType?: TriggerPriceType;
  triggerPrice?: string;
  triggerPriceWithType?: string;
  // 开仓 TPSL（仅 regular 分支可带）
  openTp?: OpenTpSlIntent;
  openSl?: OpenTpSlIntent;
  isReverse?: boolean;                      // 仅供阶段 3a 接入 ReversePositionUseCase 使用，阶段 1 内无 caller
}

interface TpslOrderIntent extends BaseOrderIntent {
  kind: 'tpsl';
  size: string;
  triggerPrice: string;
  triggerPriceType: TriggerPriceType;
  price?: string;               // 限价 TPSL 才填
  isPositionTpsl?: boolean;
  positionTPSLMode?: PositionTPSLMode;
}

interface TwapOrderIntent extends BaseOrderIntent {
  kind: 'twap';
  size: string;                       // 等价于 ITwapConfig.totalSize
  priceMode: TwapPriceMode;           // 比例 / 价距
  ratio?: string;                     // priceMode === 'ratio' 时使用
  spread?: string;                    // priceMode === 'spread' 时使用
  perOrderSize: string;               // 单笔订单数量
  interval: TwapInterval;             // 下单间隔
  randomOrder: boolean;               // 是否随机
  triggerPriceEnabled: boolean;       // 是否启用拆单触发价
  triggerPrice?: string;              // triggerPriceEnabled === true 时使用
  triggerPriceType?: TriggerPriceType;// 配合 triggerPrice
}

interface SegmentedOrderIntent extends BaseOrderIntent {
  kind: 'segmented';
  size: string;
  segmentOrdersMinPrice: string;
  segmentOrdersMaxPrice: string;
  segmentOrdersCount: string;
  segmentOrdersQuantityMode: SegmentOrdersQuantityMode;
}

interface TrailingStopOrderIntent extends BaseOrderIntent {
  kind: 'trailingStop';
  size: string;
  callbackRate?: string;        // 与 callbackSpread 二选一（运行时校验）
  callbackSpread?: string;
  activationPrice?: string;
  triggerPriceType: TriggerPriceType;
}

interface OpenTpSlIntent {
  side: OrderSide;
  price: string;
  size: string;
  triggerPrice: string;
  triggerPriceType: TriggerPriceType;
}
```

**两类 TPSL 必须区分清楚**（避免歧义）：

- **开仓 TPSL**（`RegularOrderIntent.openTp` / `openSl`）：用户在下普通单时附带的"开仓后自动设置 TPSL"。对应 `IOrderDraft.tpsl` 配置。每个 `OpenTpSlIntent` 是 regular intent 的子结构，不需要 `isPositionTpsl` 字段，`side` 由父 intent 推导（开仓方向反向）。
- **独立 TPSL**（`TpslOrderIntent`）：单独提交的 TPSL 单，包括对已有仓位补 TPSL（`isPositionTpsl: true`，对应仓位 TPSL 模式）和针对未平仓订单补 TPSL。`TpslOrderIntent` 直接继承 `BaseOrderIntent`，自带 `side: OrderSide`。

两者字段差异源于业务 wrap 形式不同（嵌套 vs 顶层），不抽公共基类，避免引入"开仓 TPSL 应该有 isPositionTpsl 吗"这类歧义。

**命名冲突核查**：grep 全 monorepo 确认 `OrderIntent` 与 5 个子类型名当前未被占用（核查时间：2026-05-08）。`ITwapConfig` 完整字段（types.ts:102-121）已 100% 映射到 `TwapOrderIntent`：`priceMode` / `ratio` / `spread` / `totalSize` / `perOrderSize` / `interval` / `randomOrder` / `triggerPriceEnabled` / `triggerPrice`，确认无 startTime / endTime / 其他时间字段。

### 4.3 string / enum 统一规则（**阶段 1 暂不收敛**）

阶段 1 目标聚焦在 discriminated union 本身，**字段类型完全继承 `OrderParams` 现状**，避免引入"前转 string、后转 number"的双向桥（详见 §2.1 显式不在阶段内目标）：

| 字段类别 | 现状 | 阶段 1 内 | 阶段 2 后（OrderInfraAdapter） |
|---|---|---|---|
| `price` / `size` / `value` / 比率 | `string \| number` 混 | **`string \| number` 继承** | `string` 一律 |
| `lastPrice` | `number` | **`number` 继承** | `string`（builder 出口 toNumber） |
| `triggerPriceWithType` | `string \| number` | **`string \| number` 继承** | `string` |
| `OrderBasis` / `TriggerPriceType` / `TimeInForce` / `OrderSide` | `enum \| string` 双重 | **`enum \| string` 继承** | enum 唯一 |
| 布尔标记 | boolean | 不变 | 不变 |

**为什么这样**：

- `toOrderIntent` 内部复用 `getOrderParams` 计算，是"flat → union 形状包装"。如果阶段 1 强行 String/enum 归一化，`buildFromIntent` 在送签前必须反向转回旧路径类型才能保证 `l2Signature` 字节等价（§5.2 不变量 2）。
- 保持类型继承，`toOrderIntent` 零类型转换；`buildFromIntent` 字段类型与 `build` 完全一致；`l2Signature` 不变量自然成立。
- 阶段 2 抽出 `OrderInfraAdapter` 时，由 adapter 集中收敛字段类型，更干净。

### 4.4 转换链改动

```
IOrderDraft (UI, 不动)
   ↓ OrderDraft.toOrderIntent()    ← 新增
OrderIntent = 5 分支 union
   ↓ OrderParamsBuilderV2.buildFromIntent(intent, infraCtx)    ← 新增
   │   switch (intent.kind):
   │     'regular'      → buildRegular(intent, infraCtx)
   │     'tpsl'         → buildTpsl(intent, infraCtx)
   │     'twap'         → buildTwap(intent, infraCtx)
   │     'segmented'    → buildSegmented(intent, infraCtx)
   │     'trailingStop' → buildTrailingStop(intent, infraCtx)
   │   default: assertNever(intent)
CreateOrderParamsV2 / CreateTwapStrategyParams (wire format 不变)
   ↓ HTTP POST
```

实现要点：

1. **`OrderDraft.toOrderIntent()`** 与原 `getOrderParams()` 共存。内部根据 draft 当前状态（`tradeMode` / `orderType` / `tpsl` / `segmentOrders` / `trailingStop` / `twap` 配置）决定 `kind`，构造对应分支。不引入新校验逻辑，沿用现有校验路径。
2. **`OrderParamsBuilderV2.buildFromIntent(intent, infraCtx)`** 与原 `build()` 共存。每个 `buildXxx` 私有方法只处理本分支字段映射；当前混在一起的 L2 签名 / extraData / fee 拼装，提取为同文件私有函数 `buildL2Signature()` / `buildExtraData()`，为阶段 2 抽出独立类做准备，但**阶段 1 不抽独立类**。
3. **`CreateOrderParamsV2`** 与 L2 签名核心逻辑保持现状。
4. **反向开仓（`isReverse`）路径**：`ReversePositionUseCase` 当前路径是"先平仓 + 后开仓"，**不经过** `OrderDraft.toOrderIntent()`，而是在 use-case 内直接 `as OrderParams` 二次构造。阶段 1 暂不动这条路径——`isReverse` 字段保留在 `RegularOrderIntent` 上仅作 schema 完整性，实际产生它的代码在阶段 3a 才会切换。文档不强求阶段 1 解决该路径。

### 4.5 文件清单

#### 新增文件

| 路径 | 内容 |
|---|---|
| `packages/trade-core/src/domain/entities/OrderDraft/OrderIntent.ts` | `OrderIntent` union 与子类型、`assertNever` |
| `packages/trade-core/src/domain/entities/OrderDraft/__tests__/OrderIntent.types.test-d.ts` | 类型层 narrowing 测试（`expectTypeOf`） |
| `packages/trade-core/src/tests/OrderDraft.toOrderIntent.test.ts` | 5 分支 fixture 测试 |
| `packages/trade-core/src/tests/OrderParamsBuilderV2.fromIntent.test.ts` | builder 分发与签名快照测试 |

#### 修改文件（仅 trade-core 内部）

| 路径 | 改动性质 |
|---|---|
| `packages/trade-core/src/domain/entities/OrderDraft/OrderDraft.ts` | 新增 `toOrderIntent(): OrderIntent`；不改 `getOrderParams()` |
| `packages/trade-core/src/domain/entities/OrderDraft/index.ts` | 导出 `OrderIntent` 与子类型 |
| `packages/trade-core/src/index.ts` | barrel re-export `OrderIntent` 等公共类型，供阶段 3a use-case 与 UI 消费 |
| `packages/trade-core/src/infrastructure/perpetuals/OrderParamsBuilderV2.ts` | 新增 `buildFromIntent(intent, ctx)`；按 kind dispatch；提取私有 `buildL2Signature` / `buildExtraData` |

#### 不动的文件（路径 Y 关键边界）

- `apps/web/src/modules/perpetuals/**` 全部不动
- 旧 `OrderParams` 类型 / `getOrderParams()` 方法 / `OrderParamsBuilderV2.build()` 全部保留
- `CreateOrderParamsV2` wire format 不动
- `Eip712SignatureService` L2 签名核心逻辑不动

## 5. 测试与验证

### 5.1 测试覆盖

| 层级 | 新增测试 | 目的 |
|---|---|---|
| `OrderDraft.toOrderIntent()` | **复用** `packages/trade-core/src/tests/OrderDraft.getOrderParams.test.ts` 的 fixture（359 行覆盖完整），跑新方法对每个 `kind` 至少 1 用例 | 验证 kind 正确赋值、字段映射；与旧方法等价 |
| `OrderParamsBuilderV2.buildFromIntent()` | 5 分支独立测试 + exhaustive 编译验证 + 与 `build()` 在等价输入下产出对比（断言满足 §5.2 两条不变量） | 验证分发正确、L2 签名拼装不变 |
| 类型层 | `OrderIntent.types.test-d.ts` | 用 `expectTypeOf` 验证 union narrowing：`if (intent.kind === 'tpsl') intent.openTp` 编译失败 |
| 集成 | 不新增 | wire format 不变，E2E 应零回归 |

### 5.2 关键不变量（回归窗口必查）

不变量拆为两条独立验证目标，避免"字节级一致"承诺过强：

1. **业务字段等价**：用同一 `IOrderDraft` snapshot 跑改动前 `getOrderParams + build` 与改动后 `toOrderIntent + buildFromIntent`，diff `CreateOrderParamsV2` JSON。允许的差异：仅"字符串/数字精度归一化"（如 `"0.1"` vs `0.1`）。**业务字段语义必须一致**。
2. **L2 签名输入完全等价**：`l2Signature` 是哈希输出，对输入字段类型敏感（string vs number 会产生不同哈希）。**送签前的入参必须与旧路径完全等价**——即如果旧路径塞 number、新路径在 intent 层塞 string，必须在 `buildL2Signature()` 内部转回旧形态。建立签名快照测试，断言 5 个分支的 fixture 在新旧路径产出相同 `l2Signature` 字符串。
3. **5 种单种端到端走通**：在测试中分别构造 5 个 union member 的最简 fixture，验证 `buildFromIntent` 不抛错且产出合法 payload 形状。

### 5.3 命令矩阵

```bash
pnpm -F @sigla/trade-core test                                              # 单元 + 集成测试
pnpm -F @sigla/trade-core typecheck                                         # trade-core 类型检查
pnpm check-types                                                            # 全 monorepo 类型检查（证明 UI 层零回归）
pnpm -F @sigla/facts-toolkit run facts check --repo-root .                  # facts schema/anchor
```

## 6. 验收标准

阶段 1 完成需全部满足：

1. `OrderIntent` 5 分支定义完成；`assertNever` exhaustive 检查在 builder dispatch 处生效。
2. `OrderDraft.toOrderIntent()` 5 分支各至少 1 个 fixture 测试通过。
3. `buildFromIntent()` 与 `build()` 在等价输入下满足 §5.2 两条不变量：业务字段语义等价（允许"字符串/数字精度归一化"差异）+ `l2Signature` 字符串完全等价。
4. 类型层测试通过：`if (intent.kind === 'tpsl') intent.openTp` 编译失败；`intent.size` 类型为 `string`。
5. `pnpm -F @sigla/trade-core test` 全绿。
6. `pnpm check-types` 全绿——证明 UI 层零回归。
7. `pnpm -F @sigla/facts-toolkit run facts check --repo-root .` 全绿。
8. PR 描述引用 `fact:orderDraft` / `fact:orderTypes` / `fact:orderSigning` 作为业务依据。

## 7. 风险与缓解

| 风险 | 概率 | 影响 | 缓解 |
|---|---|---|---|
| L2 签名输入字段类型差异（string vs number）导致后端验签失败 | 中 | 高 | 签名输入完全等价（§5.2 不变量 2）+ 签名快照测试 |
| **UI 层 `buildOrderParams.ts` 直接构造 `OrderParams` 绕过 union 收益** | 高 | 中 | 阶段 1 的"编译期约束"对该路径不生效，明确为已知限制；阶段 3b 切换该路径 |
| `RegularOrderIntent` 内 optional 字段过多，未带来足够编译期约束 | 中 | 中 | 阶段 3c 内部子 union 解决；阶段 1 视为可接受 |
| trade-core 同时存在新旧两套路径，新代码误用旧路径 | 中 | 低 | 旧 `getOrderParams` 标 `@deprecated`；阶段 2/3 删除 |
| 新增 order type 时同时改新旧两套，遗忘其一 | 低 | 中 | exhaustive switch 编译期保证新路径不漏；旧路径在阶段 2/3 移除 |
| 阶段 3 工作量被低估（需碰 5 个 use-case 入参 + 23 个 UI 文件 + IOrderDraft 重构） | 中 | 中 | 路标已拆为 3a/3b/3c 三步，每步独立 spec 评估 |

## 8. Fact 依据

实现 PR 必须在响应中引用以下 fact 作为业务依据（`packages/trade-core/CLAUDE.md` 硬性要求）：

- `fact:orderDraft` —— 订单草稿生命周期与字段语义
- `fact:orderTypes` —— 各 order type 的业务定义与有效字段组合
- `fact:orderSigning` —— L2 签名输入与流程

阶段 1 不改公式 / 不变量 / 字段语义，**fact mdx 不需要修改**。

## 9. 后续步骤

1. 本设计经评审通过后，调用 writing-plans skill 进入实现计划阶段。
2. 实现 PR 完成后，启动阶段 2 设计（`OrderInfraAdapter` 抽出）。
