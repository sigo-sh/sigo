# Perpetuals Private WS 消息缓冲调度层

> 状态：草稿（2026-05-13）
> 范围：`apps/web/src/modules/perpetuals/hooks/usePerpetualsPrivateWsMessageHandler.ts` + `apps/web/src/modules/perpetuals/components/strategy/hooks/useStrategyWsUpdates.ts` + 新增 `apps/web/src/modules/perpetuals/services/wsBufferService.ts` + 新增 `apps/web/src/modules/perpetuals/hooks/useWsBufferFlush.ts` + `apps/web/src/modules/perpetuals/components/strategy/tabs/RunningStrategies.tsx` + `apps/web/src/modules/perpetuals/components/strategy/components/cells/RunningTimeCell.tsx`
> 关联问题：12 个 TWAP 同时运行时，CPU 持续 100% / JS heap 飙升 / 持仓 table 疯狂渲染

## 背景与诊断

### 现象

用户通过下单面板批量提交 12 个 TWAP 策略后，每个策略独立产出子订单。短时间内 Private WS 同时推送：

- `STRATEGY_UPDATE`（每个策略每秒 1~3 次）
- `ORDER_UPDATE`（每个子订单成交、撤单、状态切换都推一次）
- `TRADE_EVENT` / `ASSET_UPDATE`（伴随推送）

实测峰值 30~50 条/秒推送。Chrome Performance monitor 显示：

| 指标 | 优化前 |
|---|---|
| CPU usage | 89.6% |
| JS heap size | 683 MB |
| Frame rate | < 30 fps（明显卡顿） |
| DOM Nodes | 6,592 |

### 根因（按 CPU 贡献排序）

#### 1. WS handler 同步 `setUserV2` 雪崩（最大贡献）

`apps/web/src/modules/perpetuals/hooks/usePerpetualsPrivateWsMessageHandler.ts` 中 `handleData`：

```ts
wsClient.onOrderUpdate((data) => handleData(data, "ORDER_UPDATE"));
wsClient.onTradeEvent((data, subEvent) => handleData(data, "TRADE_EVENT", subEvent));
// handleData 内部同步执行：
setUserV2({ ...updates, currentActiveAccount: mergeAccount(...) });
queryClient.invalidateQueries({ queryKey: ["filled-orders"] });
queryClient.invalidateQueries({ queryKey: ["position-history"] });
```

- 每条消息触发一次 zustand `set`，整 store 浅 merge + 所有订阅方重渲
- 每条 ORDER_UPDATE / TRADE_EVENT 还触发 2 条 `invalidateQueries`，再多触发若干 query 的 refetch
- 30 条/秒推送 ≈ 30 次 React render + 60 次 invalidate

#### 2. STRATEGY_UPDATE 同步写 query cache（次大贡献）

`apps/web/src/modules/perpetuals/components/strategy/hooks/useStrategyWsUpdates.ts` 监听 `document` 上的 `ws-message` 事件，对每条 STRATEGY_UPDATE：

```ts
queryClient.setQueryData(runningStrategiesKey(...), (prev) => upsertRunning(prev, enriched));
queryClient.setQueryData(historyStrategiesKey(...), ...);
```

- `enrichStrategies` 每次都跑 `strategies.map(...)`，contractMap / coinMap 引用稳定（已 `useMemo`），但仍是 N 次 hash + 对象拷贝
- `upsertRunning` 内部 `new Map(prev.map(...))` + `sortByCreatedTimeDesc([...map.values()])` 是 O(n log n)
- 每次 `setQueryData` 都返回新数组引用 → 订阅 cache 的整张策略表整体重渲（即使数据相同）

#### 3. Table 行级无 memo

