import { describe, expect, it, vi } from "vitest";

import { afterClose, countingSource, LAST_WARM_BAR, START } from "./__fixtures__/deploymentHarness";
import { liveStartSetup as setup } from "./__fixtures__/liveDeploymentHarness";
import { startScriptLiveDeployment } from "./authoringDeployments";
import { liveStartReport } from "./deployment/live/liveStartReport";
import { LiveAccountReadBusyError, type LiveWriteOutcome } from "./deployment/live/liveTrading";
import { deploymentView, nextDeploymentWake } from "./deployments";
import { quotaUsage } from "./quota";
import { StartLiveDeploymentRequestSchema } from "./requests";

async function codes(h: ReturnType<typeof setup>, extra = {}) {
  const result = await h.runner.startLive({ ...h.request, ...extra }, "mobile");
  if (result.ok || !("reasons" in result)) throw new Error("expected live start rejection");
  expect(result.reasons.every((reason) => reason.message.length > 0)).toBe(true);
  return result.reasons.map((reason) => reason.code);
}

async function savePreflight(h: ReturnType<typeof setup>) {
  h.backtest();
  const stored = h.deps.repository.getRunConfig(h.runConfigId)!;
  h.deps.repository.updateRunConfig(
    stored.id,
    { ...stored.config, initialCapital: h.request.capital },
    START,
  );
  expect(await liveStartReport(h.deps, h.request)).toMatchObject({
    ok: true,
    report: { blocked: false },
  });
}

