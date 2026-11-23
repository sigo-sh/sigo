# 测试规范

> 工具：Vitest + React Testing Library。测试跑源码（包 `exports` 指向 `src/`），无需先 build。
> 运行：`pnpm --filter @sigla/<ctx> test` 或根 `turbo run test`。

## 0. 为可测试性而设计（写代码时就决定，最重要）

可测试性不是「事后补测试」，是**写代码时把逻辑放对地方**。一段难测的代码，往往测试还没写就已经输了——难测通常意味着耦合差。下笔前先按这几条决定逻辑落点：

| 原则 | 反模式（难测） | 正确落点（易测） | 本仓真实例子 |
| --- | --- | --- | --- |
| **确定性** | 函数体内 `new Date()` / `Math.random()` / 读全局可变态 | 把时间/随机/外部态当**入参**传进来 | `domain/calculators/*` 纯函数 |
| **副作用隔离（纯核/脏壳分离）** | 在组件/hook 里边算业务边发请求边改 DOM | 决策（纯计算）与执行（I/O）分层；三层 React-free 铁律就是为此 | `ui/services/buildLimitCloseVars.ts`（纯构造下单参数）vs repository（发请求） |
| **依赖可替换（注入>抓取）** | 函数体内 `import` 单例直接用 | 依赖经参数/构造注入，测试可塞 fake | `account` 发布 `TradingSigner` 契约，测试注入 fake signer |
| **可观测（暴露结果）** | 只往全局 store `set`、不返回值 | 暴露返回值或可查询状态，能直接断言 | `domain/entities/OrderSession.ts` 把 in-flight 订单建成可查询状态机 |
| **业务派生进 entity/calculator，不在 UI 裸算** | 组件里 `Number(a)*b`、`side==="buy"` 等裸派生 | 有内禀派生的 DTO → 读模型 entity（边界归一化投影）；公式 → calculator | `domain/entities/Position.ts`、`domain/calculators/*` |

> **判据**：能「构造输入 → 调用 → 断言输出」而不需要搭真实环境（网络/DOM/钱包/计时器）= 可测。
> 凡是测它得先 mock 时间、连网络、起渲染、改源码换依赖的，先改设计，别硬写测试。

**落点速查**：纯公式/派生 → `domain/calculators/*`（镜像 HL 公式）；DTO 归一化派生 → `domain/entities/*`；in-flight 状态机 → `OrderSession`（聚合）；构造请求参数/选择器 → `ui/services/*`；跨聚合编排 → `application/*`。这些都是 `pureCore`（domain/application/ui-services/shared-kernel），改它们 `post-edit-test-nudge` 会提醒补 sibling 测试。

## 1. 必须测试的场景

| 场景 | 原因 | 示例 |
| --- | --- | --- |
| 金融计算 | 精度问题影响资金 | PnL / Liquidation / IM / MMR / Funding（`domain/calculators/*`） |
| 复杂业务规则 | 逻辑错误影响交易 | 订单校验、风控、杠杆/保证金策略（`application/*`） |
| 聚合状态机 | 状态错乱出幽灵单 | `OrderSession` 的 reconcile / in-flight 生命周期 |
| 读模型派生 | 派生算错全链路错 | entity 的归一化投影、派生字段 |
| 边界条件 | 容易遗漏 | 空值、极值、NaN（`BigNumber("abc")` 是 NaN 不是 0） |

## 2. 测试文件组织

sibling 紧邻被测文件（仓库两种写法都接受，hook 都识别）：

```
contexts/perps/src/
├── domain/
│   ├── calculators/
│   │   ├── FundingCalculator.ts
│   │   └── FundingCalculator.test.ts        # 同目录 sibling
│   └── order/
│       ├── OrderSession.ts
│       └── OrderSession.test.ts
└── ui/
    └── stores/
        ├── coinFavorites.ts
        └── __tests__/                         # __tests__ 子目录
            └── coinFavorites.test.ts
```

**测试环境按后缀分**（`@sigla/vitest-config` 预设与 `apps/web` 同口径，ADR-0316 §1）：`*.test.ts` 跑 node，`*.test.tsx` 跑 jsdom。`.test.ts` 真要 DOM（`renderHook` / `window` / `document` / `requestAnimationFrame` …）就在文件头加 `// @vitest-environment jsdom`，不改名。node 下缺 DOM 是响亮失败（`ReferenceError: document is not defined`）；被测代码有 `typeof window` 分支时要自查是否静默走了另一条分支。

## 3. 命名