`apps/web/src/modules/perpetuals/components/strategy/tabs/RunningStrategies.tsx` 把整个 `dataList` 透传给 `<Table>`，Table 内部按 `dataList.map` 渲染行。每次列表引用变化（即便 strategy 对象引用未变），12 行 × 11 列 = 132 个 `<td>` 全部重渲、重算 `<RunningTimeCell>` / `<MarketCell>` / `<SideCell>`。

#### 4. RunningTimeCell × 12 个独立 setInterval

`apps/web/src/modules/perpetuals/components/strategy/components/cells/RunningTimeCell.tsx` 每个 cell 自己 `setInterval(1s)`，12 行 = 12 个独立秒级 tick。单独不致命，但叠加雪崩时显著拖累 GC。

#### 5. 过粗 Selector

多处 `useUserV2((state) => state.currentActiveAccount)` 订阅整对象，任何字段变化都触发该订阅方重渲。

## 目标

1. **CPU 峰值 89% → 35~45%**（12 TWAP 同时跑、30+ 条/秒推送场景）
2. **UI 帧率 ≥ 55 fps**（不阻塞主线程，操作不卡顿）
3. **用户感知延迟 ≤ 250ms**（已与产品确认可接受）
4. **零 breaking change**：所有现有消费方（持仓表 / 订单表 / 策略表 / 资产 cell / TradingView 图表）无需改 API
5. **可回滚**：feature flag 控制，线上灰度后再下掉旧路径

## 非目标

- 不引入 Web Worker（ROI 不划算，跨包改造）
- 不引入 valtio / signals 等新状态库（与项目约定的 zustand + RQ 架构不一致）
- 不引入虚拟列表（运行中策略数量级 < 50，memo + 节流足够）
- 不改 `packages/websocket-client` 的解码 / dispatch 层（保持 WS client 与 perp 模块解耦）
- 不改 spot 模块的 WS 处理（本期仅 perpetuals，spot 可后续复用同一服务）

## 设计

### 总体架构

```
┌─────────────────┐    ┌─────────────────────┐    ┌─────────────────┐
│ WS callbacks    │    │  wsBufferService    │    │  flush（rAF）   │
│ - onSnapshot    │───▶│  - enqueue(data,    │───▶│  - 合并         │
│ - onOrderUpdate │    │      type)          │    │  - setUserV2 ×1 │
│ - onAssetUpdate │    │  - 按字段分桶       │    │  - setQueryData │
│ - onTradeEvent  │    │  - schedule()       │    │  - invalidate去重│
└─────────────────┘    └─────────────────────┘    └─────────────────┘
                              │                            │
                              ▼                            ▼
                       ┌──────────────┐            ┌──────────────┐
                       │ rAF (16ms)   │            │ zustand 通知 │
                       │ + 250ms 保底 │            │ RQ cache 变化│
                       └──────────────┘            └──────────────┘
                                                          │
                                                          ▼
                                                   ┌──────────────┐
                                                   │ React render │
                                                   │ (memo + sel) │
                                                   └──────────────┘
```

### 1. 新增 `wsBufferService.ts`（核心）

路径：`apps/web/src/modules/perpetuals/services/wsBufferService.ts`

不挂在 React 树上，模块级单例（一个 perpetuals 应用实例只有一个 WS 缓冲器）。

#### 1.1 Buffer 数据结构（按字段类型分桶）

```ts
interface WsBuffer {
  // 快照类：按 id last-write-wins
  position: Map<string, any>;        // key: contractId
  order: Map<string, any>;           // key: id
  collateral: Map<string, any>;      // key: coinId
  strategy: Map<string, any>;        // key: strategyId
  account: Map<string, any>;         // key: clientAccountId

  // 事件流类：append-only
  positionTransaction: any[];
  orderFillTransaction: any[];

  // 元信息
  dirtyEvents: Set<"Snapshot" | "ORDER_UPDATE" | "TRADE_EVENT" | "ASSET_UPDATE">;
  invalidateKeys: Set<string>;        // 例如 "filled-orders" / "position-history"

  // 调度状态
  scheduled: boolean;
  rafId: number | null;
  fallbackTimerId: number | null;
  firstEnqueueAt: number;

  // 强制立刻 flush 标记（Snapshot / mutation 完成）
  forceFlushPending: boolean;
}
```

