# PR 10 — S8a: `/trade/{COIN}-USDC` URL + UniverseService 接 React Query 执行计划

> **给代理工作者**：必须调用的子 skill：`subagent-driven-development`（推荐）或 `executing-plans` 来逐任务实现。所有步骤使用复选框（`- [ ]`）追踪。

**目标**：在 `apps/web/` 落新 trade URL `/zh-CN/trade/{COIN}-USDC` + 接 D2 `UniverseService` 为 React Query 数据源，提供最小可用的 perp 市场选择骨架；老 `/perpetuals/:symbol` 路由与 `Trade.tsx` 同步删除，**不留** 301 redirect 兼容层。

**架构**：在 `modules/perpetuals/` 下新增 `pages/TradePage.tsx` + `hooks/useUniverse.ts` + `hooks/usePerpMarket.ts` + `components/SymbolList.tsx` + `utils/tradePairUrl.ts`。`useUniverse` 通过 `useTradeCore()` 取 `UniverseService`，包 `useQuery({ queryKey: ['universe', network] })`。Pair 解析严格 `{COIN}-USDC` 格式，非法 pair / 不在 universe 内的 coin → `<Navigate>` 到默认 `ETH-USDC`。

**技术栈**：React 19 / React Router 7 / @tanstack/react-query / @sigla/trade-core (D2 `UniverseService` + `PerpMarket`)

**进度**：见 `progress.md` ｜ **决策**：见 `decisions.md` ｜ **跨 session 交接**：见 `handoff.md`（按需建）

---

## 范围

- ✅ 包含：
  - 新增 `/zh-CN/trade/:pair` 路由 + 新 `TradePage`（极简骨架：左侧 SymbolList + 右侧占位）
  - `useUniverse()` hook：`useQuery` 包 `UniverseService.load()`；key 含 `network`；staleTime 5 min；gcTime Infinity
  - `usePerpMarket(coin)` hook：从 `useUniverse` 结果中查 `PerpMarket`
  - `SymbolList` 组件：渲染 `market.displayName` 列表，点击 `useNavigate('/trade/' + coin + '-USDC')`
  - Pair 解析工具 `parsePair / buildPairUrl`（严格 `{COIN}-USDC` 格式校验）
  - 默认落地 + Header trade 入口切到 `/zh-CN/trade/ETH-USDC`
  - **删** 老路由 `/perpetuals/:symbol` + `/perpetuals` 兜底 + `pages/Trade.tsx` + 常量 `DEFAULT_PERPETUALS_SYMBOL`（最大化清理见 D-001）
- ❌ 不包含：
  - 行情订阅（orderbook / trades / candles / allMids）→ PR 11 (S8b)
  - 下单链路（CreateOrder / OrderDraft / PreSubmitValidator）→ PR 12 (S8c)
  - 老 `stores/perpetuals/symbol.ts` / `user.ts` 结构性洗牌（依赖太广，留 S8b/c）；本 PR 仅切常量 import 不改 store 内部
  - 老旧架构时代 hooks（`useOrderbookSubscription` 等）的删除——orphan 后随 S8b 自然消亡
  - 老旧架构时代 components（`Chart` / `ViewHeader` / `CreateOrderPanel` 等）的删除——PRD §S8 明确「大部分保留」
  - PRD §non-goal：**旧 URL `/perpetuals/ETHUSDC` → `/trade/ETH-USDC` 的 301 redirect 不做**
  - Universe 切网络的细粒度失效（PR 9 `qc.clear()+reload()` 兜底，已够用）
  - Symbol 收藏夹 / 搜索 / 排序（用 SymbolList 的最简列表即可，S8b 接行情后再扩）

## 前置条件

- [ ] 已在 hyperliquid-rewrite 分支（已是）
- [ ] PR 6/7/8/9 已 commit 落地（已是；本地 4 commits 未 push）
- [ ] 已阅读：
  - PRD §S8 (`docs/prd/perpetuals/hyperliquid-builder-migration.md:463-465`) + §D2 (line 181-200) + §Out-of-scope (line 536)
  - D2 实现：`packages/trade-core/src/domain/services/UniverseService.ts` + `domain/entities/PerpMarket.ts`
  - 模块规范：`apps/web/src/modules/perpetuals/CLAUDE.md` + `packages/trade-core/CLAUDE.md`

---

## 文件结构总览

