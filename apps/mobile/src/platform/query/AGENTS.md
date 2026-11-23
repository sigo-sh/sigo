# platform/query — React Query 壳级档位与持久化

- **React Query 档位**（SIGLA-714 + ADR-0083）：**`platform/query/`**：`queryDefaults.ts`（壳级 `defaultOptions`，逐项带理由）+ `queryAppFocus.ts`（AppState → `focusManager`）+ `queryOnlineStatus.ts`（netinfo → `onlineManager`）。RN 两个信号**都装不上浏览器监听**，不手接就分别恒为「已聚焦」「在线」。🔒 **壳只定「网络与重试」档**：`staleTime` 恒 0（金融权威源，放宽逐 query opt-in，ADR-0083）· `refetchOnWindowFocus` 的退订清单归各 context（SIGLA-654），**不许收回壳内** · `gcTime` 动它是产品决策（SIGLA-672）。
  - 🔴 mutation 是 `networkMode: "always"` + `retry: 0`——断网点买入**必须当场失败**，不能被 React Query 挂起后联网自动补发
- **React Query 缓存持久化**（SIGLA-715 + ADR-0125）：同目录另三件：`queryPersistPolicy.ts`（白名单 / buster / maxAge）+ `mobileQueryPersister.ts`（`expo-sqlite/kv-store` 的 `Persister`）+ `queryPersistence.ts`（接线），根部是 `PersistQueryClientProvider`。🔴 **allowlist，不是 denylist**：准落盘的 queryKey 前缀全集写死在 `PERSISTED_QUERY_KEY_PREFIXES`，账户金融态（仓位 / 余额 / 订单 / 保证金 / PnL / 成交）**一律不落盘**——落一份旧余额就是造第二个真相源（ADR-0083），带时间戳的降级显示归 SIGLA-672。
  - 加白名单前必须核对被缓存的 `data` **JSON 往返安全**（本仓大量读的 `data` 是 class 实体 / `Map` / `BigNumber`，往返即残废）且 queryKey 全是原语（key 里带 repository 实例 ⇒ `hashKey` 对不上，恢复永不命中）。buster = schema 版本 + app version + 当前网络（mainnet/testnet 缓存不得互串）