#### 1.2 BufferSnapshot（flush 阶段对外暴露的数据形状）

```ts
export interface BufferSnapshot {
  // 快照类（值是 buffer Map 的拷贝，flush 后被原 buffer 清空）
  position: Map<string, any>;
  order: Map<string, any>;
  collateral: Map<string, any>;
  strategy: Map<string, any>;
  account: Map<string, any>;

  // 事件流类
  positionTransaction: any[];
  orderFillTransaction: any[];

  // 元信息
  dirtyEvents: Set<"Snapshot" | "ORDER_UPDATE" | "TRADE_EVENT" | "ASSET_UPDATE">;
  invalidateKeys: Set<string>;        // 例如 "filled-orders" / "position-history"

  /**
   * 首个 sub-event（仅 TRADE_EVENT 有效），用于沿用现有
   * `mergeAccount` + `SUB_EVENTS_SKIP_MARGIN_MODE` 的合并语义。
   * 若窗口内出现多种 sub-event：保留首个，且把后续 sub-event 一同放在
   * `subEvents: Set<string>` 中以备审计；`contractIdToMarginMode` 合并策略
   * 取首个语义（与现有 handleData 行为一致）。
   */
  firstSubEvent?: string;
  subEvents: Set<string>;

  // 性能 / 调试
  enqueueCount: number;       // 本窗口内 enqueue 调用次数
  windowDurationMs: number;   // firstEnqueueAt → flush 实际经过的时间
}
```

#### 1.3 公共 API

```ts
export const wsBufferService = {
  /**
   * 把一条 WS 消息加入 buffer
   * - 快照类按 id last-write-wins
   * - 事件流类 append
   * - 自动 schedule flush
   */
  enqueue(data: WsPayload, eventType: WsEventType, subEvent?: string): void;

  /**
   * 立即强制 flush（不等 rAF）
   * - Snapshot 必须立即 flush（首屏不延迟）
   * - mutation 成功后调用，让用户立刻看到反馈
   */
  flushNow(): void;

  /**
   * 订阅 flush 事件
   * - 由 useWsBufferFlush hook 调用
   * - 真正执行 setUserV2 / setQueryData / invalidateQueries
   */
  subscribe(listener: (snapshot: BufferSnapshot) => void): () => void;

  /**
   * 清空 buffer（账户切换 / 模块卸载时调用）
   */
  reset(): void;

  /** 开发模式调试 */
  getStats(): { enqueueCount; flushCount; avgBatchSize; lastFlushAt };
};
```

#### 1.4 调度逻辑

```ts
function schedule(): void {
  if (state.scheduled) return;
  state.scheduled = true;
  state.firstEnqueueAt = performance.now();

  state.rafId = requestAnimationFrame(flush);

  // 保底：主线程长任务下 rAF 可能拖太久；250ms 上限强制刷新
  state.fallbackTimerId = window.setTimeout(() => {
    if (state.rafId) cancelAnimationFrame(state.rafId);
    flush();
  }, MAX_BATCH_MS);   // MAX_BATCH_MS = 250
}

function flush(): void {
  const snapshot = takeSnapshot();   // 把 buffer 拷出来并清空
  resetSchedule();

  // 通知订阅者（useWsBufferFlush hook）
  listeners.forEach((l) => l(snapshot));
}
```

#### 1.5 合并语义

