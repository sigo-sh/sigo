# DDD 之实体

> 本文与代码现状对齐：核心读模型实体（`Position` / `Order` / `OrderBook` / `AccountSummary` …）
> 采用**边界归一化投影**，**不是** wrapper（持 raw + getter）。判据见 ADR-0009（下游客户端战术 DDD）。

## 什么是“实体”？

在 DDD 语境下，实体是有唯一身份标识的**业务对象**，主要用来**建模**和封装**业务逻辑**。

用更技术的思维理解就是：**实体** = **数据 (Data)** + **行为 (Behavior)**。

⚠️ 但在本项目（HL 下游客户端）里要再加一句限定：我们的实体绝大多数是**读模型（read model）**——即对 HL 推/拉下来的 DTO 做投影、格式化、派生，**不强制写不变量**（唯一例外是真聚合 `OrderSession`）。复杂的金融公式（PnL / Liquidation / IM / MMR / Funding）**不进实体**，归纯 Calculator（镜像 HL 公式，单一源头）。这是 ADR-0009 的核心约定。

## 为什么要创建实体？

在前端项目中，我们习惯了直接从 API 拿 JSON 数据并在组件或者状态管理里消费，为什么现在要多此一举，把它们封装成‘**实体**’？

1. **建模，表达业务对象：** 对于复杂前端业务，需要在前端进行业务建模，实体是一种很好的建模工具，参与项目的人可以通过实体快速理解项目的核心业务。
2. **承载业务规则：** 随着业务复杂度提升，代码里会充斥越来越多的 utils 函数和散落在组件里的逻辑判断（典型如 `OpenOrdersView` 里裸算 `origSz − sz`、各处重复 `side === "buy"`），实体把这些**派生与规则收口**，不让它们在 Utils / Components / Hooks 里裸奔。
3. **防腐（ACL）：** 我们消费的是 HL 的线格式（`szi` / `entryPx` / `cumFunding.sinceOpen` / snake_case 等）。实体的构造边界是一道防腐层，把 HL 的语言翻译成我们的 ubiquitous language，HL 字段名不外泄。

## 如何创建实体？

用 `Position`（仓位）举例，业界主要有两种经典流派，再加上**本项目实际采用的第三种**。

### 流派 1：数据映射（Data Mapper）—— 原样复制

Java/C# 后端常见：把 DTO 字段**原样**复制到实例属性。

```typescript
class Position {
  constructor(
    public coin: string,
    public signedSize: string,   // 还是字符串，没归一化
    public entryPrice: string,
    // 50 个字段就写 50 行...
  ) {}
}
```

**问题不在「复制」本身**（复制几个 string 是纳秒级，可忽略），而在**只复制不归一化**：金融值还是字符串，下游每次用都要 `new BigNumber()` 并重新做 NaN 守卫，等于把问题推给了调用方。

### 流派 2：包装器（Wrapper / Adapter）—— 持 raw + getter

不复制，直接持有原始 DTO 引用，用 getter 现取现转：

```typescript
class Position {
  constructor(public raw: IPositionRaw) {}
  get signedSize() { return new BigNumber(this.raw.szi); } // ⚠️ 每次访问重新 new
  get entryPrice() { return new BigNumber(this.raw.entryPx); }
}
```

社区常把它捧为「零拷贝、零开销」。**但这个性能神话在金融场景里是假的**，见下文「为什么不用 wrapper」。

### 流派 3：边界归一化投影 —— ✅ 本项目的选择

构造时在**防腐边界一次性归一化**（string → BigNumber、改字段名、NaN/空串/null 守卫定型），存 `readonly` 归一化字段；getter 只做**廉价结构派生**；公式归 Calculator。这就是 `contexts/perps/src/domain/entities/Position.ts` 的真实写法：

```typescript
function safeBN(v: NumericInput): BigNumber {
  if (v === null || v === undefined || v === "") return new BigNumber(0);
  const bn = BigNumber.isBigNumber(v) ? v : new BigNumber(v);
  return bn.isNaN() ? new BigNumber(0) : bn; // ⚠️ BigNumber("abc") 是 NaN，不是 0
}

export class Position {
  readonly coin: string;
  readonly signedSize: BigNumber;     // 构造时归一化一次
  readonly entryPrice: BigNumber;
  readonly liquidationPrice: BigNumber | null; // null 语义定型

  constructor(fields: PositionFields) {
    this.coin = fields.coin;
    this.signedSize = safeBN(fields.signedSize);
    this.entryPrice = safeBN(fields.entryPrice);
    this.liquidationPrice = safeBNNullable(fields.liquidationPrice);
  }

  get isLong(): boolean { return this.signedSize.isGreaterThan(0); } // 廉价结构派生
  get direction(): PositionDirection { /* long/short/flat */ }
  get entryNotional(): BigNumber { return this.absSize.multipliedBy(this.entryPrice); }
}

/** 防腐边界：HL DTO → 我们的语言 */
export function positionFromAccountPosition(raw: AccountPosition): Position {
  return new Position({ coin: raw.coin, signedSize: raw.szi, entryPrice: raw.entryPx, /* ... */ });
}
```

`Order` / `OrderBook` / `AccountSummary` 全部照此模板。

## 为什么不用 wrapper（流派 2）

