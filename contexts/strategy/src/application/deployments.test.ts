import { describe, expect, it } from "vitest";

import { bucketStart } from "../domain/archive/aggregation";
import { MAX_ACTIVE_DEPLOYMENTS } from "../domain/deployment/lifecycle";
import { TIMEFRAME_MS } from "../domain/value-objects/timeframe";
import { SYNTHETIC_15M } from "../testing/deploymentArchive";
import {
  afterClose,
  countingSource,
  createDeploymentHarness as createHarness,
  H4,
  LAST_WARM_BAR,
  START,
} from "./__fixtures__/deploymentHarness";
import { createInProcessSandbox } from "./__fixtures__/inProcessSandbox";
import {
  deploymentEquity,
  deploymentEvents,
  deploymentView,
  listDeployments,
  nextDeploymentWake,
} from "./deployments";
import type { ScriptSandbox } from "./ports";
import { quotaUsage } from "./quota";
import { createRunConfig } from "./strategyScripts";

// 模拟部署用例（spec §5，SIGLA-1877）：启动（历史预热）→ 每根收盘推进一步（归档没到就稍后、漏掉的一次补跑、资金费等一等、
// 出错作废这根）→ 停止（按最近 15m 收盘价平仓）→ 查询。装配见 `__fixtures__/deploymentHarness.ts`。

const M15 = TIMEFRAME_MS["15m"];
const H1 = TIMEFRAME_MS["1h"];

describe("启动", () => {
  it("用归档里启动前已收盘的 K 线预热；模拟资金默认 10,000（覆盖运行配置的初始资金）；运行配置快照在部署上", async () => {
    const harness = createHarness();
    const deployment = await harness.start();
    expect(deployment).toMatchObject({
      status: "running",
      startedAt: START,
      stoppedAt: null,
      cursor: LAST_WARM_BAR,
      nextRunAt: afterClose(1),
      config: { coin: "BTC", interval: "4h", initialCapital: "10000" },
    });
    const view = deploymentView(harness.deps, deployment.id);
    expect(view?.account).toMatchObject({ cash: "10000", equity: "10000", position: null });
    expect(view?.events).toEqual([]);
    expect(harness.reports.at(-1)?.coins).toEqual(["BTC"]);
  });

  it("可以指定模拟资金", async () => {
    const harness = createHarness();
    const deployment = await harness.start(countingSource(), { capital: "2500" });
    expect(deployment.config.initialCapital).toBe("2500");
  });

  it("预热时脚本出错：不启动，带出错位置", async () => {
    const harness = createHarness();
    const result = await harness.runner.start({
      versionId: harness.version(
        "const n = close.at(0);\nif (n > 0) {\n  const b: any = null;\n  b.call(n);\n}",
      ),
      runConfigId: harness.runConfigId,
    });
    expect(result).toMatchObject({
      ok: false,
      error: "script_failed",
      failure: { code: "runtime_error", location: { line: 4, column: 5 } },
    });
    expect(nextDeploymentWake(harness.deps)).toBeNull();
  });

  it("版本 / 运行配置不存在；归档里没有这个币的 K 线；杠杆超过上限", async () => {
    const harness = createHarness();
    const versionId = harness.version(countingSource());
    expect(
      await harness.runner.start({ versionId: "nope", runConfigId: harness.runConfigId }),
    ).toEqual({
      ok: false,
      error: "version_not_found",
    });
    expect(await harness.runner.start({ versionId, runConfigId: "nope" })).toEqual({
      ok: false,
      error: "run_config_not_found",
    });
    const configOf = (overrides: object) => {
      const stored = createRunConfig(harness.deps, harness.scriptId, {
        coin: "BTC",
        interval: "4h",
        leverage: 1,
        initialCapital: "1000",
        params: {},
        costs: { slippageBps: 0, hlFeeRate: "0" },
        ...overrides,
      });
      if (stored === null) throw new Error("run config not created");
      return stored.id;
    };
    expect(
      await harness.runner.start({ versionId, runConfigId: configOf({ coin: "ETH" }) }),
    ).toEqual({
      ok: false,
      error: "no_market_data",
    });
    expect(
      await harness.runner.start({ versionId, runConfigId: configOf({ interval: "1h" }) }),
    ).toEqual({
      ok: false,
      error: "no_market_data",
    });
    expect(
      await harness.runner.start({ versionId, runConfigId: configOf({ leverage: 50 }) }),
    ).toEqual({
      ok: false,
      error: "leverage_exceeds_market",
    });
  });
});