| 路径 | 动作 | 职责 |
|---|---|---|
| `apps/web/src/modules/perpetuals/utils/tradePairUrl.ts` | **新** | `parsePair("ETH-USDC") → "ETH"`、`buildPairUrl("ETH") → "/trade/ETH-USDC"`、`DEFAULT_TRADE_COIN = "ETH"` |
| `apps/web/src/modules/perpetuals/utils/__tests__/tradePairUrl.test.ts` | **新** | parse/build/invalid 单元测试 |
| `apps/web/src/modules/perpetuals/hooks/useUniverse.ts` | **新** | `useQuery` 包 `UniverseService.load()`；返回 `{ markets: PerpMarket[], byCoin: Map }` |
| `apps/web/src/modules/perpetuals/hooks/usePerpMarket.ts` | **新** | 给定 coin，从 `useUniverse` 派生 `PerpMarket \| undefined` |
| `apps/web/src/modules/perpetuals/hooks/__tests__/useUniverse.test.tsx` | **新** | RTL renderHook + fake handle；测 success / loading / 多 network 独立缓存 |
| `apps/web/src/modules/perpetuals/components/SymbolList.tsx` | **新** | 列 PerpMarket.displayName；点击 useNavigate；当前 coin 高亮 |
| `apps/web/src/modules/perpetuals/pages/TradePage.tsx` | **新** | 极简骨架：useParams → parsePair → 不合法/未在 universe → Navigate；显示 SymbolList + 当前 market 信息 + 「即将接入行情/下单」占位 |
| `apps/web/src/modules/perpetuals/__tests__/TradePage.test.tsx` | **新** | 渲染列表 / 点击切 URL / 非法 pair redirect / coin ∉ universe redirect / loop guard |
| `apps/web/src/routes/routes.tsx` | 改 | **删** `perpetuals/:symbol` + `perpetuals` 兜底；**新增** `trade/:pair`；首屏 + 通配 redirect 改 `trade/ETH-USDC` |
| `apps/web/src/modules/layout/components/Header.tsx` | 改 | trade 入口链接换 `buildPairUrl(DEFAULT_TRADE_COIN)`，去掉 `DEFAULT_PERPETUALS_SYMBOL` 引用 |
| `apps/web/src/modules/perpetuals/pages/Trade.tsx` | **删** | 老旧架构时代页面，整文件删除 |
| `apps/web/src/constants/perpetuals.ts` | 改 | 删除 `DEFAULT_PERPETUALS_SYMBOL` 常量；保留辅助函数（若仍被引用）但改为接受参数显式默认 |
| `apps/web/src/stores/perpetuals/symbol.ts` + `user.ts` | 改（最小） | 把 `DEFAULT_PERPETUALS_SYMBOL` import 换成内联字面量 `"ETHUSDC"` + `// TODO PR 11: 改用 PerpMarket coin` 注释；不动 store 内部逻辑 |

> 实际改动以任务 6.1 / 6.2 grep 结果定。

---

## 任务

### 任务 1：Pair URL 工具 + 单元测试（TDD）

**文件**：
- 创建：`apps/web/src/modules/perpetuals/utils/tradePairUrl.ts`
- 创建：`apps/web/src/modules/perpetuals/utils/__tests__/tradePairUrl.test.ts`

**API 设计**：
```ts
export const QUOTE = "USDC" as const;
export const DEFAULT_TRADE_COIN = "ETH";

/** "ETH-USDC" → "ETH"；非法返回 null。规则：单连字符；后段严格 === "USDC"；前段 1+ 字符且全大写字母/数字。 */
export function parsePair(pair: string | undefined | null): string | null;

/** coin → "/trade/ETH-USDC"（无 locale prefix，配合 useNavigate 自动加 locale） */
export function buildPairUrl(coin: string): string;

/** 默认 fallback pair：`/trade/ETH-USDC` */
export const DEFAULT_TRADE_PAIR_URL: string;
```

- [ ] **步骤 1.1**：先写测试

