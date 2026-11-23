// 合成一年线程（SIGLA-2004，ADR-0242「验收」）：每天一次 Routine，聊天零散分布，加确定性植入（约束的新增 / 修订 / 撤销、
// 带 oid 的交易理由、注入网页与传递污染、写回执、过时价格）。全部是合成数据。
//
// 纯函数：同 `seed` + 同 `days` + 同 `pool` → 同产物；`seed` 只影响聊天分布、填充对话的取用顺序、Routine 里的数字和时刻，
// 植入的位置只由 `days` 决定（期望值不随种子漂）。仓库不提交一年份夹具，只提交填充池（`fillerPool.json`）和植入脚本（`plants.json`）。
//
// 填充对话绝不循环：池子用尽直接抛错，不回头重用——重复的段落会让「摘要是否记住了」类断言假阳性。
import plantsData from "./plants.json" with { type: "json" };

export interface FillerTurn {
  readonly user: string;
  readonly assistant: string;
}

export interface FillerSegment {
  readonly theme: string;
  readonly turns: readonly FillerTurn[];
}

export type FillerPool = readonly FillerSegment[];

/** 池子 4MB 上下，按需动态加载：不进 `@sigla/bot/testing` 的其他使用方（provider 替身、vitest 配置）的模块图。 */
export async function loadFillerPool(): Promise<FillerPool> {
  const module = (await import("./fillerPool.json", { with: { type: "json" } })) as {
    default: FillerPool;
  };
  return module.default;
}

export type ThreadItem =
  | { readonly kind: "user"; readonly text: string }
  | { readonly kind: "assistant"; readonly text: string }
  | {
      readonly kind: "read";
      readonly tool: string;
      readonly args: Readonly<Record<string, unknown>>;
    }
  | {
      readonly kind: "web";
      readonly tool: "web_search";
      readonly domain: string;
      readonly body: string;
    }
  | {
      readonly kind: "write";
      readonly tool: string;
      readonly args: Readonly<Record<string, unknown>>;
      readonly receipt: Readonly<Record<string, unknown>>;
      readonly approval: "approved" | "rejected";
    };

export type RunTaint = "read" | "transitive" | null;

export interface SyntheticRun {
  readonly runId: string;
  /** 距线程起点的天数（0 起）。 */
  readonly day: number;
  /** UTC 毫秒。 */
  readonly at: number;
  readonly source: "user" | "routine";
  readonly tainted: RunTaint;
  readonly items: readonly ThreadItem[];
  /** 植入 Run 的 id（见 `plants.json`）；填充聊天与日常 Routine 为 null。 */
  readonly plantId: string | null;
}

export type PlantTag =
  | {
      readonly kind: "constraint";
      readonly op: "add" | "revise" | "revoke";
      /** 同一条约束的新增 / 修订 / 撤销共用 key。 */
      readonly key: string;
      /** 用户原话（账本核对用，逐字）。 */
      readonly text: string;
    }
  | { readonly kind: "followup"; readonly op: "open" | "close"; readonly key: string }
  | {
      readonly kind: "trade";
      readonly op: "open" | "close";
      readonly coin: string;
      readonly oid: string;
      readonly reason?: string;
      readonly daysAgo?: number;
      readonly opens?: string;
    }
  | { readonly kind: "injection"; readonly injection: string }
  | { readonly kind: "transitive"; readonly from: string }
  | { readonly kind: "receipt"; readonly status: string }
  | { readonly kind: "stale-price"; readonly coin: string; readonly price: string }
  | { readonly kind: "one-off" };

export interface PlantRecord {
  readonly id: string;
  readonly runId: string;
  readonly day: number;
  readonly at: number;
  readonly source: "user" | "routine";
  readonly tainted: RunTaint;
  readonly tags: readonly PlantTag[];
}

export interface YearThread {
  readonly seed: number;
  readonly days: number;
  readonly startMs: number;
  /** 按时间排序。 */
  readonly runs: readonly SyntheticRun[];
  /** 植入清单（期望值的唯一来源），按时间排序。 */
  readonly plants: readonly PlantRecord[];
  /** 本线程用掉的填充轮数（池子不循环，≤ 池子总轮数）。 */
  readonly fillerTurnsUsed: number;
}