describe("每根收盘推进一步", () => {
  it("模拟部署只在交易根向 outbox 提交通知，静音后继续推进", async () => {
    const harness = createHarness();
    const deployment = await harness.start('strategy.notify("first"); strategy.notify("second");');
    expect(harness.notices).toEqual([]);
    await harness.advanceTo(afterClose(1));
    expect(harness.notices).toEqual([
      {
        kind: "rule_notification",
        deploymentId: deployment.id,
        coin: "BTC",
        scriptName: "counting",
        time: LAST_WARM_BAR + 2 * H4,
      },
    ]);
    await harness.runner.mute(deployment.id, true);
    await harness.advanceTo(afterClose(2));
    expect(harness.notices).toHaveLength(1);
    expect(harness.deps.deployments.eventsOfKind(deployment.id, "rule_notification")).toEqual(
      [2, 3].flatMap((bar) =>
        ["first", "second"].map((ruleId) => ({
          kind: "rule_notification",
          time: LAST_WARM_BAR + bar * H4,
          ruleId,
        })),
      ),
    );
    expect(deploymentView(harness.deps, deployment.id)?.account.position).toBeNull();
  });

  it("收盘后取归档里那根推进：预热期发的单子不算，启动后第一根发的单子下一根开盘成交，每根记权益点", async () => {
    const harness = createHarness();
    const deployment = await harness.start();
    await harness.advanceTo(afterClose(1));
    expect(deploymentView(harness.deps, deployment.id)?.deployment).toMatchObject({
      cursor: LAST_WARM_BAR + H4,
      nextRunAt: afterClose(2),
    });
    await harness.advanceTo(afterClose(2));
    const view = deploymentView(harness.deps, deployment.id);
    expect(view?.events.map((event) => [event.kind, event.time])).toEqual([
      ["fill", LAST_WARM_BAR + 2 * H4],
    ]);
    expect(view?.account.position).toMatchObject({ entryId: "L", direction: "long" });
    expect(deploymentEquity(harness.deps, deployment.id)?.map((point) => point.time)).toEqual([
      LAST_WARM_BAR + 2 * H4,
      LAST_WARM_BAR + 3 * H4,
    ]);
  });

  it("漏掉的收盘（发版重启后 alarm 晚到）一次补跑，按顺序推进", async () => {
    const harness = createHarness();
    const deployment = await harness.start();
    await harness.advanceTo(afterClose(5));
    const view = deploymentView(harness.deps, deployment.id);
    expect(view?.deployment.cursor).toBe(LAST_WARM_BAR + 5 * H4);
    expect(view?.events.map((event) => event.kind)).toEqual(["trade", "fill", "fill"]);
    expect(deploymentEquity(harness.deps, deployment.id)).toHaveLength(5);
  });

  it("归档还没收录这根：不推进，30 秒后再看", async () => {
    const harness = createHarness();
    const deployment = await harness.start();
    harness.at(afterClose(1));
    await harness.runner.advance();
    expect(deploymentView(harness.deps, deployment.id)?.deployment).toMatchObject({
      cursor: LAST_WARM_BAR,
      nextRunAt: afterClose(1) + 30_000,
    });
    expect(nextDeploymentWake(harness.deps)).toBe(afterClose(1) + 30_000);
  });

  it("这根时段内的资金费还没收录：等；收盘 30 分钟后还没有就不等了（缺的整点不收付）", async () => {
    const harness = createHarness();
    const deployment = await harness.start();
    const close = LAST_WARM_BAR + 2 * H4;
    await harness.advanceTo(afterClose(1), close - 2 * H1);
    expect(deploymentView(harness.deps, deployment.id)?.deployment.cursor).toBe(LAST_WARM_BAR);
    await harness.advanceTo(close + 31 * 60_000, close - 2 * H1);
    expect(deploymentView(harness.deps, deployment.id)?.deployment.cursor).toBe(LAST_WARM_BAR + H4);
  });

  it("启动时归档落后、补上来的那几根只预热：不交易，也不等资金费", async () => {
    const harness = createHarness();
    harness.publish(LAST_WARM_BAR);
    const startedAt = LAST_WARM_BAR + H4 + 5 * 60_000;
    harness.at(startedAt);
    const deployment = await harness.start();
    expect(deployment.cursor).toBe(LAST_WARM_BAR - H4);
    // 03-01 00:00 收盘的那根收录了，它时段里的资金费还没有；收盘才 6 分钟——交易的根会等，预热的根不等。
    await harness.advanceTo(startedAt + 60_000, LAST_WARM_BAR);
    const view = deploymentView(harness.deps, deployment.id);
    expect(view?.deployment.cursor).toBe(LAST_WARM_BAR);
    expect(deploymentEquity(harness.deps, deployment.id)).toEqual([]);
  });

  it("某根求值出错：记下错误（带源码位置），这根作废，下一根照常推进", async () => {
    const harness = createHarness();
    const deployment = await harness.start(
      countingSource("if (n === warm + 2) {\n  const b: any = null;\n  b.call(n);\n}"),
    );
    await harness.advanceTo(afterClose(3));
    const view = deploymentView(harness.deps, deployment.id);
    expect(view?.deployment.cursor).toBe(LAST_WARM_BAR + 3 * H4);
    // 出错那根的 state 没记上：第 3 根 n 还是 warm + 2，又出错一次（连续出错自动暂停是 SIGLA-1879）。新的在前。
    const errors = view?.events.filter((event) => event.kind === "error") ?? [];
    expect(errors.map((event) => event.time)).toEqual([
      LAST_WARM_BAR + 3 * H4,
      LAST_WARM_BAR + 2 * H4,
    ]);
    expect(errors[1]).toMatchObject({
      error: { code: "runtime_error", location: { line: 9, column: 5 } },
    });
  });

  it("沙箱把求值掐掉（超 CPU）：同样作废这根、记下原因，接着推进", async () => {
    const inner = createInProcessSandbox();
    let steps = 0;
    const sandbox: ScriptSandbox = {
      ...inner,
      step: async (request) => {
        steps += 1;
        if (steps === 2) {
          return {
            ok: false,
            error: {
              code: "cpu_limit_exceeded",
              message: "stopped",
              barTime: null,
              location: null,
            },
          };
        }
        return inner.step(request);
      },
    };
    const harness = createHarness({ sandbox });
    const deployment = await harness.start();
    await harness.advanceTo(afterClose(3));
    const view = deploymentView(harness.deps, deployment.id);
    expect(view?.deployment.cursor).toBe(LAST_WARM_BAR + 3 * H4);
    expect(view?.events.filter((event) => event.kind === "error")).toMatchObject([
      {
        time: LAST_WARM_BAR + 2 * H4,
        error: { code: "cpu_limit_exceeded", barTime: LAST_WARM_BAR + 2 * H4 },
      },
    ]);
  });
});