```ts
// __tests__/tradePairUrl.test.ts
import { describe, it, expect } from "vitest";
import { parsePair, buildPairUrl, DEFAULT_TRADE_COIN, DEFAULT_TRADE_PAIR_URL } from "../tradePairUrl";

describe("parsePair", () => {
  it("解析合法 pair", () => {
    expect(parsePair("ETH-USDC")).toBe("ETH");
    expect(parsePair("BTC-USDC")).toBe("BTC");
    expect(parsePair("HYPE-USDC")).toBe("HYPE");
    expect(parsePair("1000PEPE-USDC")).toBe("1000PEPE"); // HL 有 1000-prefix coin
  });

  it("拒绝非法 pair", () => {
    expect(parsePair(undefined)).toBeNull();
    expect(parsePair(null)).toBeNull();
    expect(parsePair("")).toBeNull();
    expect(parsePair("ETH")).toBeNull();           // 缺 quote
    expect(parsePair("ETHUSDC")).toBeNull();        // 缺连字符
    expect(parsePair("ETH-USDT")).toBeNull();       // 非 USDC
    expect(parsePair("ETH-USDC-EXTRA")).toBeNull();
    expect(parsePair("eth-USDC")).toBeNull();       // 小写（HL coin 全大写）
    expect(parsePair("kPEPE-USDC")).toBeNull();     // 小写 k 前缀也拒绝（HL spot 才有 k-prefix）
    expect(parsePair("ETH:USDC")).toBeNull();       // HIP-3 形态
  });
});

describe("buildPairUrl", () => {
  it("生成无 locale 前缀的 trade URL", () => {
    expect(buildPairUrl("ETH")).toBe("/trade/ETH-USDC");
    expect(buildPairUrl("1000PEPE")).toBe("/trade/1000PEPE-USDC");
  });
});

describe("常量", () => {
  it("默认值正确", () => {
    expect(DEFAULT_TRADE_COIN).toBe("ETH");
    expect(DEFAULT_TRADE_PAIR_URL).toBe("/trade/ETH-USDC");
  });
});
```

- [ ] **步骤 1.2**：运行测试确认 FAIL
  - `pnpm -F web exec vitest run apps/web/src/modules/perpetuals/utils/__tests__/tradePairUrl.test.ts`

- [ ] **步骤 1.3**：实现 `tradePairUrl.ts`

```ts
/**
 * PR 10 S8a — Trade pair URL helpers。
 *
 * URL 形式：`/trade/{COIN}-USDC`（无 locale prefix，由 useNavigate 自动加）
 * 主键：`coin`（HL universe 升级稳定，HIP-3 / delist 不漂）
 * Quote：v1 仅 USDC（PRD §Out-of-scope: aligned quote tokens 不支持）
 */

export const QUOTE = "USDC" as const;
export const DEFAULT_TRADE_COIN = "ETH";

/** 合法 coin 字符：大写字母 + 数字（兼容 HL `1000PEPE` / `HYPE` 等） */
const COIN_REGEX = /^[A-Z0-9]+$/;

/** "ETH-USDC" → "ETH"；非法（缺分隔 / 非 USDC quote / 小写 / 多余段） → null */
export function parsePair(pair: string | undefined | null): string | null {
  if (!pair) return null;
  const parts = pair.split("-");
  if (parts.length !== 2) return null;
  const [coin, quote] = parts;
  if (quote !== QUOTE) return null;
  if (!coin || !COIN_REGEX.test(coin)) return null;
  return coin;
}

/** coin → "/trade/{COIN}-USDC"（不带 locale；caller 用 useNavigate 自动补 locale）。 */
export function buildPairUrl(coin: string): string {
  return `/trade/${coin}-${QUOTE}`;
}

export const DEFAULT_TRADE_PAIR_URL = buildPairUrl(DEFAULT_TRADE_COIN);
```

- [ ] **步骤 1.4**：运行测试确认 PASS
- [ ] **步骤 1.5**：提交

```bash
git add apps/web/src/modules/perpetuals/utils/tradePairUrl.ts \
        apps/web/src/modules/perpetuals/utils/__tests__/tradePairUrl.test.ts
git commit -m "feat(phase-3/pr-10): S8a tradePairUrl helpers + tests"
```

---

### 任务 2：`useUniverse` hook + 测试（TDD）

**文件**：
- 创建：`apps/web/src/modules/perpetuals/hooks/useUniverse.ts`
- 创建：`apps/web/src/modules/perpetuals/hooks/__tests__/useUniverse.test.tsx`

**API 设计**：
```ts
export interface UseUniverseResult {
  markets: PerpMarket[];           // 按 coin asc 排序
  byCoin: Map<string, PerpMarket>; // 直接复用 service 返回
  isLoading: boolean;
  error: unknown;
}
export function useUniverse(): UseUniverseResult;
```

**关键决策**：
- `queryKey = ["universe", network]`（network = `"mainnet" | "testnet"`）
- `queryFn = () => universe.load()`（service 内部已做 isDelisted / HIP-3 过滤 + F1 mid key 过滤）
- `staleTime: 5 * 60 * 1000`（PRD §D2 line 187）
- `gcTime: Infinity`（避免 router 切换重拉）
- `retry: 2`
- 派生 markets 数组用 `useMemo`：React Compiler 不能自动 memo 「派生计算 + 稳定 ref 触发」，coding-standards §性能优化第 1 条允许手动 memo

- [ ] **步骤 2.1**：先写测试