| 字段 | 来源事件 | 合并方式 | 备注 |
|---|---|---|---|
| `position` | ORDER_UPDATE / TRADE_EVENT / Snapshot | `Map<contractId, latest>` last-write-wins | 后端推全量字段，无需累积 |
| `order` | ORDER_UPDATE / Snapshot | `Map<id, latest>` last-write-wins | filledSize 是累计值 |
| `collateral` | ASSET_UPDATE / Snapshot | `Map<coinId, latest>` last-write-wins | |
| `strategy` | TRADE_EVENT(STRATEGY_UPDATE) | `Map<strategyId, latest>` last-write-wins | enriched + 排序在 flush 阶段一次性做 |
| `account` | 所有事件 | `Map<clientAccountId, latest>` + flush 时再走 `mergeAccount` 字段合并 | **例外**：不是纯 last-write-wins。buffer 内按 clientAccountId 保留最后一份 raw account；flush 阶段由 `useWsBufferFlush` 调 `mergeAccount(local, latest, firstSubEvent)` 与本地 zustand 合并，沿用 `SUB_EVENTS_SKIP_MARGIN_MODE` 跳过 `contractIdToMarginMode` 的现有语义 |
| `positionTransaction` | TRADE_EVENT | append + 按 id 去重 | 事件流 |
| `orderFillTransaction` | TRADE_EVENT | append + 按 id 去重 | 事件流 |
| `tradeHistory` | 派生（从 `order` 过滤 FILLED/CANCELED） | flush 时计算 | 不进 buffer，避免重复 |

#### 1.6 Snapshot 特殊处理

Snapshot 事件是全量状态，**必须清空 buffer 后写入**（否则可能被同窗口内的旧增量覆盖）：

```ts
function enqueue(data, eventType) {
  if (eventType === "Snapshot") {
    state.position.clear();
    state.order.clear();
    state.collateral.clear();
    state.strategy.clear();
    state.account.clear();
    state.positionTransaction = [];
    state.orderFillTransaction = [];
    // 写入新 snapshot
    ingest(data, "Snapshot");
    state.forceFlushPending = true;   // Snapshot 立刻 flush
    flushNow();
    return;
  }
  ingest(data, eventType);
  schedule();
}
```

### 2. 新增 `useWsBufferFlush.ts`

路径：`apps/web/src/modules/perpetuals/hooks/useWsBufferFlush.ts`

应用顶层挂一次（建议挂在 perpetuals 页面 layout 或 `PerpetualsPrivateWebSocketProvider` 之下），订阅 wsBufferService 的 flush 事件，把合并后的快照统一写入 zustand + RQ。

```ts
export function useWsBufferFlush(): void {
  const { setUserV2 } = useUserV2();
  const queryClient = useQueryClient();
  const currentClientAccountId = useUserV2((s) => s.currentClientAccountId);
  const currentActiveAccount = useUserV2((s) => s.currentActiveAccount);

  // 节流：3 秒内多次合并成一次（保留现有语义）
  const { run: throttledFetchAccountHistory } = useThrottleFn(/* ... */);

  useEffect(() => {
    const unsubscribe = wsBufferService.subscribe((snapshot) => {
      const data = snapshotToHandlerData(snapshot);   // 还原成原 handleData 期望的形状
      const subEvent = snapshot.firstSubEvent;        // 用首个 sub-event 决定 contractIdToMarginMode 合并策略

      // 复用现有 usePerpetualsPrivateWsMessageHandler.ts 里的 accountFields / getIdField 常量定义，
      // 改造时把它们抽到 services/wsBufferService.ts（或 utils）成为模块级常量
      const updates = processUserDataUpdate(data, useUserV2.getState(), accountFields, getIdField);
      const matchedAccount = (data.account as any[])?.find((i) => i?.clientAccountId === currentClientAccountId);

      setUserV2({
        ...updates,
        currentActiveAccount: mergeAccount(currentActiveAccount, matchedAccount, subEvent),
      });

      // invalidate 去重
      snapshot.invalidateKeys.forEach((key) => {
        queryClient.invalidateQueries({ queryKey: [key] });
      });

      // 历史数据节流刷新（保持现有语义）
      if (snapshot.dirtyEvents.has("ORDER_UPDATE") || snapshot.dirtyEvents.has("TRADE_EVENT")) {
        throttledFetchAccountHistory();
      }

      // 策略表 cache（与原 useStrategyWsUpdates 等价）
      // ctx 由 useWsBufferFlush 内部组装：accountId / contractFilter / historyDays / enrichStrategies
      // —— 全部来自现有 hooks（useUser / useStrategyContractFilter / useStrategyTabSettings / useStrategyMetadataMaps），
      // 不引入新概念
      if (snapshot.strategy.size > 0) {
        applyStrategyUpdates(queryClient, snapshot.strategy.values(), ctx);
      }
    });

    return unsubscribe;
  }, [...]);
}
```

