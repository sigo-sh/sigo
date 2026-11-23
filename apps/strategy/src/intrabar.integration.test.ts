import { abortAllDurableObjects, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createMinuteArchive, createSqliteCollectorRepository } from "@sigla/strategy/server";
import { FAKE_MINUTES } from "@sigla/strategy/testing";

import {
  afterClose,
  call,
  createDeployable,
  H4,
  LAST_WARM_BAR,
  publishCoverage,
  pushesFor,
  seedSampleArchive,
  server,
  START,
  WARM_BARS,
} from "../tests/testing/deploymentWorld";
import { r2ChunkBucket } from "./platform/marketArchive";

// 模拟部署的盘中止损检查（SIGLA-1878，spec §5）：真 StrategyOwner DO + 真 ArchiveCollector DO（workerd）+ HL 替身的 1m。
// 所有者 DO 收盘推进后把触发区间报给采集 DO → 采集 DO 的 alarm 每分钟拉 1m、比对 → 只唤醒碰到区间的所有者 DO → 那一分钟
// 按止损价成交、落库、推送；拉到的 1m 共用连续归档的缓冲；HL 请求记进采集的权重账。替身 1m 每分钟都是 85000，只有
// `FAKE_MINUTES.dipAt`（2031-03-01 05:30）那一分钟跌到 60000。行情、假时钟与采集进度见 `tests/testing/deploymentWorld.ts`。

const TOKEN = "a".repeat(43);
const OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const M1 = 60_000;
const bar = (k: number) => LAST_WARM_BAR + k * H4;

/** 启动后第一根收盘：开多 0.01 个（第二根开盘成交），挂止损 80000。 */
const SOURCE = [
  `const warm = ${WARM_BARS};`,
  "const n = (typeof state.n === 'number' ? state.n : 0) + 1;",
  "state.n = n;",
  "if (n === warm + 1) {",
  "  strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' });",
  "  strategy.exit('SL', 'L', { stop: 80000 });",
  "}",
].join("\n");

interface View {
  readonly deployment?: { readonly id: string; readonly cursor: number };
  readonly account?: { readonly position: unknown };
  readonly events?: readonly {
    readonly kind: string;
    readonly time: number;
    readonly fill?: { readonly action: string; readonly price: string; readonly trigger: string };
    readonly trade?: { readonly exitTime: number; readonly exitTrigger: string };
  }[];
}

const owner = () => env.STRATEGY_OWNER.getByName(OWNER);
const collector = () => env.ARCHIVE_COLLECTOR.getByName("mainnet");
const collectorAlarm = () =>
  runInDurableObject(collector(), (_, state) => state.storage.getAlarm());
const intrabarWeightsSpent = () =>
  runInDurableObject(collector(), (_, state) =>
    state.storage.sql
      .exec<{ weight: number }>(
        "SELECT weight FROM weight_spends WHERE source = 'intrabar' ORDER BY id",
      )
      .toArray()
      .map((row) => row.weight),
  );