```tsx
// __tests__/useUniverse.test.tsx
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";

import { PerpMarket, UniverseService } from "@sigla/trade-core";

import { TradeCoreContext, type TradeCoreHandle } from "@/modules/wallet";

import { useUniverse } from "../useUniverse";

function makeMarket(coin: string, idx: number): PerpMarket {
  return new PerpMarket({
    coin, assetIndex: idx, szDecimals: 4, maxLeverage: 50,
    onlyIsolated: false, isDelisted: false,
  });
}

function fakeUniverse(markets: PerpMarket[]): UniverseService {
  const map = new Map(markets.map((m) => [m.coin, m]));
  return {
    load: vi.fn(async () => map),
    refresh: vi.fn(async () => map),
    get: (c: string) => map.get(c),
    getAll: () => [...map.values()],
  } as unknown as UniverseService;
}

function makeHandle(universe: UniverseService, network: "mainnet" | "testnet" = "mainnet"): TradeCoreHandle {
  return {
    universe,
    network: { getCurrentNetwork: () => network } as TradeCoreHandle["network"],
    client: {} as TradeCoreHandle["client"],
    onboarding: {} as TradeCoreHandle["onboarding"],
  };
}

function wrap(handle: TradeCoreHandle, qc: QueryClient) {
  return ({ children }: { children: React.ReactNode }) => (
    <TradeCoreContext.Provider value={handle}>
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    </TradeCoreContext.Provider>
  );
}

function makeQc(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: 0 } },
  });
}

describe("useUniverse", () => {
  it("加载成功后返回 markets 按 coin 排序", async () => {
    const universe = fakeUniverse([makeMarket("ETH", 0), makeMarket("BTC", 1), makeMarket("HYPE", 2)]);
    const handle = makeHandle(universe);
    const { result } = renderHook(() => useUniverse(), { wrapper: wrap(handle, makeQc()) });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.markets.map((m) => m.coin)).toEqual(["BTC", "ETH", "HYPE"]);
    expect(result.current.byCoin.size).toBe(3);
  });

  it("初次渲染处于 loading", () => {
    const universe = fakeUniverse([makeMarket("ETH", 0)]);
    const handle = makeHandle(universe);
    const { result } = renderHook(() => useUniverse(), { wrapper: wrap(handle, makeQc()) });
    expect(result.current.isLoading).toBe(true);
    expect(result.current.markets).toEqual([]);
  });

  it("不同 network 走独立缓存（mainnet vs testnet 不串扰）", async () => {
    const universeA = fakeUniverse([makeMarket("ETH", 0)]);
    const universeB = fakeUniverse([makeMarket("BTC", 1)]);
    const qc = makeQc();

    const { result: rA } = renderHook(() => useUniverse(), {
      wrapper: wrap(makeHandle(universeA, "mainnet"), qc),
    });
    await waitFor(() => expect(rA.current.markets[0]?.coin).toBe("ETH"));

    const { result: rB } = renderHook(() => useUniverse(), {
      wrapper: wrap(makeHandle(universeB, "testnet"), qc),
    });
    await waitFor(() => expect(rB.current.markets[0]?.coin).toBe("BTC"));
  });
});
```

- [ ] **步骤 2.2**：运行测试确认 FAIL

- [ ] **步骤 2.3**：实现 `useUniverse.ts`

```ts
/**
 * PR 10 S8a — 加载 HL universe 并按 coin 排序，供 SymbolList / TradePage 消费。
 *
 * - queryKey 含 network，切换网络自然走独立缓存
 * - staleTime 5min（PRD §D2 refresh 周期），gcTime Infinity
 * - 不接 allMids 推送（S8b 才接 SubscriptionRepository）
 */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";

import type { PerpMarket } from "@sigla/trade-core";

import { useTradeCore } from "@/modules/wallet";

export interface UseUniverseResult {
  markets: PerpMarket[];
  byCoin: Map<string, PerpMarket>;
  isLoading: boolean;
  error: unknown;
}

const EMPTY_BY_COIN: Map<string, PerpMarket> = new Map();

export function useUniverse(): UseUniverseResult {
  const { universe, network } = useTradeCore();
  const net = network.getCurrentNetwork();

  const query = useQuery({
    queryKey: ["universe", net],
    queryFn: () => universe.load(),
    staleTime: 5 * 60 * 1000,
    gcTime: Infinity,
    retry: 2,
  });

  const markets = useMemo<PerpMarket[]>(() => {
    if (!query.data) return [];
    return [...query.data.values()].sort((a, b) => a.coin.localeCompare(b.coin));
  }, [query.data]);

  return {
    markets,
    byCoin: query.data ?? EMPTY_BY_COIN,
    isLoading: query.isLoading,
    error: query.error,
  };
}
```