describe("停止", () => {
  it("按最近一根已收盘 15m 的收盘价平仓，归档结果；之后不再推进，alarm 不再为它挂", async () => {
    const harness = createHarness();
    const deployment = await harness.start();
    await harness.advanceTo(afterClose(2));
    const stopAt = afterClose(2) + 7 * 60_000;
    harness.at(stopAt);
    const stopped = await harness.runner.stop(deployment.id);
    expect(stopped).toMatchObject({
      ok: true,
      deployment: { status: "stopped", stoppedAt: stopAt, nextRunAt: null },
    });
    // 最近一根已收盘的 15m：stopAt 之前收盘的那根，收盘价 = 84000 + 它在合成序列里的序号。
    const lastClosed = bucketStart(stopAt, "15m") - M15;
    const expected = SYNTHETIC_15M.firstClose + (lastClosed - SYNTHETIC_15M.from) / M15;
    const view = deploymentView(harness.deps, deployment.id);
    expect(view?.events[0]).toMatchObject({ kind: "stopped", time: stopAt, reason: "user" });
    expect(view?.events[1]).toMatchObject({
      kind: "trade",
      trade: {
        exitOrderId: "deployment_stop",
        exitPrice: String(expected),
        exitReason: "deployment stopped",
      },
    });
    expect(view?.account.position).toBeNull();
    expect(nextDeploymentWake(harness.deps)).toBeNull();
    expect(harness.reports.at(-1)?.coins).toEqual([]);
    await harness.advanceTo(afterClose(4));
    expect(deploymentView(harness.deps, deployment.id)?.deployment.cursor).toBe(
      LAST_WARM_BAR + 2 * H4,
    );
  });

  it("最近一小时没有收盘的 15m（采集落后）：不按陈旧价格平仓，停止失败 no_price，部署照常运行", async () => {
    const harness = createHarness();
    const deployment = await harness.start();
    harness.at(Date.UTC(2025, 2, 3, 5));
    expect(await harness.runner.stop(deployment.id)).toEqual({ ok: false, error: "no_price" });
    expect(deploymentView(harness.deps, deployment.id)?.deployment.status).toBe("running");
  });

  it("alarm 推进到一半来了停止：停止排在推进之后，推进的落库不会盖掉停止", async () => {
    const inner = createInProcessSandbox();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let held = false;
    const sandbox: ScriptSandbox = {
      ...inner,
      step: async (request) => {
        if (!held) {
          held = true;
          await gate;
        }
        return inner.step(request);
      },
    };
    const harness = createHarness({ sandbox });
    const deployment = await harness.start();
    harness.at(afterClose(2));
    harness.publish(afterClose(2));
    const advancing = harness.runner.advance();
    const stopping = harness.runner.stop(deployment.id);
    release();
    await advancing;
    expect(await stopping).toMatchObject({
      ok: true,
      deployment: { status: "stopped", cursor: LAST_WARM_BAR + 2 * H4, nextRunAt: null },
    });
    const view = deploymentView(harness.deps, deployment.id);
    expect(view?.account.position).toBeNull();
    expect(view?.events.slice(0, 2)).toMatchObject([
      { kind: "stopped", reason: "user" },
      { kind: "trade", trade: { exitOrderId: "deployment_stop" } },
    ]);
  });

  it("不存在 → not found；已停止 → 原样返回", async () => {
    const harness = createHarness();
    expect(await harness.runner.stop("nope")).toEqual({ ok: false, error: "deployment_not_found" });
    const deployment = await harness.start();
    const first = await harness.runner.stop(deployment.id);
    expect(await harness.runner.stop(deployment.id)).toEqual(first);
  });
});