#### 2.1 `applyStrategyUpdates` 抽出

把现有 `useStrategyWsUpdates.ts` 中 `upsertRunning` / `upsertHistoryInfinite` 抽到 `services/strategyCacheService.ts`，由 `useWsBufferFlush` 在 flush 阶段一次性调用。enrich + 排序只在这里跑一次，避免雪崩时 30+ 次重复计算。

### 3. 改造 `usePerpetualsPrivateWsMessageHandler.ts`

不再同步 `setUserV2` / `invalidateQueries`，改成调 `wsBufferService.enqueue`：

```ts
useEffect(() => {
  const disposeSnapshot   = wsClient.onSnapshot((data)    => wsBufferService.enqueue(data, "Snapshot"));
  const disposeOrder      = wsClient.onOrderUpdate((data) => wsBufferService.enqueue(data, "ORDER_UPDATE"));
  const disposeAsset      = wsClient.onAssetUpdate((data) => wsBufferService.enqueue(data, "ASSET_UPDATE"));
  const disposeTradeEvent = wsClient.onTradeEvent((data, subEvent) =>
    wsBufferService.enqueue(data as HandlerData, "TRADE_EVENT", subEvent),
  );
  return () => { disposeSnapshot(); disposeOrder(); disposeAsset(); disposeTradeEvent(); };
}, [wsClient]);
```

`handleData` 函数本体保留作为 flush 阶段的工具函数（被 `useWsBufferFlush` 调用），不再绑定到 ws 回调。

### 4. 改造 `useStrategyWsUpdates.ts`

旧版监听 `document` 上的 `ws-message` 事件、自己处理 STRATEGY_UPDATE。改造后：

- 入口监听不变（继续监听 `ws-message`），但 handler 只做 `wsBufferService.enqueueStrategy(rawList)`
- 真正的 enrich + 排序 + setQueryData 移到 `useWsBufferFlush` 的回调里
- 多账户隔离 / contractFilter 过滤等业务逻辑保留在 enqueueStrategy 里

理由：保持当前的"模块级单点订阅"语义，避免 flush 时再去读 React 树里的 accountId / contractFilter。

### 5. 行级 memo：`RunningStrategies.tsx` + 引用稳定 upsert

行级 memo 命中的前提条件：strategy 对象在字段没变化时**引用必须稳定**。改造 `strategyCacheService.upsertRunning`：

```ts
function upsertRunning(prev: TwapStrategy[], updates: TwapStrategy[]): TwapStrategy[] {
  const map = new Map(prev.map((s) => [s.strategyId, s]));
  let changed = false;
  for (const u of updates) {
    if (u.status === StrategyStatus.TERMINATED) {
      if (map.delete(u.strategyId)) changed = true;
      continue;
    }
    const old = map.get(u.strategyId);
    // 字段完全相同（按浅比较）则复用旧引用，让下游 React.memo 命中
    if (old && shallowEqualStrategy(old, u)) continue;
    map.set(u.strategyId, u);
    changed = true;
  }
  if (!changed) return prev;   // 没有任何变化时连数组引用也保留
  return sortByCreatedTimeDesc([...map.values()]);
}
```