| 我们的硬约束 | wrapper（持 raw + getter） | 归一化投影（流派 3） |
|---|---|---|
| **金融算术全程 BigNumber** | 「零拷贝」在金融场景失效——真正开销是 `new BigNumber()`（解析），不是字段复制。getter 里现算 → 在 render loop 反复分配，比 eager 更差 | 构造时解析一次，存 `readonly`，render 里随用 |
| **NaN 守卫** | 每个 getter 都要重复守卫，否则 NaN 沿 getter 链传播 | `safeBN` 在边界跑一次，下游不再重复 |
| **ACL（我们是 HL 下游）** | `raw` 是 HL 线格式，离泄漏只差一个 getter | 构造边界翻译成 ubiquitous language，HL 字段名不外泄 |
| **null 语义**（HL 用 `null` 表无强平价等） | 每次 getter 重新判 | 构造时定型成 `BigNumber \| null` |
| **不可变 + React Compiler** | 持 store 活引用 → 引用身份隐患（切币时旧 raw 按新 szDecimals 截断的坑） | `readonly` 快照，组合干净 |

**「零拷贝」只在一种窄场景成立**：实体是个几十字段的大 DTO 的**薄只读视图**，只读其中三五个、且**按原值消费无需归一化**。这时 lazy getter 才省得 touch 没用的字段。但只要涉及金融字段，该归一化的还得归一化——本项目当前的核心实体没有一个落在这个场景里。

## 落地规则

- **照 `Position` 模板**：`safeBN` 边界归一化 + `readonly` 字段 + getter 结构派生 + `xFromDto` mapper（防腐接缝）。
- **格式化留 UI**：实体只出 raw `BigNumber`；`toFixed` / `ROUND_*` / 单位切换等在组件里做（如 `OrderBook.spreadPct` 出 BigNumber，PriceBar 自己 `toFixed(3, ROUND_FLOOR)`）。
- **派生归属**：
  - **内禀派生**（只需实体本体，如 `Order.filledSize` / `OrderBook.spread`）→ 放**实体 getter**。
  - **跨聚合派生**（需 market / account / markPrice 等外部输入，如未实现盈亏 / ROE）→ 放 **application service**（如 `MarginService.viewForPosition` 产出 `PositionMarginView`），不塞进实体。
- **公式不进实体**：PnL / Liquidation / IM / MMR / Funding 归 `domain/calculators/*`（镜像 HL 公式，单一源头）。
- **唯一真聚合是 `OrderSession`**（in-flight 订单生命周期，强制写不变量）；其余实体都是读模型投影，不强制写不变量。

## 「派生归读模型」在 headless 层的落点（ADR-0131）

对 DTO 算业务派生（已成交量 / spread / `side === "buy"` / 估值）**要建 entity**，公式归
`domain/calculators/`，UI 只留格式化——但「建 entity 的时机」同样被 ADR-0131 钉死：**实体在
读边界 / 派生层构造一次，不在 hook / 组件函数体里每次 render 重建**。三条机器闸
（`headless-render-derivation/*`，罩面 `contexts/*/src/headless/**` 非测试）+ 复杂度计数单测
（`*.complexity.test.ts`，见 `docs/agents/test-evidence.md`）把下面这四类**合法落点**之外的位置变红：

1. **React Query 的 `select`**：`queryFn` 只出 DTO，`select` 把 DTO 投影成实体——query data 身份稳定时
   `select` 不重跑，实体构造天然按快照一次（如 `useOutcomeBalances` 的 `select: (fields) => fields.map(f => new OutcomeBalance(f))`）。
2. **store 的派生层**：feed store 在写侧（WS 帧到达 / rAF 合帧）解码成成品读模型，下游 selector 拿到
   的就是实体，render 期零构造（ADR-0129 决策 3 的 `SpotAccountState` 一帧一次解码、`decodeOnce` 按
   wire 快照身份缓存）。
3. **`useMemo`（Compiler 覆盖不到的边界）**：身份稳定时构造一次的依赖型对象（如
   `useMemo(() => new TradingIdentity(session), [session])`、按 `signer` 身份 memo 的 repository）。
4. **模块级单例**：`const repo = new X()` 挂在模块顶层，加载一次（如
   `contexts/leaderboard/src/headless/hooks/useLeaderboard.ts`）。

**这层是 lint 拦不住的边界**（ADR-0131「代价与风险」点名）：把派生搬进一个 `application/` 纯函数再
被 hook 每 render 调一次，闸射不到（`application/` 本身 React-free、纯函数没错，错的是调用点）。
所以计数单测补位：断言**复杂度的阶**（构造次数与市场数无关、解码次数随快照身份不随调用数）——
规则失活或有人绕到 `application/` 时，红的是计数单测而不是 lint。

## 总结

在本项目的架构中，**实体 = 边界归一化后的 raw (readonly) + 结构派生 (getter)**。

我们选 **「边界归一化投影」**，因为它在我们的硬约束（BigNumber 金融算术、ACL 防腐、NaN/null 守卫、不可变 + React Compiler）下，既拿到了 DDD 的逻辑内聚，又把 wrapper 的「零拷贝」性能神话和数据映射的「只复制不归一化」两个坑都规避掉了。

习惯用实体来封装派生与规则，而不是让逻辑在 Utils、Components、Hooks 里裸奔。