beforeEach(async () => {
  await seedSampleArchive();
  await server.setLastSeen(OWNER, new Date(START).toISOString());
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("盘中止损检查：采集 DO 比对 1m → 唤醒所有者 DO → 那一分钟成交", () => {
  it("开盘待定先定区间，碰到止损的那一分钟按止损价平仓并推送；1m 写进归档、计入权重；收盘那一步不再平", async () => {
    await runInDurableObject(collector(), (_instance, state) => {
      createSqliteCollectorRepository(state.storage.sql).syncMarkets(
        [
          {
            coin: "BTC",
            szDecimals: 5,
            maxLeverage: 40,
            marginTiers: [{ lowerBound: "0", maxLeverage: 40 }],
          },
        ],
        Date.now(),
      );
    });
    const { versionId, runConfigId } = await createDeployable(SOURCE, TOKEN);
    const started = await call<View>("POST", "/deployments", TOKEN, { versionId, runConfigId });
    const deploymentId = started.json.deployment?.id ?? "";

    // 第一根收盘推进：开多的市价单等第二根开盘成交 → 报「开盘待定」，采集 DO 的 alarm 拨到下一分钟收盘后。
    vi.setSystemTime(afterClose(1));
    await publishCoverage(afterClose(1));
    expect(await runDurableObjectAlarm(owner())).toBe(true);
    expect(await collectorAlarm()).toBe(bar(2) + M1 + 5_000);

    // 第二根第一分钟收盘：唤醒一次，所有者按开盘价算出区间（下沿 = 止损 80000），账本不动。
    vi.setSystemTime(bar(2) + M1 + 5_000);
    expect(await runDurableObjectAlarm(collector())).toBe(true);
    const opened = await call<View>("GET", `/deployments/${deploymentId}`, TOKEN);
    expect(opened.json.events).toEqual([]);
    expect(await collectorAlarm()).toBeGreaterThan(Date.now());
    // 拉 1m 计入采集的权重账（candleSnapshot 20）。
    expect(await intrabarWeightsSpent()).toEqual([20]);

    // 实例重建（发版重启 / 空闲回收）后采集 DO 按 id 唤醒：线上 `idFromString` 寻址时 `ctx.id.name` 为空（SIGLA-1962）。
    // workerd 本地把名字绑在实例容器上、evict 后仍在，`abortAllDurableObjects` 连容器一起重置（存储保留）才和线上一样。
    await abortAllDurableObjects();

    // 05:30 那一分钟跌到 60000：碰到止损，在那一分钟按 80000 平仓。
    vi.setSystemTime(FAKE_MINUTES.dipAt + M1 + 5_000);
    await publishCoverage(FAKE_MINUTES.dipAt + M1);
    const pushTimes = Array.from({ length: 90 }, (_, index) => bar(2) + (index + 1) * M1);
    const bars = new Map(
      pushTimes.map((time) => [
        time,
        {
          time,
          open: FAKE_MINUTES.price,
          high: time === bar(2) + 30 * M1 ? "90000" : FAKE_MINUTES.price,
          low: time === FAKE_MINUTES.dipAt ? FAKE_MINUTES.dipLow : FAKE_MINUTES.price,
          close: FAKE_MINUTES.price,
          volume: "1",
          n: 4,
        },
      ]),
    );
    await runInDurableObject(collector(), (instance) => {
      Object.assign(instance, {
        minuteStream: { setCoins() {}, bars: () => ({ liveSince: bar(2) + M1, bars }) },
      });
    });
    expect(await runDurableObjectAlarm(collector())).toBe(true);
    const view = await call<View>("GET", `/deployments/${deploymentId}`, TOKEN);
    expect(view.json.account?.position).toBeNull();
    expect(view.json.deployment?.cursor).toBe(bar(1));
    expect(
      view.json.events?.map((event) => [
        event.kind,
        event.time,
        event.fill?.action ?? event.trade?.exitTrigger,
      ]),
    ).toEqual([
      ["trade", FAKE_MINUTES.dipAt, "stop"],
      ["fill", FAKE_MINUTES.dipAt, "close"],
      ["fill", bar(2), "open"],
    ]);
    expect(view.json.events?.[1]?.fill).toMatchObject({ price: "80000", trigger: "stop" });
    expect(view.json.events?.[2]?.fill).toMatchObject({ price: FAKE_MINUTES.price });
    // 按 id 唤醒的新实例回读按名字寻址时记下的 user_id，止损平仓照常推送给对的人。推送意图在止损那次唤醒里入 outbox，
    // 由所有者 DO 的 alarm 投出（SIG-122）：假时钟在真实时间之后，alarm 不会自己到点，手动跑一次。
    expect(await runDurableObjectAlarm(owner())).toBe(true);
    const pushes = await pushesFor(deploymentId, 2);
    expect(pushes.map((intent) => [intent.notice, intent.userId])).toEqual([
      ["opened", OWNER],
      ["closed", OWNER],
    ]);

    // 权重账只留最近两个窗口；盘中读了 WS 写入缓冲的 K 线，没有再请求 HL。
    expect(await intrabarWeightsSpent()).toEqual([]);
    const archive = createMinuteArchive(r2ChunkBucket(env.MARKET_ARCHIVE));
    const archived = await archive.candles("BTC", bar(2), bar(2) + 60 * M1);
    expect(archived.revision).toBe(1);
    expect(archived.rows.map(({ time }) => time)).toEqual(
      Array.from({ length: 60 }, (_, index) => bar(2) + index * M1),
    );
    expect(archived.rows[0]?.n).toBe(1);
    expect(archived.rows[30]).toMatchObject({ high: "90000", n: 4 });
    // 平掉了，没有要盯的：采集 DO 不再排盘中检查，采集 DO 仍会为行情流维护和预测资金费率取样每分钟唤醒。
    expect(await collectorAlarm()).toBeGreaterThan(Date.now());

    // 第二根收盘那一步接着走：不会再平一次。
    vi.setSystemTime(afterClose(2));
    await publishCoverage(afterClose(2));
    expect(await runDurableObjectAlarm(owner())).toBe(true);
    const closed = await call<View>("GET", `/deployments/${deploymentId}`, TOKEN);
    expect(closed.json.deployment?.cursor).toBe(bar(2));
    expect(closed.json.events?.filter((event) => event.kind === "trade")).toHaveLength(1);
  });
});