`shallowEqualStrategy` 比较白名单字段（filledSize / avgPrice / status / subStatus / triggerPrice ...），不比较 enriched 后的 symbol / baseCoin / quoteCoin / pricePrecision / sizePrecision（这些字段引用稳定）。

把表格行抽出来，用 `React.memo` + 浅比较 strategy 引用阻止无关重渲：

```tsx
const StrategyRow = React.memo(
  ({ strategy, renderList, onStopStrategy, onViewDetail }: StrategyRowProps) => (
    <tr>
      {renderList.map((col) => col.render(strategy, col.id))}
    </tr>
  ),
  // 仅比较 strategy 引用 + handler 引用（handler 已 useCallback）
  (prev, next) =>
    prev.strategy === next.strategy &&
    prev.renderList === next.renderList &&
    prev.onStopStrategy === next.onStopStrategy &&
    prev.onViewDetail === next.onViewDetail,
);
```

> **注意**：本项目已开启 React Compiler，但 Compiler 不能自动 memo 跨层 props 比较，**这里必须显式 `React.memo`**。React Compiler 文档 / 项目 CLAUDE.md §"React Compiler 已开" 已说明此例外场景。

`upsertRunning` 改造为引用稳定 upsert：如果某个 strategy 对象与 prev 中同 id 的字段完全相同，复用 prev 引用，让 memo 命中。

### 6. 统一秒级时钟：`RunningTimeCell.tsx`

新增 `apps/web/src/modules/perpetuals/hooks/useGlobalSecondTick.ts`：

```ts
const tickEmitter = createTickEmitter(1000);   // 模块级单 setInterval

export function useGlobalSecondTick(): number {
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => tickEmitter.subscribe(setTick), []);
  return tick;
}
```

`RunningTimeCell` 改为消费 `useGlobalSecondTick()`，移除内部 `setInterval`。12 个 cell 共享 1 个 interval。

### 7. Selector 细化

`useWsBufferFlush` 内部读取 `currentActiveAccount` 时，按需求拆字段订阅（仅在 hook 内调整，不影响其它消费方）：

```ts
// 旧：
const currentActiveAccount = useUserV2((s) => s.currentActiveAccount);

// 新（如果只需要 accountId 比对）：
// 在 listener 内即时读，避免订阅整对象；调用要带括号 useUserV2.getState()
const accountId = useUserV2.getState().currentActiveAccount?.accountId;
```

> 此优化只针对 `useWsBufferFlush` 这一处；其它组件的 selector 调整放到二期。

### 8. Feature Flag

通过 URL query / localStorage 控制：

```ts
const WS_BUFFER_ENABLED = (() => {
  if (typeof window === "undefined") return true;
  const q = new URLSearchParams(window.location.search);
  if (q.get("perp_ws_buffer") === "0") return false;
  if (localStorage.getItem("perp_ws_buffer_disabled") === "1") return false;
  return true;
})();
```

`usePerpetualsPrivateWsMessageHandler` 根据 flag 切换"同步直写"还是"进 buffer"。线上稳定一周后下掉 flag 和旧路径。

## 详细改造点