`should [expected behavior] when [condition]`，中文亦可（仓库现存大量中文 `it` 描述）：

```typescript
describe("FundingCalculator", () => {
  it("用 oracle price 计算 funding payment（HL 公式）", () => {});
  it("size 为 0 时返回 0，不抛错", () => {});
});
```

## 4. 纯逻辑测试（最高频、最该写）

纯 calculator / 选择器 / 构造器：给输入断输出，无需任何环境。

```typescript
import { describe, expect, it } from "vitest";
import { buildLimitCloseVars } from "../buildLimitCloseVars";

describe("buildLimitCloseVars", () => {
  it("long 持仓限价平仓 → reduceOnly=true、方向取反", () => {
    const vars = buildLimitCloseVars({ position: longPos, price: "65000", size: "0.5" });
    expect(vars.isBuy).toBe(false);
    expect(vars.reduceOnly).toBe(true);
  });
});
```

> 金融断言用字符串比较，避免浮点：`expect(result.toFixed(2)).toBe("5000.00")`，不要 `toBeCloseTo`。

## 5. 聚合 / 状态机测试

`OrderSession` 这类聚合：喂事件/快照 → 断状态。这是「可观测」原则的回报。

```typescript
it("openOrders 快照对账后出清不在快照里的 in-flight 单（幽灵单）", () => {
  const session = OrderSession.empty();
  session.track(cloidA);
  session.reconcile([/* 快照里只有 B */ orderB]);
  expect(session.inFlight()).not.toContain(cloidA);
});
```

## 6. Hook 测试

```typescript
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

describe("useAccountStream", () => {
  it("coin 变化时重置 state（避免旧数据按新 szDecimals 截断）", () => {
    const { result, rerender } = renderHook(({ coin }) => useAccountStream(coin), {
      initialProps: { coin: "BTC" },
    });
    act(() => rerender({ coin: "ETH" }));
    expect(result.current.positions).toEqual([]);
  });
});
```

## 7. 组件测试原则

```typescript
// ✅ 测用户行为 + 语义化查询（getByRole > getByText > getByTestId）
await userEvent.click(screen.getByRole("button", { name: "提交订单" }));
expect(screen.getByText("订单已提交")).toBeInTheDocument();

// ❌ 测实现细节 / 样式
expect(component.state.isSubmitted).toBe(true);
expect(button).toHaveStyle({ backgroundColor: "red" });
```

## 8. Mock 的边界（mock seam，不 mock 业务）

HL 链路统一走 `@nktkas/hyperliquid` SDK（封装在 `@sigla/shared-kernel/hl-acl`）。**测试 mock 的是 seam（repository / SDK / signer 注入点），不是业务逻辑本身**——业务逻辑应已被抽成纯函数，根本不需要 mock。

```typescript
import { vi } from "vitest";

// ✅ mock 边界 repository（注入点），断业务编排
const repo = { placeOrder: vi.fn().mockResolvedValue({ status: "ok" }) };
// 把 repo 注入被测 service，断它如何调用 repo（而非真连 HL）

afterEach(() => vi.clearAllMocks());
```

> 反模式：在组件测试里 `vi.mock` 一个写满业务规则的模块。若你需要这么做，多半是业务逻辑没从组件里抽出来——回到 §0 改设计。

### 夹具时间对齐真实时钟

被测路径拿「现在 ± 窗口」过滤或过期（24 h 镜像、TTL、保留期、prune）、又跑在真时钟上（workerd 集成测试、DO）时，夹具时间戳**相对 `Date.now()` 生成**：

```typescript
// 基准落在窗口内，最长的跨度（如 6 h 上限）也不出窗
const BASE_MS = Date.now() - 8 * 60 * 60_000;
const at = (minutes: number): string => new Date(BASE_MS + minutes * 60_000).toISOString();
```

写死的 ISO 日期会在窗口过期那天变红（`desktopBackground.integration.test.ts` 2026-11-12 实踩，挡住 pre-push）。只当解码、排序、格式化的输入、不和「现在」比较的日期照常写死。review 时见到集成测试里写死日期，顺调用链确认它不经过 now 窗口。

## 9. Provider Wrapper

依赖 React Query 的 hook/组件，测试用 `retry: false` 的 QueryClient wrapper：

```typescript
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

function createWrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
}
```

## 10. 运行

```bash
pnpm --filter @sigla/perps test       # 单个 context
turbo run test                        # 全仓
pnpm --filter @sigla/perps test -- FundingCalculator   # 匹配文件名
```