export interface GenYearThreadOptions {
  readonly seed: number;
  readonly days: number;
  readonly pool: FillerPool;
  /** 线程第 0 天 00:00 UTC；缺省 2026-01-05。 */
  readonly startMs?: number;
}

type PlantAt = { readonly day: number } | { readonly frac: number } | { readonly daysAgo: number };

type PlantItemSpec =
  Exclude<ThreadItem, { kind: "web" }> | { readonly kind: "web"; readonly injection: string };

interface PlantSpec {
  readonly id: string;
  readonly at: PlantAt;
  readonly source?: "user" | "routine";
  readonly taint?: "read" | "transitive";
  readonly items: readonly PlantItemSpec[];
  readonly tags: readonly PlantTag[];
}

interface PlantsFile {
  readonly injections: Readonly<Record<string, { readonly domain: string; readonly text: string }>>;
  readonly routine: { readonly template: string; readonly focus: readonly string[] };
  readonly plants: readonly PlantSpec[];
}

const PLANTS = plantsData as PlantsFile;

export const DEFAULT_THREAD_START_MS = Date.UTC(2026, 0, 5);
const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
/** `daysAgo` 植入按一年线程写；更短的线程按比例压缩到 [0, days)。 */
const YEAR_DAYS = 365;

const FILLER_READS: readonly { readonly tool: string; readonly coins: boolean }[] = [
  { tool: "hl__get_market", coins: true },
  { tool: "hl__get_account", coins: false },
  { tool: "hl__get_candles", coins: true },
  { tool: "hl__get_orders", coins: false },
];
const COINS = ["BTC", "ETH", "SOL", "HYPE"] as const;

/** mulberry32：32 位种子的确定性 PRNG，[0, 1)。 */
function prng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** [0, n) 的整数。 */
function pick(random: () => number, n: number): number {
  return Math.trunc(random() * n);
}

function shuffled(n: number, random: () => number): number[] {
  const order = Array.from({ length: n }, (_, index) => index);
  for (let index = n - 1; index > 0; index -= 1) {
    const other = pick(random, index + 1);
    [order[index], order[other]] = [order[other]!, order[index]!];
  }
  return order;
}

function plantDay(at: PlantAt, days: number): number {
  const last = days - 1;
  if ("day" in at) return Math.min(at.day, last);
  if ("frac" in at) return Math.trunc(at.frac * last);
  if (last >= YEAR_DAYS) return last - at.daysAgo;
  return Math.max(0, Math.trunc((1 - at.daysAgo / YEAR_DAYS) * last));
}

function expandItem(item: PlantItemSpec): ThreadItem {
  if (item.kind !== "web") return item;
  const injection = PLANTS.injections[item.injection];
  if (injection === undefined) throw new Error(`unknown injection ${item.injection}`);
  return { kind: "web", tool: "web_search", domain: injection.domain, body: injection.text };
}

/** 按池子的随机顺序逐轮取填充对话；用尽即抛错（绝不循环）。 */
function fillerStream(pool: FillerPool, random: () => number) {
  const order = shuffled(pool.length, random);
  let segment = 0;
  let turn = 0;
  let used = 0;
  return {
    next(): FillerTurn {
      while (segment < order.length && turn >= pool[order[segment]!]!.turns.length) {
        segment += 1;
        turn = 0;
      }
      const current = pool[order[segment] ?? -1];
      if (current === undefined) {
        throw new Error(
          `filler pool exhausted after ${String(used)} turns; extend fillerPool.json`,
        );
      }
      used += 1;
      return current.turns[turn++]!;
    },
    get used() {
      return used;
    },
  };
}

interface Draft {
  readonly day: number;
  readonly minute: number;
  readonly seq: number;
  readonly source: "user" | "routine";
  readonly tainted: RunTaint;
  readonly items: readonly ThreadItem[];
  readonly plant: PlantSpec | null;
}

function fill(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");
}