| # | 文件 | 改造 |
|---|---|---|
| 1 | 新增 `apps/web/src/modules/perpetuals/services/wsBufferService.ts` | Buffer + 调度 + flush 单例（约 250 行） |
| 2 | 新增 `apps/web/src/modules/perpetuals/services/strategyCacheService.ts` | 从 `useStrategyWsUpdates.ts` 抽出 `upsertRunning` / `upsertHistoryInfinite` 为纯函数（约 100 行） |
| 3 | 新增 `apps/web/src/modules/perpetuals/hooks/useWsBufferFlush.ts` | 订阅 flush，统一执行 setUserV2 / setQueryData / invalidate（约 120 行） |
| 4 | 新增 `apps/web/src/modules/perpetuals/hooks/useGlobalSecondTick.ts` | 全局 1Hz 时钟（约 30 行） |
| 5 | 改造 `apps/web/src/modules/perpetuals/hooks/usePerpetualsPrivateWsMessageHandler.ts` | ws 回调改成 `wsBufferService.enqueue`；旧 `handleData` 抽到服务层供 flush 调用 |
| 6 | 改造 `apps/web/src/modules/perpetuals/components/strategy/hooks/useStrategyWsUpdates.ts` | 监听 ws-message 不变，但只调 `wsBufferService.enqueueStrategy`；enrich/排序/setQueryData 移到 flush 阶段 |
| 7 | 改造 `apps/web/src/modules/perpetuals/components/strategy/tabs/RunningStrategies.tsx` | 抽出 `<StrategyRow>` + `React.memo`，浅比较 strategy 引用 |
| 8 | 改造 `apps/web/src/modules/perpetuals/components/strategy/components/cells/RunningTimeCell.tsx` | 改用 `useGlobalSecondTick` 代替本地 setInterval |
| 9 | 改造 `apps/web/src/modules/perpetuals/index.tsx`（或 pages/Perpetuals.tsx） | 顶层挂一次 `useWsBufferFlush()` |
| 10 | 新增 feature flag 工具 `apps/web/src/modules/perpetuals/utils/featureFlags.ts` | 读取 URL / localStorage 决定是否启用 buffer |
| 11 | 新增测试 `apps/web/src/modules/perpetuals/services/__tests__/wsBufferService.test.ts` | 单测：enqueue 合并 / rAF flush / 250ms 保底 / Snapshot 立即 flush / reset |
| 12 | 改造现有测试 `apps/web/src/modules/perpetuals/hooks/usePerpetualsPrivateWsMessageHandler.test.ts` | 增加 buffer 模式 vs 直写模式两套用例 |

## 边界情况与不变式

### 不变式

1. **INV-1**：相同 strategyId / orderId / contractId 在一个 flush 窗口内只保留最后一次状态
2. **INV-2**：Snapshot 立即 flush，不与增量同窗口
3. **INV-3**：账户切换时 buffer 必须清空（`accountId` 变化触发 `reset()`）
4. **INV-4**：`document.hidden` 时 rAF 暂停，但 setTimeout 保底仍生效；visible 时如果 buffer 非空立即 flush
5. **INV-5**：flush 内部异常不能让 buffer 卡死（try/finally 重置 scheduled flag）
6. **INV-6**：`contractIdToMarginMode` 合并语义保持不变（沿用现有 `mergeAccount` + `SUB_EVENTS_SKIP_MARGIN_MODE`）

### 边界场景

| 场景 | 处理 |
|---|---|
| 用户停止单个策略 | `useStopStrategy` mutation 成功后调 `wsBufferService.flushNow()`，让 UI 立刻反映 |
| 用户全部停止策略 | `useStopAllStrategies` 同上 |
| 切换账户 | 监听 `currentClientAccountId` 变化，调 `wsBufferService.reset()` |
| 切换 perpetuals 路由 / 卸载 | provider 卸载时调 `wsBufferService.reset()` |
| 后端推 strategyId 不属于当前账户 | enqueueStrategy 内按 accountId 过滤，旧行为保留 |
| Tab 切换到后台超 250ms | 第一个 setTimeout 仍会 flush 一次，后续 rAF 暂停；下次 visible 时若 buffer 非空立即 flush |
| 同一帧内 enqueue 1000 条 | 单次 flush 即可（rAF 一次）；buffer Map 写入是 O(1) |

## 收益预估

| 指标 | 优化前 | 优化后（预估） | 收益来源 |
|---|---|---|---|
| CPU 峰值 | 89.6% | 35~45% | render 次数 30+/s → 4/s |
| JS heap | 683 MB | 400~500 MB | 短命对象产生速率下降 |
| Frame rate | < 30 fps | ≥ 55 fps | 主线程让出 |
| Render 次数 / 秒 | 30+ | 4 (1000ms / 250ms) | rAF batching |
| 用户感知延迟 | 实时 | ≤ 250ms | trade-off |