describe("实盘创建与启动", () => {
  it("开关关闭拒绝创建、启动；服务端 client 限制手机", async () => {
    const h = setup();
    h.live.enabled = false;
    expect(await codes(h)).toEqual(["live_disabled"]);
    h.live.enabled = true;
    h.backtest();
    for (const client of ["web", "desktop"] as const) {
      expect(await h.runner.startLive(h.request, client)).toMatchObject({
        ok: false,
        error: "phone_only",
      });
    }
    expect(h.gateway.requests).toEqual([]);
    expect(h.deps.deployments.listActive()).toEqual([]);
  });

  it("回测必须成功且版本、标的和周期全部相同，区间不限", async () => {
    const h = setup();
    h.backtest({ versionId: h.version("state.n = 1;") });
    h.backtest({ coin: "ETH" });
    h.backtest({ interval: "1h" });
    h.backtest({ failed: true });
    expect(await codes(h)).toContain("backtest_required");
    h.backtest();
    expect((await h.runner.startLive(h.request, "mobile")).ok).toBe(true);
  });

  it("全部可判定的拒绝原因一起返回", async () => {
    const h = setup();
    h.gateway.state = {
      ...h.gateway.state,
      delegation: { status: "inactive", validUntil: null },
      policy: {
        ...h.gateway.state.policy,
        mode: "per_trade",
        killSwitch: true,
        maxOrderNotionalUsd: "999",
        maxLeverage: 0,
      },
    };
    h.accounts.state = {
      availableUsdc: "999.99",
      positions: [{ size: "0.01" }],
      openOrders: [{ oid: 1 }],
    };
    expect(await codes(h, { maxDrawdownPct: "4" })).toEqual(
      expect.arrayContaining([
        "backtest_required",
        "approval_not_auto",
        "delegation_inactive",
        "kill_switch",
        "position_exists",
        "open_orders_exist",
        "order_notional_exceeded",
        "leverage_exceeded",
        "insufficient_usdc",
        "drawdown_out_of_range",
      ]),
    );
    expect(h.gateway.requests).toEqual([]);
  });

  it.each(["inactive", "rotating"] as const)("委托 %s 不可启动", async (status) => {
    const h = setup();
    h.backtest();
    h.gateway.state.delegation = { ...h.gateway.state.delegation, status };
    expect(await codes(h)).toEqual(["delegation_inactive"]);
  });

  it("委托离到期不到 24 小时：不可启动（一启动就会被暂停，SIGLA-2050）", async () => {
    const h = setup();
    h.backtest();
    h.gateway.state.delegation = { status: "active", validUntil: START + 3_600_000 };
    expect(await codes(h)).toEqual(["delegation_expiring"]);
  });

  it.each(["capital", "drawdown", "master", "expired"] as const)(
    "预检读数不能用于已改变的条件（%s）",
    async (change) => {
      const h = setup();
      await savePreflight(h);
      vi.spyOn(h.accounts, "read").mockRejectedValue(new LiveAccountReadBusyError(21));
      if (change === "expired") h.at(START + 10_000);
      if (change === "master") h.gateway.state.masterAddress = `0x${"b".repeat(40)}`;
      const request = {
        ...h.request,
        ...(change === "capital" ? { capital: "2000" } : {}),
        ...(change === "drawdown" ? { maxDrawdownPct: "40" } : {}),
      };
      expect(await h.runner.startLive(request, "mobile")).toMatchObject({
        ok: false,
        error: "account_unavailable",
        reasons: [{ code: "account_unavailable", retryAfter: 21 }],
      });
      expect(h.gateway.requests).toEqual([]);
    },
  );

  it.each(["kill_switch", "delegation_inactive", "approval_not_auto"] as const)(
    "限流回退预检读数时仍重新检查 %s",
    async (reason) => {
      const h = setup();
      await savePreflight(h);
      vi.spyOn(h.accounts, "read").mockRejectedValue(new LiveAccountReadBusyError(21));
      if (reason === "kill_switch") h.gateway.state.policy.killSwitch = true;
      if (reason === "delegation_inactive")
        h.gateway.state.delegation = { status: "inactive", validUntil: null };
      if (reason === "approval_not_auto") h.gateway.state.policy.mode = "per_trade";
      expect(await codes(h)).toEqual([reason]);
      expect(h.gateway.requests).toEqual([]);
    },
  );

  it.each([
    ["position_exists", { positions: [{ size: "0.1" }] }],
    ["open_orders_exist", { openOrders: [{ oid: 1 }] }],
    ["insufficient_usdc", { availableUsdc: "0" }],
  ] as const)("缓存有效时新的账户读数仍能阻止启动（%s）", async (reason, state) => {
    const h = setup();
    await savePreflight(h);
    h.accounts.state = { ...h.accounts.state, ...state };
    expect(await codes(h)).toEqual([reason]);
    expect(h.gateway.requests).toEqual([]);
  });

  it("委托过期、主账户缺失、网络不匹配、Bot 或账户不可用均 fail closed", async () => {
    const h = setup();
    h.backtest();
    h.gateway.state.delegation = { ...h.gateway.state.delegation, validUntil: START };
    h.gateway.state.masterAddress = null;
    expect(await codes(h)).toEqual(
      expect.arrayContaining(["delegation_inactive", "master_address_missing"]),
    );
    expect(h.accounts.requests).toHaveLength(0);
    h.gateway.state = {
      ...h.gateway.state,
      network: "mainnet",
      masterAddress: `0x${"a".repeat(40)}`,
      delegation: { status: "active", validUntil: null },
    };
    expect(await codes(h)).toContain("network_mismatch");
    h.gateway.state.network = "testnet";
    vi.spyOn(h.accounts, "read").mockRejectedValue(new Error("unavailable"));
    expect(await codes(h)).toEqual(["account_unavailable"]);
    vi.spyOn(h.gateway, "readiness").mockRejectedValue(new Error("bot_unavailable"));
    expect(await codes(h)).toEqual(["bot_unavailable"]);
  });

  it("回撤必填、默认 30，5–90 含边界；当日额度只警告，限额相等可启动", async () => {
    const h = setup();
    h.backtest();
    expect(await codes(h, { maxDrawdownPct: null })).toEqual(["drawdown_required"]);
    expect(await codes(h, { maxDrawdownPct: "90.01" })).toEqual(["drawdown_out_of_range"]);
    h.gateway.state.policy.maxOrderNotionalUsd = "1000";
    h.gateway.state.policy.maxLeverage = 1;
    h.gateway.state.policy.maxDailyNotionalUsd = "1999.99";
    h.accounts.state = { ...h.accounts.state, availableUsdc: "1000" };
    for (const maxDrawdownPct of [undefined, "5", "90"]) {
      const result = await h.runner.startLive(
        { ...h.request, ...(maxDrawdownPct === undefined ? {} : { maxDrawdownPct }) },
        "mobile",
      );
      expect(result).toMatchObject({
        ok: true,
        deployment: { mode: "live", status: "running", maxDrawdownPct: maxDrawdownPct ?? "30" },
        warnings: [
          {
            code: "daily_notional_low",
            message:
              "One round trip per day may exceed the daily notional limit; raise it on your phone first",
          },
        ],
      });
      if (result.ok) await h.runner.stop(result.deployment.id);
    }
    h.gateway.state.policy.maxDailyNotionalUsd = "2000";
    expect(await h.runner.startLive(h.request, "mobile")).toMatchObject({ ok: true, warnings: [] });
  });

  it("成功只提交一笔逐仓 set_leverage，金额无浮点漂移；随后只求信号、不走模拟撮合、不休眠", async () => {
    const h = setup();
    h.backtest();
    const config = h.deps.repository.getRunConfig(h.runConfigId)!;
    h.deps.repository.updateRunConfig(config.id, { ...config.config, leverage: 3 }, START);
    h.gateway.state.policy.maxOrderNotionalUsd = "0.3";
    const result = await h.runner.startLive({ ...h.request, capital: "0.1" }, "mobile");
    if (!result.ok) throw new Error(JSON.stringify(result));
    const id = result.deployment.id;
    expect(h.gateway.requests).toEqual([
      {
        owner: "owner",
        request: {
          deploymentId: id,
          key: { barOpenTime: LAST_WARM_BAR, seq: 0 },
          override: { coin: "BTC", leverage: 3, maxOrderNotionalUsd: "0.3" },
          // 手机会话直开：strategy 向执行环境要的授权，首笔写带着它绑部署（SIG-90）
          grantId: expect.any(String),
          action: { kind: "set_leverage", coin: "BTC", leverage: 3, isolated: true },
        },
      },
    ]);
    expect(h.gateway.grants).toEqual([
      { owner: "owner", coin: "BTC", scriptVersion: expect.any(String) },
    ]);
    expect(h.gateway.retired).toEqual([]);
    const before = h.deps.deployments.snapshot(id);
    h.deps.deployments.reschedule(id, START);
    h.at(afterClose(10));
    h.publish(afterClose(10));
    h.owner.lastSeenAt = 0;
    const step = vi.spyOn(h.deps.sandbox, "step");
    await h.runner.advance();
    await h.runner.intrabar({ watches: [{ deploymentId: id, from: START }], minutes: {} });
    expect(step).toHaveBeenCalledTimes(10);
    expect(step.mock.calls.every(([request]) => request.input.signalOnly !== undefined)).toBe(true);
    expect(h.deps.deployments.snapshot(id)?.ledger).toEqual(before?.ledger);
    expect(h.deps.deployments.events(id, { limit: 100 })).toEqual([]);
    expect(h.deps.deployments.get(id)?.status).toBe("running");
    expect(nextDeploymentWake(h.deps)).toBeGreaterThan(afterClose(10));
  });

  it("启动没成（首笔被拒 / 落库失败）向执行环境退役授权；授权要不到不启动、不提交", async () => {
    const h = setup();
    h.backtest();
    h.gateway.outcome = { status: "denied", reasons: ["deployment_not_granted"] };
    expect(await codes(h)).toEqual(["set_leverage_failed"]);
    expect(h.gateway.retired).toHaveLength(1);
    expect(h.gateway.retired[0]?.grantId).toBe(h.gateway.requests[0]?.request.grantId);

    h.gateway.outcome = { status: "applied" };
    h.gateway.requests.length = 0;
    h.gateway.retired.length = 0;
    h.gateway.executionDown = true;
    expect(await codes(h)).toEqual(["bot_unavailable"]);
    expect(h.gateway.requests).toEqual([]);
  });

  it("Bot 确认卡路径：同一份授权已绑上部署（批准事件重投 / 对账重放）→ 回那个部署，不再开第二个、不提交、不退役（SIG-47）", async () => {
    const h = setup();
    h.backtest();
    const first = await h.runner.startLive(h.request, "mobile");
    if (!first.ok) throw new Error(JSON.stringify(first));
    const grantId = crypto.randomUUID();
    h.gateway.boundGrants.set(grantId, first.deployment.id);
    h.gateway.requests.length = 0;
    const start = (...args: Parameters<typeof h.runner.startLive>) => h.runner.startLive(...args);
    // 请求本身已过不了检查（这个币上已有实盘部署）：幂等命中在检查之前
    const replay = await startScriptLiveDeployment(
      h.deps,
      start,
      { scriptId: crypto.randomUUID() } as never,
      { via: "grant", grantId },
    );
    expect(replay).toEqual({ ok: true, deployment: first.deployment, warnings: [] });
    expect(h.gateway.requests).toEqual([]);
    expect(h.gateway.retired).toEqual([]);
    expect(h.deps.deployments.listActive()).toHaveLength(1);

    // 没绑过的授权 / 执行环境查不到：照常走启动（这里被检查拒）
    for (const down of [false, true]) {
      h.gateway.executionDown = down;
      const fresh = await startScriptLiveDeployment(
        h.deps,
        start,
        { scriptId: crypto.randomUUID() } as never,
        { via: "grant", grantId: down ? grantId : crypto.randomUUID() },
      );
      expect(fresh.ok).toBe(false);
    }
  });

  it("拒单、拒绝、未知、异常或落库失败都不落部署", async () => {
    const h = setup();
    h.backtest();
    for (const outcome of [
      { status: "rejected", cloid: null, reason: "HL rejected" },
      { status: "denied", reasons: ["policy"] },
      { status: "unknown", cloid: "c" },
    ] satisfies LiveWriteOutcome[]) {
      h.gateway.outcome = outcome;
      expect(await codes(h)).toEqual(["set_leverage_failed"]);
    }
    const submit = vi.spyOn(h.gateway, "submit").mockRejectedValueOnce(new Error("network"));
    expect(await codes(h)).toEqual(["set_leverage_failed"]);
    h.gateway.outcome = { status: "applied" };
    const insert = vi.spyOn(h.deps.deployments, "insert").mockImplementationOnce(() => {
      throw new Error("disk");
    });
    expect(await codes(h)).toEqual(["storage_failed"]);
    expect(h.deps.deployments.listActive()).toEqual([]);
    insert.mockRestore();
    submit.mockRestore();
    expect((await h.runner.startLive(h.request, "mobile")).ok).toBe(true);
  });

  it("fromDeploymentId 拷贝模拟版本与配置快照，原模拟不动；模式不可原地切换", async () => {
    const h = setup();
    const paper = await h.start(countingSource(), { capital: "2500" });
    const original = deploymentView(h.deps, paper.id);
    h.backtest({ versionId: paper.versionId });
    const config = h.deps.repository.getRunConfig(h.runConfigId)!;
    h.deps.repository.updateRunConfig(config.id, { ...config.config, leverage: 8 }, START);
    const result = await h.runner.startLive({ mode: "live", fromDeploymentId: paper.id }, "mobile");
    expect(result).toMatchObject({
      ok: true,
      deployment: { mode: "live", versionId: paper.versionId, config: paper.config },
    });
    expect(deploymentView(h.deps, paper.id)).toEqual(original);
    if (!result.ok) throw new Error("start failed");
    expect(result.deployment.id).not.toBe(paper.id);
    expect(await codes(h, { fromDeploymentId: result.deployment.id })).toContain(
      "source_not_paper",
    );
    expect(
      StartLiveDeploymentRequestSchema.safeParse({
        mode: "live",
        fromDeploymentId: paper.id,
        versionId: paper.versionId,
      }).success,
    ).toBe(false);
  });

  it("来源、版本、配置、行情与预热错误都返回原因且不提交", async () => {
    const h = setup();
    h.backtest();
    expect(await codes(h, { fromDeploymentId: crypto.randomUUID() })).toEqual([
      "deployment_not_found",
    ]);
    expect(await codes(h, { versionId: crypto.randomUUID() })).toEqual(["version_not_found"]);
    expect(await codes(h, { runConfigId: crypto.randomUUID() })).toEqual(["run_config_not_found"]);
    const market = vi.spyOn(h.deps.archive, "market").mockResolvedValueOnce(null);
    expect(await codes(h)).toEqual(["no_market_data"]);
    market.mockRestore();
    const stored = h.deps.repository.getRunConfig(h.runConfigId)!;
    h.deps.repository.updateRunConfig(stored.id, { ...stored.config, leverage: 50 }, START);
    expect(await codes(h)).toEqual(["leverage_exceeds_market"]);
    h.deps.repository.updateRunConfig(stored.id, stored.config, START);
    vi.spyOn(h.deps.sandbox, "warmup").mockResolvedValue({
      ok: false,
      error: { code: "runtime_error", message: "bad script", location: null, barTime: null },
    });
    h.gateway.retired.length = 0;
    expect(await codes(h)).toEqual(["script_failed"]);
    expect(h.gateway.requests).toEqual([]);
    // 预热没成：刚要到的授权退掉（SIG-47）
    expect(h.gateway.grants).not.toHaveLength(0);
    expect(h.gateway.retired).toEqual([
      { owner: "owner", deploymentId: expect.any(String), grantId: expect.any(String) },
    ]);

    // 预热抛错同样退役，错误照抛
    h.gateway.retired.length = 0;
    vi.spyOn(h.deps.sandbox, "warmup").mockRejectedValue(new Error("sandbox down"));
    await expect(h.runner.startLive(h.request, "mobile")).rejects.toThrow("sandbox down");
    expect(h.gateway.retired).toHaveLength(1);
  });

  it("同时启动同币实盘排队，只会成功一个", async () => {
    const h = setup();
    h.backtest();
    const results = await Promise.all([
      h.runner.startLive(h.request, "mobile"),
      h.runner.startLive(h.request, "mobile"),
    ]);
    expect(results.map((result) => result.ok)).toEqual([true, false]);
    expect(h.gateway.requests).toHaveLength(1);
  });

  it("运行与暂停的 live 同币互斥，停止释放；两种模式合用 10 个配额", async () => {
    const h = setup();
    h.backtest();
    const result = await h.runner.startLive(h.request, "mobile");
    if (!result.ok) throw new Error("start failed");
    expect(await codes(h)).toContain("live_deployment_exists");
    const snapshot = h.deps.deployments.snapshot(result.deployment.id)!;
    h.deps.deployments.save(
      { ...result.deployment, status: "paused", pauseReason: "user" },
      { snapshot, events: [], equity: null },
    );
    expect(await codes(h)).toContain("live_deployment_exists");
    for (let i = 0; i < 9; i++)
      await h.runner.start({ versionId: h.request.versionId, runConfigId: h.runConfigId });
    expect(quotaUsage(h.deps).deployments.active).toBe(10);
    expect(
      await h.runner.start({ versionId: h.request.versionId, runConfigId: h.runConfigId }),
    ).toEqual({ ok: false, error: "quota_exceeded" });
    expect(await codes(h)).toContain("quota_exceeded");
    expect(await h.runner.mute(result.deployment.id, true)).toMatchObject({ ok: true });
    // 没有仓位和挂单：停止不发 HL 写（暂停 / 恢复 / 换版本 / 停止二选一见 liveLifecycle.test.ts）
    expect(await h.runner.stop(result.deployment.id)).toMatchObject({
      ok: true,
      deployment: { status: "stopped", stopReason: "user" },
    });
    expect(h.gateway.requests).toHaveLength(1);
    expect(quotaUsage(h.deps).deployments.active).toBe(9);
  });
});