- [ ] **步骤 2.4**：运行测试确认 PASS
- [ ] **步骤 2.5**：提交

```bash
git add apps/web/src/modules/perpetuals/hooks/useUniverse.ts \
        apps/web/src/modules/perpetuals/hooks/__tests__/useUniverse.test.tsx
git commit -m "feat(phase-3/pr-10): S8a useUniverse hook — RQ-backed UniverseService"
```

---

### 任务 3：`usePerpMarket(coin)` 派生 hook

**文件**：
- 创建：`apps/web/src/modules/perpetuals/hooks/usePerpMarket.ts`

```ts
/**
 * PR 10 S8a — 根据 coin 查询 PerpMarket；未加载或 coin ∉ universe 返回 undefined。
 * 不独立缓存——useUniverse 的 RQ 结果是单一数据源。
 */
import type { PerpMarket } from "@sigla/trade-core";

import { useUniverse } from "./useUniverse";

export function usePerpMarket(coin: string | undefined | null): PerpMarket | undefined {
  const { byCoin } = useUniverse();
  if (!coin) return undefined;
  return byCoin.get(coin);
}
```

- [ ] **步骤 3.1**：写文件
- [ ] **步骤 3.2**：提交

```bash
git add apps/web/src/modules/perpetuals/hooks/usePerpMarket.ts
git commit -m "feat(phase-3/pr-10): S8a usePerpMarket derived hook"
```

---

### 任务 4：`SymbolList` 组件

**文件**：
- 创建：`apps/web/src/modules/perpetuals/components/SymbolList.tsx`

```tsx
/**
 * PR 10 S8a — Symbol 选择列表（极简版）。
 *
 * 渲染 useUniverse 的 markets，点击切换 URL。
 * 不含搜索 / 收藏 / 排序 / 行情列——S8b 接订阅后再扩。
 */
import type { PerpMarket } from "@sigla/trade-core";

import { useNavigate } from "@/hooks/useNavigate";

import { useUniverse } from "../hooks/useUniverse";
import { buildPairUrl } from "../utils/tradePairUrl";

interface SymbolListProps {
  currentCoin: string | null;
}

export function SymbolList({ currentCoin }: SymbolListProps) {
  const { markets, isLoading } = useUniverse();
  const navigate = useNavigate();

  if (isLoading) {
    return <div className="p-4 text-sm text-muted-foreground">Loading markets…</div>;
  }
  if (markets.length === 0) {
    return <div className="p-4 text-sm text-muted-foreground">No markets available.</div>;
  }

  return (
    <ul className="flex flex-col">
      {markets.map((m) => (
        <SymbolRow
          key={m.coin}
          market={m}
          active={m.coin === currentCoin}
          onSelect={() => navigate(buildPairUrl(m.coin))}
        />
      ))}
    </ul>
  );
}

interface SymbolRowProps {
  market: PerpMarket;
  active: boolean;
  onSelect: () => void;
}

function SymbolRow({ market, active, onSelect }: SymbolRowProps) {
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        aria-current={active ? "page" : undefined}
        className={`flex w-full items-center justify-between px-4 py-2 text-left text-sm hover:bg-accent ${
          active ? "bg-accent font-medium" : ""
        }`}
      >
        <span>{market.displayName}</span>
        <span className="text-xs text-muted-foreground">{market.maxLeverage}x</span>
      </button>
    </li>
  );
}
```

- [ ] **步骤 4.1**：写文件
- [ ] **步骤 4.2**：提交

```bash
git add apps/web/src/modules/perpetuals/components/SymbolList.tsx
git commit -m "feat(phase-3/pr-10): S8a SymbolList component"
```

---

### 任务 5：`TradePage` 页面 + 测试

**文件**：
- 创建：`apps/web/src/modules/perpetuals/pages/TradePage.tsx`
- 创建：`apps/web/src/modules/perpetuals/__tests__/TradePage.test.tsx`

**核心规则**：
1. universe loading 中**不**做 redirect 判断（避免合法 URL 在 universe 还没回来时被误判 invalid）
2. universe 加载完后：parsePair === null 或 coin ∉ byCoin → `<Navigate to=DEFAULT_TRADE_PAIR_URL replace />`
3. Loop guard：当前 pair 已经是 default 还不在 universe → 显示 not-found 文字而非死循环 redirect
4. 渲染：左 SymbolList，右当前 market displayName + maxLeverage + szDecimals + 占位说明

- [ ] **步骤 5.1**：先写测试

