// 策略部署来源的写（SIGLA-2041，spec §12 第 1 条；SIG-88 从 apps/bot 的转发入口集成测搬来，断言不改）：经命名入口
// `TradeExecutionRpc` 以 `strategy_deployment` 来源提交，按所有者转进 ExecutionOwner DO 走写管线。真所有者 DO + 真委托授权（手机会话
// 真签 approveAgent）+ 写管线，HL 落到 fakeHyperliquid 替身。SIG-90 起 strategy 直连本入口（bot 的转发入口已删），写先过实盘部署名册闸（所有者批过的授权，首笔带 `grantId` 绑部署），名册闸的用例在文件末尾。
import { createExecutionContext, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

import { NO_TRACE } from "@sigla/observability/testing";
import {
  liveCloidOf,
  liveWriteKeyOf,
  type LiveReadinessReport,
  type LiveWriteOutcome,
  type LiveWriteRequest,
} from "@sigla/strategy/server";
import {
  createTradeExecutionRepositories,
  type AttestedAgentAuthorization,
  type TradingPolicyView,
} from "@sigla/trade-execution/server";
import { signAgentApprovalForTest } from "@sigla/trade-execution/testing";

import type { Env } from "../bindings";
import type { ExecutionOwner } from "../owner/ExecutionOwner";
import { TradeExecutionRpc } from "./TradeExecutionRpc";

const ORIGIN = "https://execution.testnet.sigla.pro";
/** 本文件专用所有者（tests/fakeServer.js，钱包 = anvil #5）：独立 DO + 独立 master，免得 HL 替身的 agent 名册被别的文件顶掉。 */
const PHONE = { token: "s".repeat(43), userId: "52525252-5252-4525-8525-525252525252" };
/** 同一所有者的 web 会话（tests/fakeServer.js）。 */
const WEB_TOKEN = "w".repeat(43);
const MASTER = "0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc";
const MASTER_PRIVATE_KEY = "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba";
const ATTESTATION_KEY = "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a";
const LOCAL_DELEGATION_KEK = `1:${btoa(String.fromCharCode(...new Uint8Array(32).fill(43)))}`;

const DEPLOYMENT = "00000000-0000-4000-8000-0000000000d1";
const KEY = { barOpenTime: Date.UTC(2026, 10, 13, 8), seq: 0 };
/**
 * 平掉一部分 BTC 多仓（fakeHyperliquid 的仓位 0.00085 BTC、全仓 10x）：只减仓的写在部署覆盖层里只查币，用来验入口到写管线这一路；
 * 开仓会被覆盖层按「不是逐仓 / 杠杆超配置」拒（替身没有 `updateLeverage`）。
 */
const CLOSE: LiveWriteRequest = {
  deploymentId: DEPLOYMENT,
  key: KEY,
  override: { coin: "BTC", leverage: 3, maxOrderNotionalUsd: "1000" },
  action: {
    kind: "order",
    coin: "BTC",
    side: "sell",
    size: "0.0005",
    type: "ioc",
    limitPx: null,
    reduceOnly: true,
  },
};
const OPEN: LiveWriteRequest = {
  ...CLOSE,
  key: { ...KEY, seq: 1 },
  action: { ...CLOSE.action, side: "buy", reduceOnly: false } as LiveWriteRequest["action"],
};

function call(path: string, init: { method?: string; body?: unknown; token?: string } = {}) {
  return exports.default.fetch(
    new Request(ORIGIN + "/v1" + path, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${init.token ?? PHONE.token}`,
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
  );
}

/**
 * strategy 的写端口形状（`LiveTradingGateway`）经 `TradeExecutionRpc` 走：`strategy_deployment` 来源，幂等键由请求的 `key` 派生
 *（同 apps/bot 的转发入口）。生成的 `Cloudflare.Env` 里 SERVER 只是 Fetcher；本 Worker 的 `Env` 换成了 RPC 契约（bindings.ts）。
 */
function rpc() {
  const entry = new TradeExecutionRpc(createExecutionContext(), env as unknown as Env);
  return {
    readiness: (ownerId: string, report: LiveReadinessReport | undefined, trace: typeof NO_TRACE) =>
      entry.readiness(ownerId, { venue: "hl", ...(report === undefined ? {} : { report }) }, trace),
    grant: (coin = "BTC") =>
      entry.grantLiveDeployment(
        PHONE.userId,
        { venue: "hl", coin, scriptVersion: "00000000-0000-4000-8000-0000000000e1" },
        NO_TRACE,
      ),
    retire: (
      ref: { deploymentId?: string; grantId?: string },
      reason: "stopped" | "start_failed" = "stopped",
    ) => entry.retireDeployment(PHONE.userId, ref, reason, NO_TRACE),
    deploymentOfGrant: (grantId: string) =>
      entry.liveDeploymentOfGrant(PHONE.userId, grantId, NO_TRACE),
    propose: () =>
      entry.proposeLiveDeployment(
        PHONE.userId,
        {
          venue: "hl",
          botId: "bot-1",
          coin: "BTC",
          scriptVersion: "00000000-0000-4000-8000-0000000000e1",
          request: { versionId: "00000000-0000-4000-8000-0000000000e1" },
          preview: { kind: "strategy.deployment", coin: "BTC" },
          sourceRunId: null,
          sourceToolCallId: `call-${Date.now()}`,
          taintSources: [],
        },
        NO_TRACE,
      ),
    submit: async (
      ownerId: string,
      request: LiveWriteRequest,
      trace: typeof NO_TRACE,
    ): Promise<LiveWriteOutcome> => {
      const outcome = await entry.request(
        ownerId,
        {
          venue: "hl",
          request,
          origin: {
            type: "strategy_deployment",
            deploymentId: request.deploymentId,
            writeKey: liveWriteKeyOf(request.key),
          },
        },
        trace,
      );
      if (outcome.status !== "strategy") throw new Error(`unexpected outcome ${outcome.status}`);
      return outcome.outcome;
    },
  };
}

function ownerStub() {
  return env.EXECUTION_OWNER.getByName(
    PHONE.userId,
  ) as unknown as DurableObjectStub<ExecutionOwner>;
}

beforeAll(async () => {
  for (const [binding, value] of [
    [env.DELEGATION_KEK, LOCAL_DELEGATION_KEK],
    [env.DELEGATION_ATTESTATION_KEY, ATTESTATION_KEY],
  ] as const) {
    const secrets = binding as unknown as Record<
      string,
      () => Promise<{ create(value: string): Promise<string> }>
    >;
    const admin = await secrets["SecretsStoreSecret::admin_api"]!();
    await admin.create(value).catch(() => undefined);
  }
});

async function activateTrading(): Promise<void> {
  const issued = await call("/delegations/hl/requests", { method: "POST" });
  if (issued.status === 409) return;
  const { request } = await issued.json<{ request: AttestedAgentAuthorization }>();
  const submitted = await call(`/delegations/requests/${request.request.requestId}/submit`, {
    method: "POST",
    body: await signAgentApprovalForTest(MASTER_PRIVATE_KEY, request.request),
  });
  expect(submitted.status).toBe(200);
}

async function autoMode(): Promise<void> {
  const { policy } = await (await call("/trading-policy")).json<TradingPolicyView>();
  const saved = await call("/trading-policy", {
    method: "PUT",
    body: { policy: { ...policy, mode: "auto" } },
  });
  expect(saved.status).toBe(200);
}

describe("策略部署来源的写（TradeExecutionRpc）", () => {
  it("没开 bot 交易：readiness 报 inactive，submit 回 delegation_required、不下单", async () => {
    expect(await rpc().readiness(PHONE.userId, undefined, NO_TRACE)).toMatchObject({
      network: "testnet",
      masterAddress: null,
      delegation: { status: "inactive", validUntil: null },
      policy: { mode: "per_trade", killSwitch: false },
    });
    expect(await rpc().submit(PHONE.userId, CLOSE, NO_TRACE)).toEqual({
      status: "denied",
      reasons: ["delegation_required"],
    });
  });

  it("开了 bot 交易 + 闸内自动档：平仓走写管线，cloid 由（部署, 幂等键）派生；同一个键重发回原结果；开仓过部署覆盖层", async () => {
    await activateTrading();
    await autoMode();
    // 开实盘授权：首笔写带着它把部署绑进名册（SIG-90）
    const { grantId } = await rpc().grant();
    const CLOSE_FIRST = { ...CLOSE, grantId };

    const readiness = await rpc().readiness(PHONE.userId, undefined, NO_TRACE);
    expect(readiness).toMatchObject({
      network: "testnet",
      masterAddress: MASTER,
      delegation: { status: "active", validUntil: expect.any(Number) },
      policy: { mode: "auto" },
    });

    const outcome = await rpc().submit(PHONE.userId, CLOSE_FIRST, NO_TRACE);
    const cloid = await liveCloidOf(DEPLOYMENT, liveWriteKeyOf(KEY));
    expect(outcome).toMatchObject({ cloid });
    expect(["filled", "partially_filled", "resting"]).toContain(outcome.status);
    expect(await rpc().submit(PHONE.userId, CLOSE, NO_TRACE)).toEqual(outcome);

    const rows = await runInDurableObject(ownerStub(), (_i, state) =>
      state.storage.sql
        .exec<{ bot_id: string | null; source_deployment_id: string; status: string }>(
          "SELECT bot_id, source_deployment_id, status FROM te_approvals WHERE source_deployment_id IS NOT NULL",
        )
        .toArray(),
    );
    expect(rows).toEqual([{ bot_id: null, source_deployment_id: DEPLOYMENT, status: "executed" }]);

    // 该币是全仓 10x：开仓被部署覆盖层拒（SIGLA-2042），不下单、不建审批
    expect(await rpc().submit(PHONE.userId, OPEN, NO_TRACE)).toEqual({
      status: "denied",
      reasons: ["deployment_leverage", "deployment_margin_mode"],
    });
  });

  it("readiness 顺带报实盘部署数（SIGLA-2152）：存下最新一次；形状不对按没报，readiness 照常回", async () => {
    const report = () =>
      runInDurableObject(ownerStub(), (_i, state) =>
        createTradeExecutionRepositories(state.storage).marks.get("live_deployment_report"),
      );

    expect(await rpc().readiness(PHONE.userId, { liveDeployments: 2 }, NO_TRACE)).toMatchObject({
      delegation: { status: "active" },
    });
    expect(await report()).toMatchObject({ count: 2 });

    expect(await rpc().readiness(PHONE.userId, { liveDeployments: -1 }, NO_TRACE)).toMatchObject({
      delegation: { status: "active" },
    });
    await rpc().readiness(PHONE.userId, undefined, NO_TRACE);
    expect(await report()).toMatchObject({ count: 2 });
  });

  it("请求形状对不上（两边版本不一致）→ denied invalid_request，不抛；所有者 id 不是 UUID 直接拒", async () => {
    expect(
      await rpc().submit(
        PHONE.userId,
        {
          ...CLOSE,
          action: { kind: "twap" },
        } as unknown as LiveWriteRequest,
        NO_TRACE,
      ),
    ).toEqual({ status: "denied", reasons: ["invalid_request"] });
    await expect(rpc().readiness("not-a-user", undefined, NO_TRACE)).rejects.toThrow(
      "invalid owner id",
    );
  });
});

describe("实盘部署名册闸（SIG-90，ADR-0320 §6）", () => {
  const STRANGER = "00000000-0000-4000-8000-0000000000d2";
  const askOpen = (overrides: Partial<LiveWriteRequest> = {}): LiveWriteRequest => ({
    ...CLOSE,
    deploymentId: STRANGER,
    key: { barOpenTime: KEY.barOpenTime + 3_600_000, seq: 0 },
    ...overrides,
  });
  const alive = ["filled", "partially_filled", "resting"];

  it("名册外的 deploymentId：提交（含只减仓的写）→ deployment_not_granted，不下单、不建审批", async () => {
    expect(await rpc().submit(PHONE.userId, askOpen(), NO_TRACE)).toEqual({
      status: "denied",
      reasons: ["deployment_not_granted"],
    });
    const rows = await runInDurableObject(ownerStub(), (_i, state) =>
      state.storage.sql
        .exec<{ n: number }>(
          "SELECT COUNT(*) AS n FROM te_approvals WHERE source_deployment_id = ?",
          STRANGER,
        )
        .toArray(),
    );
    expect(rows).toEqual([{ n: 0 }]);
  });

  it("授权里的币与写的币对不上 → 拒，授权没被占用（还能退役）", async () => {
    const { grantId } = await rpc().grant("ETH");
    expect(await rpc().submit(PHONE.userId, askOpen({ grantId }), NO_TRACE)).toEqual({
      status: "denied",
      reasons: ["deployment_not_granted"],
    });
    expect(await rpc().retire({ grantId })).toEqual({ retired: true });
  });

  it("已绑定的部署换币写 → 拒（名册里这个部署只许它被批的币）", async () => {
    expect(
      await rpc().submit(
        PHONE.userId,
        {
          ...CLOSE,
          key: { ...KEY, seq: 9 },
          override: { coin: "ETH", leverage: 3, maxOrderNotionalUsd: "1000" },
        },
        NO_TRACE,
      ),
    ).toEqual({ status: "denied", reasons: ["deployment_not_granted"] });
  });

  it("授权超过 10 分钟没绑 → 拒；节拍把它作废", async () => {
    const { grantId } = await rpc().grant();
    await runInDurableObject(ownerStub(), (_i, state) => {
      state.storage.sql.exec(
        "UPDATE te_live_deployments SET expires_at = ? WHERE grant_id = ?",
        Date.now() - 1,
        grantId,
      );
    });
    expect(await rpc().submit(PHONE.userId, askOpen({ grantId }), NO_TRACE)).toEqual({
      status: "denied",
      reasons: ["deployment_not_granted"],
    });
    await runDurableObjectAlarm(ownerStub());
    const [row] = await runInDurableObject(ownerStub(), (_i, state) =>
      state.storage.sql
        .exec<{ status: string; retire_reason: string }>(
          "SELECT status, retire_reason FROM te_live_deployments WHERE grant_id = ?",
          grantId,
        )
        .toArray(),
    );
    expect(row).toEqual({ status: "retired", retire_reason: "expired" });
  });

  it("名册内、kill switch 拉着：只减仓的写照放行（ADR-0285 §5 / SIGLA-2051 行为不变）；退役后同一部署再提交被拒", async () => {
    const { grantId } = await rpc().grant();
    const live = "00000000-0000-4000-8000-0000000000d3";
    const closeLive = (seq: number, withGrant = false): LiveWriteRequest => ({
      ...CLOSE,
      deploymentId: live,
      key: { barOpenTime: KEY.barOpenTime + 7_200_000, seq },
      ...(withGrant ? { grantId } : {}),
    });
    const pull = (engaged: boolean) =>
      call("/trading-policy/kill-switch", { method: "POST", body: { engaged } });
    expect((await pull(true)).status).toBe(200);
    try {
      const outcome = await rpc().submit(PHONE.userId, closeLive(0, true), NO_TRACE);
      expect(alive).toContain(outcome.status);
      expect(await rpc().retire({ deploymentId: live })).toEqual({ retired: true });
      expect(await rpc().retire({ deploymentId: live })).toEqual({ retired: false });
      expect(await rpc().submit(PHONE.userId, closeLive(1), NO_TRACE)).toEqual({
        status: "denied",
        reasons: ["deployment_not_granted"],
      });
    } finally {
      await pull(false);
    }
  });

  it("授权绑上部署后：按授权查得到那个部署；按授权退役不动它（开部署重投 / 对账重放不误退运行中的部署，SIG-47），只认部署 id", async () => {
    const { grantId } = await rpc().grant();
    const live = "00000000-0000-4000-8000-0000000000d5";
    const closeLive = (seq: number, withGrant = false): LiveWriteRequest => ({
      ...CLOSE,
      deploymentId: live,
      key: { barOpenTime: KEY.barOpenTime + 10_800_000, seq },
      ...(withGrant ? { grantId } : {}),
    });
    expect(await rpc().deploymentOfGrant(grantId)).toEqual({ deploymentId: null });
    expect(alive).toContain(
      (await rpc().submit(PHONE.userId, closeLive(0, true), NO_TRACE)).status,
    );
    expect(await rpc().deploymentOfGrant(grantId)).toEqual({ deploymentId: live });

    expect(await rpc().retire({ grantId }, "start_failed")).toEqual({ retired: false });
    expect(alive).toContain((await rpc().submit(PHONE.userId, closeLive(1), NO_TRACE)).status);
    expect(await rpc().retire({ deploymentId: live, grantId })).toEqual({ retired: true });
    expect(await rpc().deploymentOfGrant(crypto.randomUUID())).toEqual({ deploymentId: null });
  });

  it("手机上批 live_deployment 审批 → 名册 granted；非手机批准回 403、卡不动", async () => {
    const proposal = await rpc().propose();
    expect(proposal).toMatchObject({ status: "awaiting_approval", authority: "execution" });
    const { approvalId } = proposal as { approvalId: string };
    const answer = (token: string) =>
      call(`/approvals/${approvalId}/answer`, { method: "POST", body: { approved: true }, token });
    expect((await answer(WEB_TOKEN)).status).toBe(403);
    const approved = await answer(PHONE.token);
    expect(approved.status).toBe(200);
    const { approval } = await approved.json<{
      approval: { status: string; kind: string; result: { ok: boolean; grantId: string } };
    }>();
    expect(approval).toMatchObject({ status: "executed", kind: "live_deployment" });
    const [row] = await runInDurableObject(ownerStub(), (_i, state) =>
      state.storage.sql
        .exec<{ status: string; coin: string }>(
          "SELECT status, coin FROM te_live_deployments WHERE grant_id = ?",
          approval.result.grantId,
        )
        .toArray(),
    );
    expect(row).toEqual({ status: "granted", coin: "BTC" });
  });

  it("手机上撤销运行中的实盘部署；非手机会话 403", async () => {
    const { grantId } = await rpc().grant();
    const live = "00000000-0000-4000-8000-0000000000d4";
    const bound = await rpc().submit(
      PHONE.userId,
      { ...CLOSE, deploymentId: live, key: { ...KEY, seq: 20 }, grantId },
      NO_TRACE,
    );
    expect(alive).toContain(bound.status);
    expect(
      (await call(`/live-deployments/${live}/revoke`, { method: "POST", token: WEB_TOKEN })).status,
    ).toBe(403);
    expect((await call(`/live-deployments/${live}/revoke`, { method: "POST" })).status).toBe(200);
    expect(
      await rpc().submit(
        PHONE.userId,
        { ...CLOSE, deploymentId: live, key: { ...KEY, seq: 21 } },
        NO_TRACE,
      ),
    ).toEqual({ status: "denied", reasons: ["deployment_not_granted"] });
    expect((await call(`/live-deployments/${live}/revoke`, { method: "POST" })).status).toBe(404);
  });
});
