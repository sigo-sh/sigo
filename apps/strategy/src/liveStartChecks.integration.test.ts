import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DeploymentDeps } from "@sigla/strategy/server";
import {
  FakeLiveAccountReader,
  FakeLiveTradingGateway,
  GOLDEN_TEMPLATE_BACKTESTS,
} from "@sigla/strategy/testing";

import {
  afterClose,
  call,
  createDeployable,
  H4,
  LAST_WARM_BAR,
  ORIGIN,
  publishCoverage,
  seedSampleArchive,
  server,
  START,
} from "../tests/testing/deploymentWorld";
import { ARCHIVE_COLLECTOR_NAME } from "./collector/ArchiveCollector";

// 开实盘流程的检查步与入口开关（SIGLA-2053）：真 StrategyOwner DO + 路由；Bot 与 HL 账户换成 fake。

/** tests/fakeServer.js 里的手机会话。 */
const ALICE = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", mobile: "a".repeat(43) };
const BOB = { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", token: "b".repeat(43) };
const CAROL = { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", token: "c".repeat(43) };

/** 在真 StrategyOwner 里打开实盘开关、接上 fake Bot / HL 账户，并备好这个版本的回测。 */
async function enableLive(
  versionId: string,
  runConfigId: string,
  options: {
    readonly user?: { readonly id: string };
    readonly useWorkerAccountReader?: boolean;
  } = {},
) {
  const user = options.user ?? ALICE;
  const gateway = new FakeLiveTradingGateway();
  if (options.useWorkerAccountReader === true) gateway.state.masterAddress = `0x${"c".repeat(40)}`;
  await runInDurableObject(env.STRATEGY_OWNER.getByName(user.id), (instance) => {
    const deps = (instance as unknown as { deploymentDeps: DeploymentDeps }).deploymentDeps;
    Object.assign(deps, {
      live: {
        ...deps.live!,
        enabled: true,
        gateway,
        ...(options.useWorkerAccountReader === true
          ? {}
          : { accounts: new FakeLiveAccountReader() }),
      },
    });
    deps.repository.saveBacktest(
      {
        id: crypto.randomUUID(),
        versionId,
        runConfigId,
        config: deps.repository.getRunConfig(runConfigId)!.config,
        requestedRange: { from: 0, to: 1 },
        range: { from: 0, to: 1 },
        truncated: false,
        dataRevision: 1,
        engineVersion: "test",
        createdAt: START,
        outcome: { status: "completed", result: GOLDEN_TEMPLATE_BACKTESTS["rsi-reversion"].result },
      },
      `live-start-checks:${versionId}`,
    );
  });
  return gateway;
}

beforeEach(async () => {
  await seedSampleArchive();
  // DO 的时钟拨到 2031（样例归档的年份），模拟部署才能预热
  await server.setLastSeen(ALICE.id, new Date(START).toISOString());
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("开实盘检查接口与入口开关（SIGLA-2053）", () => {
  it("普通账户读耗尽时返回重试信息，启动回退到预检，停止能用预留额度", async () => {
    const { versionId, runConfigId } = await createDeployable("state.n = 1;", CAROL.token);
    const reserve = (weight: number) =>
      env.ARCHIVE_COLLECTOR.getByName(ARCHIVE_COLLECTOR_NAME).reserveLiveAccountRead(weight, false);
    const gateway = await enableLive(versionId, runConfigId, {
      user: CAROL,
      useWorkerAccountReader: true,
    });
    const checkPath = `/live-start-checks?versionId=${versionId}&runConfigId=${runConfigId}`;
    const start = () =>
      exports.default.fetch(
        new Request(`${ORIGIN}/v1/deployments`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${CAROL.token}`,
            "Content-Type": "application/json",
            Origin: "https://testnet.sigla.pro",
          },
          body: JSON.stringify({ mode: "live", versionId, runConfigId }),
        }),
      );

    expect(await reserve(556)).toMatchObject({ ok: true });
    expect(await call("GET", checkPath, CAROL.token)).toMatchObject({
      status: 200,
      json: {
        blocked: true,
        problems: expect.arrayContaining([
          { code: "account_unavailable", message: expect.any(String), retryAfter: 60 },
        ]),
      },
    });
    const denied = await start();
    expect(denied.status).toBe(503);
    expect(denied.headers.get("Retry-After")).toBe("60");
    expect(denied.headers.get("Access-Control-Expose-Headers")).toContain("Retry-After");
    expect(await denied.json()).toMatchObject({ error: "ACCOUNT_READ_BUSY", retryAfter: 60 });

    const { maxOrderNotionalUsd } = gateway.state.policy;
    gateway.state.policy.maxOrderNotionalUsd = "1";
    const mixed = await start();
    expect(mixed.status).toBe(422);
    expect(mixed.headers.get("Retry-After")).toBeNull();
    expect(await mixed.json()).toMatchObject({
      reasons: [
        { code: "account_unavailable", retryAfter: 60 },
        { code: "order_notional_exceeded" },
      ],
    });
    gateway.state.policy.maxOrderNotionalUsd = maxOrderNotionalUsd;

    vi.setSystemTime(START + 60_000);
    expect(await reserve(514)).toMatchObject({ ok: true });
    expect(await call("GET", checkPath, CAROL.token)).toMatchObject({
      status: 200,
      json: { blocked: false, problems: [], facts: { account: { availableUsdc: "20000" } } },
    });
    expect(await reserve(2)).toEqual({ ok: false, retryAt: START + 120_000 });
    const started = await start();
    expect(started.status).toBe(201);
    const { deployment } = (await started.json()) as { deployment: { id: string; status: string } };
    expect(deployment.status).toBe("running");
    expect(
      await call("POST", `/deployments/${deployment.id}/stop`, CAROL.token, { position: "keep" }),
    ).toMatchObject({
      status: 200,
      json: { deployment: { status: "stopped" } },
    });
  });

  it("实盘开关默认关闭：配额带 liveEnabled: false，检查接口 403 LIVE_DISABLED", async () => {
    const { versionId, runConfigId } = await createDeployable("state.n = 1;", ALICE.mobile);

    expect(
      (await call<{ liveEnabled: boolean }>("GET", "/quota", ALICE.mobile)).json,
    ).toMatchObject({ liveEnabled: false });
    expect(
      await call(
        "GET",
        `/live-start-checks?versionId=${versionId}&runConfigId=${runConfigId}`,
        ALICE.mobile,
      ),
    ).toMatchObject({ status: 403, json: { error: "LIVE_DISABLED" } });
  });

  it("开关打开：配额带 liveEnabled: true；按版本 + 运行配置、或照抄模拟部署返回检查清单；来源不全、混用、找不到都报错", async () => {
    const { versionId, runConfigId } = await createDeployable("state.n = 1;", ALICE.mobile);
    await enableLive(versionId, runConfigId);

    expect(
      (await call<{ liveEnabled: boolean }>("GET", "/quota", ALICE.mobile)).json,
    ).toMatchObject({ liveEnabled: true });
    const direct = await call<{
      subject: { versionId: string; fromDeploymentId: string | null };
      checks: { code: string; status: string }[];
      blocked: boolean;
    }>("GET", `/live-start-checks?versionId=${versionId}&runConfigId=${runConfigId}`, ALICE.mobile);
    expect(direct.status).toBe(200);
    expect(direct.json).toMatchObject({
      subject: { versionId, fromDeploymentId: null },
      blocked: false,
      // 回测样本偏少只提示、不挡（SIGLA-2271）
      facts: { backtestSample: { days: 0, tradeCount: 6, small: true } },
    });
    expect(direct.json.checks.every((check) => check.status === "pass")).toBe(true);

    const paper = await call<{ deployment: { id: string } }>("POST", "/deployments", ALICE.mobile, {
      versionId,
      runConfigId,
      capital: "1500",
    });
    expect(paper.status).toBe(201);
    expect(
      await call(
        "GET",
        `/live-start-checks?fromDeploymentId=${paper.json.deployment.id}`,
        ALICE.mobile,
      ),
    ).toMatchObject({
      status: 200,
      json: {
        subject: { fromDeploymentId: paper.json.deployment.id, config: { initialCapital: "1500" } },
        facts: { orderNotional: "1500", deployments: { active: 1, limit: 10 } },
      },
    });

    expect(
      (await call("GET", `/live-start-checks?versionId=${versionId}`, ALICE.mobile)).status,
    ).toBe(400);
    expect(
      (
        await call(
          "GET",
          `/live-start-checks?fromDeploymentId=${paper.json.deployment.id}&versionId=${versionId}&runConfigId=${runConfigId}`,
          ALICE.mobile,
        )
      ).status,
    ).toBe(400);
    expect(
      await call("GET", `/live-start-checks?fromDeploymentId=${crypto.randomUUID()}`, ALICE.mobile),
    ).toMatchObject({ status: 404, json: { error: "DEPLOYMENT_NOT_FOUND" } });
  });
});

describe("行情归档延迟（SIG-220）", () => {
  it("实盘检查和两个启动接口一致拒绝落后的行情，追上后模拟、实盘都能启动", async () => {
    const source = await createDeployable("state.n = 1;", ALICE.mobile);
    const gateway = await enableLive(source.versionId, source.runConfigId);
    const owner = env.STRATEGY_OWNER.getByName(ALICE.id);
    const activeBefore = (await owner.quota()).deployments.active;
    const request = { versionId: source.versionId, runConfigId: source.runConfigId };
    const checksPath = `/live-start-checks?${new URLSearchParams(request)}`;
    const reason = {
      code: "no_market_data",
      message: "Market data is behind. Try again in a moment.",
      archiveStale: true,
    };
    await publishCoverage(START - 3 * H4);
    expect(await call("GET", checksPath, ALICE.mobile)).toMatchObject({
      status: 200,
      json: { blocked: true, problems: [reason] },
    });
    expect(
      await call("POST", "/deployments", ALICE.mobile, { ...request, mode: "live" }),
    ).toMatchObject({ status: 422, json: { error: reason.code, reasons: [reason] } });
    expect(await call("POST", "/deployments", ALICE.mobile, request)).toMatchObject({
      status: 422,
      json: { error: "NO_MARKET_DATA", detail: reason.message, archiveStale: true },
    });
    expect(gateway.requests).toEqual([]);
    expect(gateway.grants).toEqual([]);
    expect((await owner.quota()).deployments.active).toBe(activeBefore);

    await publishCoverage(START);
    expect(await call("GET", checksPath, ALICE.mobile)).toMatchObject({
      status: 200,
      json: { blocked: false, problems: [] },
    });
    expect((await call("POST", "/deployments", ALICE.mobile, request)).status).toBe(201);
    expect(
      (await call("POST", "/deployments", ALICE.mobile, { ...request, mode: "live" })).status,
    ).toBe(201);
    expect(gateway.requests.map(({ request }) => request.action.kind)).toEqual(["set_leverage"]);
  });

  it.each(["paper", "live"] as const)(
    "%s 等数超阈值写一次事件，归档补齐后推进，下一次缺根可再记",
    async (mode) => {
      const { id: ownerId, token } = mode === "live" ? CAROL : BOB;
      await server.setLastSeen(ownerId, new Date(START).toISOString());
      const { versionId, runConfigId } = await createDeployable("state.n = 1;", token);
      if (mode === "live") await enableLive(versionId, runConfigId, { user: { id: ownerId } });
      const started = await call<{ deployment: { id: string } }>("POST", "/deployments", token, {
        mode,
        versionId,
        runConfigId,
      });
      expect(started.status).toBe(201);
      const path = `/deployments/${started.json.deployment.id}`;
      const events = () => call("GET", `${path}/events?kind=bars_missing`, token);
      const owner = env.STRATEGY_OWNER.getByName(ownerId);
      const advanceAt = async (at: number) => {
        vi.setSystemTime(at);
        expect(await runDurableObjectAlarm(owner)).toBe(true);
      };
      await advanceAt(afterClose(1));
      expect(await events()).toMatchObject({ status: 200, json: { events: [] } });

      const delayedAt = afterClose(2);
      await advanceAt(delayedAt);
      const waiting = {
        kind: "bars_missing",
        waiting: true,
        time: delayedAt,
        from: LAST_WARM_BAR + H4,
        to: LAST_WARM_BAR + 2 * H4,
      };
      await advanceAt(delayedAt + 30_000);
      expect(await events()).toMatchObject({
        status: 200,
        json: { events: [{ ...waiting, seq: 1 }] },
      });
      expect(await call("GET", path, token)).toMatchObject({
        status: 200,
        json: { deployment: { status: "running", cursor: LAST_WARM_BAR }, events: [waiting] },
      });

      await publishCoverage(delayedAt);
      await advanceAt(delayedAt + 60_000);
      expect(await call("GET", path, token)).toMatchObject({
        status: 200,
        json: { deployment: { status: "running", cursor: LAST_WARM_BAR + 2 * H4 } },
      });
      await advanceAt(afterClose(4));
      expect(await events()).toMatchObject({
        status: 200,
        json: { events: [{ waiting: true, from: LAST_WARM_BAR + 3 * H4 }, waiting] },
      });
    },
  );
});
