// React Query 缓存持久化的**介质层**（SIGLA-715）——把 `persistQueryClient` 要的 `Persister`
// 接到 `expo-sqlite/kv-store` 上。策略（谁准落盘 / buster / maxAge）在 `queryPersistPolicy.ts`。
//
// 🔒 ADR-0125 / SIGLA-667：本地存储只走 `expo-sqlite/kv-store` 这一个门，写法统一
// `import { Storage as kvStore }`。**不引第二个存储层**——官方给的
// `@tanstack/query-async-storage-persister` 只是「AsyncStorage 形状 + 节流」两件事的薄封装，
// 而本仓不装 AsyncStorage（已由 ADR-0125 退役），为这 40 行再过一遍 ADR-0126 的准入六判据不划算。
// 🔒 `expo-secure-store` 名下的一切（agent 私钥）与本文件零交集：这里只写 `queryPersistPolicy`
// 白名单放行的公共慢变读，密钥既不在 React Query 里，也进不了这条路。
import type { PersistedClient, Persister } from "@tanstack/react-query-persist-client";

import { kvStore } from "../storage/kvStore";
import { QUERY_PERSIST_STORAGE_KEY } from "./queryPersistPolicy";

/** 本持久化器需要的 KV 底座能力面（= `expo-sqlite/kv-store` 的子集），测试据此注入内存实现。 */
export interface MobileQueryPersisterStorage {
  readonly getItem: (key: string) => Promise<string | null>;
  readonly setItem: (key: string, value: string) => Promise<void>;
  readonly removeItem: (key: string) => Promise<void>;
}

/**
 * 写节流窗口。1s，与官方 `createAsyncStoragePersister` 默认同值。
 *
 * `persistQueryClient` 订阅的是整个 `queryCache`，**每一次** query 状态变化都会回调一次 persist
 * （含 `fetchStatus` 的 pending → idle）。本壳的行情读每秒都在动，不节流就是每秒写一次 SQLite。
 *
 * ⚠️ **节流只省了「序列化 + 写」，省不掉上游的 `dehydrate()`**：那一遍（连同逐条跑
 * `shouldDehydrateQuery`）发生在 `persistQueryClientSubscribe` 里、进本函数之前，本层够不着。
 * 真要省那部分得换掉上游的订阅方式，不在本票射程内。
 */
const THROTTLE_MS = 1_000;

/**
 * 落盘内容指纹：buster + 每条白名单 query 的 `queryHash@dataUpdatedAt`。
 *
 * 🔴 为什么要它（SIGLA-749）：上游**每一次** cache 变化都回调 persist，而白名单外的行情读每秒都在动
 * ⇒ 节流后仍是每秒一次「序列化整份快照 + 写 SQLite」。白名单只有 logo manifest / validators 时
 * 那份快照几 KB，无所谓；universe / meta 进白名单后约 700KB，每秒一写既吃 JS 线程，也和同库的
 * 其它 KV 写抢锁。白名单条目只在自己 refetch 成功时 `dataUpdatedAt` 才前进，指纹没变 = 落盘内容
 * 没变（`timestamp` 之外），跳过即可。
 *
 * 跳过的代价是落盘 `timestamp` 停在上次写入时刻——这恰好是对的：`maxAge` 判的是「这份数据多旧」，
 * 数据没刷新，它就是那么旧。
 */
function persistedFingerprint(client: PersistedClient): string {
  return [
    client.buster,
    ...client.clientState.queries.map(
      (query) => `${query.queryHash}@${String(query.state.dataUpdatedAt)}`,
    ),
  ].join("\n");
}