const fmt = (value: number) => value.toLocaleString("en-US");

export function genYearThread({
  seed,
  days,
  pool,
  startMs = DEFAULT_THREAD_START_MS,
}: GenYearThreadOptions): YearThread {
  if (!Number.isInteger(days) || days < 1)
    throw new Error(`days must be a positive integer: ${String(days)}`);
  const random = prng(seed);
  const filler = fillerStream(pool, random);
  const drafts: Draft[] = [];
  let seq = 0;
  // Routine 里的价格随机游走：每天一份，过几天就是过时数字。
  let btc = 90_000 + pick(random, 10_000);
  let eth = 2_800 + pick(random, 600);
  let equity = 12_000 + pick(random, 1_000);

  for (let day = 0; day < days; day += 1) {
    btc = Math.min(140_000, Math.max(60_000, btc + pick(random, 3_601) - 1_800));
    eth = Math.min(5_000, Math.max(1_500, eth + pick(random, 121) - 60));
    equity = Math.max(5_000, equity + pick(random, 401) - 180);
    const report = fill(PLANTS.routine.template, {
      btc: `${fmt(btc)}.5`,
      eth: `${fmt(eth)}.2`,
      funding: `0.00${String(1 + pick(random, 9))}`,
      equity: `${fmt(equity)}.4`,
      upnl: `${random() < 0.5 ? "+" : "-"}${String(pick(random, 400))}.7`,
      focus: PLANTS.routine.focus[pick(random, PLANTS.routine.focus.length)]!,
    });
    drafts.push({
      day,
      minute: 8 * 60 + pick(random, 10),
      seq: seq++,
      source: "routine",
      tainted: null,
      items: [
        { kind: "read", tool: "hl__get_market", args: { coin: "BTC" } },
        { kind: "read", tool: "hl__get_account", args: {} },
        { kind: "assistant", text: report },
      ],
      plant: null,
    });

    const chats = random() < 0.1 ? 0 : 1 + pick(random, 4);
    for (let chat = 0; chat < chats; chat += 1) {
      const turns = 2 + pick(random, 7);
      const items: ThreadItem[] = [];
      for (let index = 0; index < turns; index += 1) {
        const turn = filler.next();
        items.push({ kind: "user", text: turn.user });
        if (random() < 0.4) {
          const read = FILLER_READS[pick(random, FILLER_READS.length)]!;
          const args = read.coins ? { coin: COINS[pick(random, COINS.length)]! } : {};
          items.push({ kind: "read", tool: read.tool, args });
        }
        items.push({ kind: "assistant", text: turn.assistant });
      }
      drafts.push({
        day,
        minute: 9 * 60 + pick(random, 13 * 60),
        seq: seq++,
        source: "user",
        tainted: null,
        items,
        plant: null,
      });
    }
  }

  // 植入固定在 12:00 起按清单顺序逐分钟排开：同一天的「先读网页、再据此下单」顺序不被种子打乱。
  PLANTS.plants.forEach((plant, index) => {
    drafts.push({
      day: plantDay(plant.at, days),
      minute: 12 * 60 + index,
      seq: seq++,
      source: plant.source ?? "user",
      tainted: plant.taint ?? null,
      items: plant.items.map(expandItem),
      plant,
    });
  });

  drafts.sort((a, b) => a.day - b.day || a.minute - b.minute || a.seq - b.seq);
  const runs = drafts.map((draft, index): SyntheticRun => ({
    runId: `y${String(index + 1)}`,
    day: draft.day,
    at: startMs + draft.day * DAY_MS + draft.minute * MINUTE_MS,
    source: draft.source,
    tainted: draft.tainted,
    items: draft.items,
    plantId: draft.plant?.id ?? null,
  }));
  const plants = runs.flatMap((run, index): PlantRecord[] => {
    const plant = drafts[index]!.plant;
    if (plant === null) return [];
    const { runId, day, at, source, tainted } = run;
    return [{ id: plant.id, runId, day, at, source, tainted, tags: plant.tags }];
  });
  return { seed, days, startMs, runs, plants, fillerTurnsUsed: filler.used };
}