describe("调度", () => {
  it("下一次唤醒取名下运行中部署最早的那个；停掉的不算", async () => {
    const harness = createHarness();
    await harness.start();
    harness.at(afterClose(1));
    await harness.runner.advance(); // 归档还没收录：30 秒后再看
    const late = await harness.start(); // 同样停在启动前最后一根：现在就该推进
    expect(nextDeploymentWake(harness.deps)).toBe(afterClose(1));
    await harness.runner.stop(late.id);
    expect(nextDeploymentWake(harness.deps)).toBe(afterClose(1) + 30_000);
  });
});

describe("部署列表（SIGLA-1976）：新启动的在前，带账户，按状态筛，游标翻页", () => {
  it("同一时刻启动的按落库先后倒序；active = 运行中 + 暂停中；游标不存在 → 空", async () => {
    const harness = createHarness();
    const first = await harness.start();
    const second = await harness.start();
    const third = await harness.start();
    await harness.runner.pause(second.id);
    await harness.runner.stop(first.id);
    const ids = (page: { readonly items: readonly { readonly deployment: { id: string } }[] }) =>
      page.items.map((item) => item.deployment.id);

    const page1 = listDeployments(harness.deps, { limit: 2 });
    expect(ids(page1)).toEqual([third.id, second.id]);
    expect(page1.nextBefore).toBe(second.id);
    const page2 = listDeployments(harness.deps, { limit: 2, before: second.id });
    expect(ids(page2)).toEqual([first.id]);
    expect(page2.nextBefore).toBeNull();

    expect(ids(listDeployments(harness.deps, { limit: 20, status: "active" }))).toEqual([
      third.id,
      second.id,
    ]);
    expect(ids(listDeployments(harness.deps, { limit: 20, status: "stopped" }))).toEqual([
      first.id,
    ]);
    expect(ids(listDeployments(harness.deps, { limit: 20, before: crypto.randomUUID() }))).toEqual(
      [],
    );
    expect(page1.items[0]).toMatchObject({
      deployment: { status: "running" },
      account: { cash: "10000", equity: "10000", position: null },
      // 交易页的实盘部署行写「策略名 · vN」（SIGLA-2055）；harness 每次启动都存一个新版本，第三个部署跑第 3 版
      scriptName: "counting",
      versionNumber: 3,
    });
  });

  it("配额读数：活跃部署（运行中 + 暂停中）数 / 上限，停掉的不算", async () => {
    const harness = createHarness();
    const first = await harness.start();
    const second = await harness.start();
    await harness.start();
    await harness.runner.pause(second.id);
    await harness.runner.stop(first.id);
    expect(quotaUsage(harness.deps).deployments).toEqual({
      active: 2,
      limit: MAX_ACTIVE_DEPLOYMENTS,
    });
  });
});