## 测试策略

### 单测

- `wsBufferService.test.ts`：
  - `enqueue` 合并：同 strategyId 多次 enqueue，flush 后只保留最后一份
  - 事件流 append：positionTransaction 不被合并
  - rAF flush：mock `requestAnimationFrame`，验证一帧内多次 enqueue 只触发一次 flush
  - 250ms 保底：mock `requestAnimationFrame` 不执行，验证 setTimeout 触发 flush
  - Snapshot 立即 flush：enqueue Snapshot 后同步触发 flush，不等 rAF
  - reset：reset 后 buffer 为空，调度状态清空

- `strategyCacheService.test.ts`：纯函数版 upsertRunning / upsertHistoryInfinite，对应原 `useStrategyWsUpdates.ts` 测试用例迁移

### 集成测试

- `usePerpetualsPrivateWsMessageHandler.test.ts` 扩展：
  - feature flag = true：100 条 mock 推送一帧内塞入，验证 setUserV2 只被调用一次
  - feature flag = false：行为与现有用例一致（回退路径）

### 性能验证

- 在 dev 环境跑「12 TWAP 模拟器」（mock 30Hz STRATEGY_UPDATE）
- Chrome Performance 录制 10 秒
- 验收阈值：CPU 平均 < 50% / 最长任务 < 50ms / 帧率 ≥ 50fps

## 风险点

| 风险 | 概率 | 影响 | 缓解 |
|---|---|---|---|
| 250ms 延迟在某些场景明显（如平仓后看不到立即更新） | 中 | 用户体验 | mutation 完成后 `flushNow()`，平仓 / 撤单等关键操作立刻反馈 |
| Snapshot 与增量乱序覆盖 | 低 | 数据错乱 | INV-2 强制 Snapshot 立即 flush + 清空 buffer |
| 账户切换残留旧数据 | 中 | 跨账户污染 | INV-3 切换时 reset |
| 测试覆盖不足导致线上回归 | 中 | 业务事故 | Feature flag + 灰度 + 单测 + e2e |
| rAF 在 tab 后台不触发，250ms 后才 flush | 低 | 后台不及时 | 用户回 tab 时立即 flush（visibilitychange 监听） |
| memo 比较函数误判导致 stale UI | 低 | 渲染缺失 | strategy 引用稳定性由 wsBufferService 保证（同字段返回原引用） |

## 实施顺序

1. 阶段 1（基础设施）：新建 wsBufferService + strategyCacheService + 单测
2. 阶段 2（接入）：useWsBufferFlush + feature flag + 改造 usePerpetualsPrivateWsMessageHandler
3. 阶段 3（策略表）：
   - 改造 `useStrategyWsUpdates`，把 enrich + 排序 + setQueryData 移到 flush 阶段
   - **改造 `strategyCacheService.upsertRunning` 为「引用稳定 upsert」**（§5）：字段未变保留旧 strategy 对象引用 + 数组无变化时保留旧数组引用
   - `RunningStrategies.tsx` 抽出 `<StrategyRow>` + `React.memo`
4. 阶段 4（细节）：useGlobalSecondTick + RunningTimeCell
5. 阶段 5（验证）：性能测试 + e2e + 灰度
6. 阶段 6（清理）：稳定后下掉 feature flag 和旧路径

## 不在本期范围

- spot 模块 WS handler 同样可受益，但本期不动（保留独立改造）
- 持仓表行级 memo（次要瓶颈，单独改 PR）
- TradingView 实时图表的 ws 路径（独立 channel，不经 buffer）
- 资产 / 余额 cell 的 selector 细化（次要瓶颈，单独改）
- 性能监控埋点（独立 spec）