```tsx
// __tests__/TradePage.test.tsx
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";

import { PerpMarket, UniverseService } from "@sigla/trade-core";

import { TradeCoreContext, type TradeCoreHandle } from "@/modules/wallet";

import TradePage from "../pages/TradePage";

function makeMarket(coin: string, idx: number) {
  return new PerpMarket({
    coin, assetIndex: idx, szDecimals: 4, maxLeverage: 50,
    onlyIsolated: false, isDelisted: false,
  });
}

function fakeHandle(markets: PerpMarket[]): TradeCoreHandle {
  const map = new Map(markets.map((m) => [m.coin, m]));
  return {
    universe: { load: vi.fn(async () => map) } as unknown as UniverseService,
    network: { getCurrentNetwork: () => "mainnet" } as TradeCoreHandle["network"],
    client: {} as TradeCoreHandle["client"],
    onboarding: {} as TradeCoreHandle["onboarding"],
  };
}

function makeQc() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: 0 } },
  });
}

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="location">{loc.pathname}</div>;
}

function renderAt(initialPath: string, handle: TradeCoreHandle) {
  return render(
    <TradeCoreContext.Provider value={handle}>
      <QueryClientProvider client={makeQc()}>
        <MemoryRouter initialEntries={[initialPath]}>
          <Routes>
            <Route path="/trade/:pair" element={<TradePage />} />
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>
    </TradeCoreContext.Provider>,
  );
}

describe("TradePage", () => {
  it("加载完成后渲染当前 market 与列表", async () => {
    const handle = fakeHandle([makeMarket("ETH", 0), makeMarket("BTC", 1)]);
    renderAt("/trade/ETH-USDC", handle);

    await waitFor(() => expect(screen.getByTestId("current-pair").textContent).toBe("ETH-USDC"));
    expect(screen.getByRole("button", { name: /BTC-USDC/ })).toBeInTheDocument();
  });

  it("非法 pair（ETH-USDT）加载完后 redirect 到默认", async () => {
    const handle = fakeHandle([makeMarket("ETH", 0)]);
    renderAt("/trade/ETH-USDT", handle);

    await waitFor(() =>
      expect(screen.getByTestId("location").textContent).toBe("/trade/ETH-USDC"),
    );
  });

  it("不在 universe 的合法 coin redirect 到默认", async () => {
    const handle = fakeHandle([makeMarket("ETH", 0)]);
    renderAt("/trade/XYZ-USDC", handle);

    await waitFor(() =>
      expect(screen.getByTestId("location").textContent).toBe("/trade/ETH-USDC"),
    );
  });

  it("loop guard：默认 ETH-USDC 也不在 universe → 显示 not-found，不死循环", async () => {
    const handle = fakeHandle([makeMarket("BTC", 0)]);
    renderAt("/trade/ETH-USDC", handle);

    await waitFor(() => expect(screen.getByText(/not (found|available)/i)).toBeInTheDocument());
    expect(screen.getByTestId("location").textContent).toBe("/trade/ETH-USDC");
  });

  it("点击列表项导航到对应 trade URL", async () => {
    const handle = fakeHandle([makeMarket("ETH", 0), makeMarket("BTC", 1)]);
    renderAt("/trade/ETH-USDC", handle);

    await waitFor(() => expect(screen.getByRole("button", { name: /BTC-USDC/ })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /BTC-USDC/ }));
    await waitFor(() =>
      expect(screen.getByTestId("location").textContent).toBe("/trade/BTC-USDC"),
    );
  });
});
```

- [ ] **步骤 5.2**：运行测试确认 FAIL

- [ ] **步骤 5.3**：实现 `TradePage.tsx`