/**
 * 建一个落在 `expo-sqlite/kv-store` 上的 `Persister`。
 *
 * 三个方法的错误一律**吞掉**：缓存写失败 / 读到半截 JSON 都只该退化成「这次冷启没有首帧数据」，
 * 不该把异常抛进 App 的启动路径。`persistQueryClient` 对 `persistClient` 的 reject 没有兜底
 * （内部是 promise 链），漏出去就是一条 unhandled rejection。
 *
 * 🔴 **建出来就立刻发第一次读**（见 `inflightRestore`）。`PersistQueryClientProvider` 的
 * `isRestoring` 门会把树内**所有** `useQuery` 压在 `restoreClient()` 之后——包括一条都不会被
 * 恢复的 HL 账户读。那道门本身是对的（不然会出现「空 → 旧 → 新」三跳 + 一轮白打的请求），
 * 但它的等待不该是串行新增的：本函数在 `queryPersistence.ts` 的**模块求值期**被调用，比
 * Provider 挂载早整整一个 bootstrap（i18n hydration + theme + 字体），把 SQLite 读塞进那段
 * 空档就等于零成本。Provider 真来问的时候，值多半已经在内存里。
 *
 * 唯一的可选参数是 `storage`——给测试注入内存底座用。落盘 key 与节流窗口都是全壳单值，
 * 没有第二个调用点，故不开成参数（YAGNI）。
 */
export function createMobileQueryPersister(
  storage: MobileQueryPersisterStorage = kvStore,
): Persister {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: PersistedClient | undefined;
  /** 最近一次已写 / 已排队快照的指纹；`undefined` = 磁盘状态未知（刚建或刚删），下一份必写。 */
  let lastFingerprint: string | undefined;

  /** 取消排队中的那次写。`removeClient` 必须先调它——否则刚删完又被旧快照写回去。 */
  function cancelPendingWrite(): void {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    pending = undefined;
  }

  async function read(): Promise<PersistedClient | undefined> {
    try {
      const raw = await storage.getItem(QUERY_PERSIST_STORAGE_KEY);
      if (raw === null) return undefined;
      return JSON.parse(raw) as PersistedClient;
    } catch {
      // 读坏了（半截 JSON / 底座异常）按「没有缓存」处理，交给正常网络路径。
      return undefined;
    }
  }

  async function write(client: PersistedClient): Promise<void> {
    try {
      await storage.setItem(QUERY_PERSIST_STORAGE_KEY, JSON.stringify(client));
    } catch {
      // 落盘失败（配额 / IO）只影响下次冷启的首帧，不影响本次会话，静默降级。
    }
  }

  /**
   * 预读：建出来即发，`restoreClient()` 直接取这一发的结果。
   *
   * 🔒 **任何写 / 删都必须把它作废**——它是「建出来那一刻磁盘上是什么」的快照，之后本进程
   * 自己改过磁盘，它就过期了。不作废的话，一个「先存后取」的调用序列会读回存之前的旧值
   * （生产走不到，但测试与将来的多次 restore 会）。
   */
  let inflightRestore: Promise<PersistedClient | undefined> | undefined = read();

  return {
    persistClient(client: PersistedClient): void {
      const fingerprint = persistedFingerprint(client);
      if (fingerprint === lastFingerprint) return;
      lastFingerprint = fingerprint;
      inflightRestore = undefined;
      // 尾沿节流：窗口内只保留最后一份快照，窗口到点写一次。
      pending = client;
      if (timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        const snapshot = pending;
        pending = undefined;
        if (snapshot !== undefined) void write(snapshot);
      }, THROTTLE_MS);
    },

    restoreClient(): Promise<PersistedClient | undefined> {
      const prefetched = inflightRestore;
      inflightRestore = undefined;
      return prefetched ?? read();
    },

    async removeClient(): Promise<void> {
      inflightRestore = undefined;
      lastFingerprint = undefined;
      cancelPendingWrite();
      try {
        await storage.removeItem(QUERY_PERSIST_STORAGE_KEY);
      } catch {
        // 同上：删不掉最多是下次启动再被 buster / maxAge 判一次废，不值得抛。
      }
    },
  };
}