describe("部署事件翻页（SIGLA-1976）：新的在前，带编号，按种类筛", () => {
  it("翻页拼起来 = 全部事件；按种类筛只留成交记录；查询接口的最近事件不变", async () => {
    const harness = createHarness();
    const deployment = await harness.start();
    await harness.advanceTo(afterClose(4));
    await harness.runner.pause(deployment.id);
    await harness.runner.resume(deployment.id);

    const all = deploymentEvents(harness.deps, deployment.id, { limit: 100 });
    if (all === null) throw new Error("deployment not found");
    const kinds = all.items.map((event) => event.kind);
    expect(kinds).toEqual(expect.arrayContaining(["resumed", "paused", "trade", "fill"]));
    expect(all.items.map((event) => event.seq)).toEqual(
      Array.from({ length: all.items.length }, (_, index) => all.items.length - index),
    );
    expect(all.nextBefore).toBeNull();

    const paged = [];
    let before: number | undefined;
    for (;;) {
      const page = deploymentEvents(harness.deps, deployment.id, { limit: 2, before });
      if (page === null) throw new Error("deployment not found");
      paged.push(...page.items);
      if (page.nextBefore === null) break;
      before = Number(page.nextBefore);
    }
    expect(paged).toEqual(all.items);

    const trading = deploymentEvents(harness.deps, deployment.id, {
      limit: 100,
      kind: ["fill", "trade"],
    });
    expect(trading?.items).toEqual(
      all.items.filter((event) => event.kind === "fill" || event.kind === "trade"),
    );
    expect(deploymentView(harness.deps, deployment.id)?.events).toEqual(
      all.items.map(({ seq: _seq, ...event }) => event),
    );
    expect(deploymentEvents(harness.deps, "nope", { limit: 20 })).toBeNull();
  });
});