```tsx
/**
 * PR 10 S8a — Trade 页面（极简版，PR 11/12 接入行情 + 下单后扩展）。
 *
 * URL：`/trade/{COIN}-USDC`
 * 行为：
 * - parsePair 失败或 coin ∉ universe → Navigate 默认；loop guard 避免死循环
 * - universe loading 中先 render placeholder，加载完成后才做 redirect 判断
 */
import { Navigate, useParams } from "react-router-dom";

import { SymbolList } from "../components/SymbolList";
import { useUniverse } from "../hooks/useUniverse";
import { usePerpMarket } from "../hooks/usePerpMarket";
import {
  DEFAULT_TRADE_COIN,
  DEFAULT_TRADE_PAIR_URL,
  parsePair,
} from "../utils/tradePairUrl";

export default function TradePage() {
  const { pair } = useParams<{ pair: string }>();
  const coinFromUrl = parsePair(pair);
  const { isLoading, markets } = useUniverse();
  const market = usePerpMarket(coinFromUrl);

  const universeReady = !isLoading && markets.length > 0;
  const needsRedirect = universeReady && (coinFromUrl === null || !market);
  const targetingDefault = coinFromUrl === DEFAULT_TRADE_COIN;

  if (needsRedirect && !targetingDefault) {
    return <Navigate to={DEFAULT_TRADE_PAIR_URL} replace />;
  }

  return (
    <div className="flex h-[calc(100vh-3.5rem)]">
      <aside className="w-64 overflow-y-auto border-r">
        <SymbolList currentCoin={coinFromUrl} />
      </aside>
      <main className="flex-1 p-6">
        {needsRedirect && targetingDefault ? (
          <p className="text-sm text-muted-foreground">
            Default market <strong>{DEFAULT_TRADE_COIN}-USDC</strong> not available in current universe.
          </p>
        ) : market ? (
          <>
            <h1 className="text-xl font-semibold" data-testid="current-pair">
              {market.displayName}
            </h1>
            <p className="mt-2 text-sm text-muted-foreground">
              Max leverage: {market.maxLeverage}x · szDecimals: {market.szDecimals}
            </p>
            <p className="mt-6 text-sm text-muted-foreground">
              Orderbook / trades / candles / order placement will be wired in PR 11–12 (S8b/c).
            </p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Loading market…</p>
        )}
      </main>
    </div>
  );
}
```

- [ ] **步骤 5.4**：运行测试确认 PASS
- [ ] **步骤 5.5**：提交

```bash
git add apps/web/src/modules/perpetuals/pages/TradePage.tsx \
        apps/web/src/modules/perpetuals/__tests__/TradePage.test.tsx
git commit -m "feat(phase-3/pr-10): S8a TradePage skeleton — pair guard + SymbolList"
```

---

### 任务 6：切换 routes + 删老 Trade 页 + Header + 常量清理

**子任务**：

- [ ] **步骤 6.1**：grep 验证 `Trade.tsx` 不被任何地方 import（路由外）
```bash
grep -rn "modules/perpetuals/pages/Trade\b" apps/web/src
```
预期：仅 `routes.tsx` 一处 lazyload。

- [ ] **步骤 6.2**：grep `DEFAULT_PERPETUALS_SYMBOL` 全部引用
```bash
grep -rn "DEFAULT_PERPETUALS_SYMBOL\|constants/perpetuals" apps/web/src
```
逐文件分类：
- `constants/perpetuals.ts` → 删常量；保留辅助函数（若仍被其它处引用），辅助函数内部默认值改字面量 `"ETHUSDC"`
- `stores/perpetuals/symbol.ts` / `user.ts` → 把 import 替换为内联 `"ETHUSDC"` + `// TODO PR 11: 改 coin 主键` 注释（D-001：本 PR 不拆 store）
- `Header.tsx` → 改 `buildPairUrl(DEFAULT_TRADE_COIN)`
- 其它命中 → 同步处理

- [ ] **步骤 6.3**：修改 `routes.tsx`

```diff
- const DEFAULT_TRADE_PATH = "/zh-CN/perpetuals/ETHUSDC";
+ const DEFAULT_TRADE_PATH = "/zh-CN/trade/ETH-USDC";

  const mainRoutes: CustomRouteObject[] = [
    {
      index: true,
-     element: <Navigate to="perpetuals/ETHUSDC" replace />,
+     element: <Navigate to="trade/ETH-USDC" replace />,
    },
    {
      path: "",
      element: <Layout />,
      errorElement: <Error />,
      children: [
-       {
-         path: "perpetuals/:symbol",
-         element: LazyLoad(() => import("@/modules/perpetuals/pages/Trade")),
-         errorElement: <Error />,
-       },
-       {
-         path: "perpetuals",
-         element: <Navigate to="ETHUSDC" replace />,
-         errorElement: <Error />,
-       },
+       {
+         path: "trade/:pair",
+         element: LazyLoad(() => import("@/modules/perpetuals/pages/TradePage")),
+         errorElement: <Error />,
+       },
+       {
+         path: "trade",
+         element: <Navigate to="ETH-USDC" replace />,
+         errorElement: <Error />,
+       },
        ...
        {
          path: "*",
-         element: <Navigate to="/zh-CN/perpetuals/ETHUSDC" replace />,
+         element: <Navigate to="/zh-CN/trade/ETH-USDC" replace />,
          errorElement: <Error />,
        },
      ],
    },
  ];
```

- [ ] **步骤 6.4**：修改 `Header.tsx`

```diff
- import { DEFAULT_PERPETUALS_SYMBOL } from "@/constants/perpetuals";
+ import { DEFAULT_TRADE_COIN, buildPairUrl } from "@/modules/perpetuals/utils/tradePairUrl";
  ...
- href={`/zh-CN/perpetuals/${DEFAULT_PERPETUALS_SYMBOL}`}
+ href={`/zh-CN${buildPairUrl(DEFAULT_TRADE_COIN)}`}
```

- [ ] **步骤 6.5**：洗 `constants/perpetuals.ts` + stores 引用（按步骤 6.2 grep 结果定）。

- [ ] **步骤 6.6**：删 `Trade.tsx`
```bash
git rm apps/web/src/modules/perpetuals/pages/Trade.tsx
```

- [ ] **步骤 6.7**：跑 typecheck / lint baseline
```bash
pnpm typecheck:baseline
pnpm eslint:baseline
```
预期：与 baseline 一致或减少。

- [ ] **步骤 6.8**：跑所有改动文件涉及的测试
```bash
pnpm -F web exec vitest run apps/web/src/modules/perpetuals apps/web/src/modules/layout
```

- [ ] **步骤 6.9**：提交

```bash
git add apps/web/src/routes/routes.tsx \
        apps/web/src/modules/layout/components/Header.tsx \
        apps/web/src/constants/perpetuals.ts \
        apps/web/src/stores/perpetuals/symbol.ts \
        apps/web/src/stores/perpetuals/user.ts
git rm apps/web/src/modules/perpetuals/pages/Trade.tsx
git commit -m "feat(phase-3/pr-10): S8a route swap — drop /perpetuals + Trade.tsx, mount /trade/:pair"
```

---

### 任务 7：手动 smoke 验证

- [ ] **步骤 7.1**：跑全量测试
```bash
pnpm -F web test
```
预期：所有新增 + 既有测试 PASS。

- [ ] **步骤 7.2**：跑 baseline
```bash
pnpm typecheck:baseline && pnpm eslint:baseline
```

- [ ] **步骤 7.3**：dev server 手动验证
```bash
pnpm -F web dev
```
- `/` → redirect 到 `/zh-CN/trade/ETH-USDC`
- `/zh-CN/trade/BTC-USDC` → 显示 BTC market 与列表
- `/zh-CN/trade/ETH-USDT` → redirect 到 `ETH-USDC`
- `/zh-CN/trade/XYZ-USDC` → redirect 到 `ETH-USDC`
- `/zh-CN/perpetuals/ETHUSDC` → 404（验证 PRD §non-goal）
- 点列表 coin → URL 切换流畅，当前项高亮
- Header trade 入口点击 → 落到 `/zh-CN/trade/ETH-USDC`
- Settings 入口未受影响（PR 9 验证）
- 在 Settings 切 testnet → reload → universe 重新 fetch（PR 9 兜底）

- [ ] **步骤 7.4**：若手动 smoke 全过 → 进任务 8。否则在 `progress.md` 记录问题回到对应任务修复。

---

### 任务 8：完成动作

- [ ] **步骤 8.1**：把发现的 tech-debt 追加到 `docs/exec-plans/tech-debt-tracker.md`
  - 老 `stores/perpetuals/symbol.ts` / `user.ts` 旧 symbol 形态 → S8b/c 重写为 `coin` 主键
  - 老 `modules/perpetuals/hooks/useOrderbookSubscription.ts` 等旧 hooks orphan → S8b 删
  - 老 `modules/perpetuals/components/{Chart, ViewHeader, CreateOrderPanel, ...}` orphan → S8b/c 接回新 page
  - `Header.tsx` 残留 `@/modules/perpetuals/components/Settings` 老组件 lazy import → S8 期间评估

- [ ] **步骤 8.2**：迁移 plan 目录
```bash
git mv docs/exec-plans/active/2026-05-30-pr10-s8a-trade-url \
       docs/exec-plans/completed/2026-05-30-pr10-s8a-trade-url
```

- [ ] **步骤 8.3**：`progress.md` 末尾写 `DONE @ 2026-MM-DD`

- [ ] **步骤 8.4**：把 PR 6/7/8/9 + PR 10 一并 push origin（**等用户说 push 才动**）

---

## 验证

- [ ] `pnpm -F web test` 全绿
- [ ] `pnpm typecheck:baseline` 不增错
- [ ] `pnpm eslint:baseline` 不增错
- [ ] 手动 smoke 全过（任务 7.3 清单）
- [ ] 老路由 `/perpetuals/...` 已 404（验证不留兼容层）

## 完成动作

- [ ] 把新发现的技术债追加到 `docs/exec-plans/tech-debt-tracker.md`
- [ ] `git mv docs/exec-plans/active/<task> docs/exec-plans/completed/<task>`
- [ ] 在 `progress.md` 末尾写 "DONE @ <date>"
