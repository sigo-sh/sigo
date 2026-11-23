import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

import type { TradingPolicyView } from "@sigla/trade-execution/server";

// 交易策略与 kill switch 端到端（SIGLA-1833；SIG-88 从 apps/bot 搬来，断言不改）：真 Worker 路由 + 真所有者 DO。同一所有者的配对电脑（web）与手机会话
//（tests/fakeServer.js）：调松 / 解除 kill switch 只在手机，收紧 / 拉下三端都行。

const ORIGIN = "https://execution.testnet.sigla.pro";
const WEB = "9".repeat(43);
const PHONE = "8".repeat(43);

function call(path: string, init: { method?: string; token: string; body?: unknown }) {
  return exports.default.fetch(
    new Request(ORIGIN + "/v1" + path, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${init.token}`,
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
  );
}

async function view(token: string): Promise<TradingPolicyView> {
  const response = await call("/trading-policy", { token });
  expect(response.status).toBe(200);
  return response.json<TradingPolicyView>();
}

// 预热：首次打 `/trading-policy` 要初始化 Worker 模块与 ExecutionOwner DO，全量 affected 并发跑（CI test job / `pnpm check`）时这次冷启动会吃满首例的
// 超时预算。只读视图走一遍（不改策略），把冷启动挪到这里，单例超时只量用例本身（同 computerEgress 的预热）。
beforeAll(async () => {
  await call("/trading-policy", { token: WEB });
}, 60_000);

describe("交易策略", () => {
  it("新所有者：默认每笔确认档；canLoosen 按会话端给（web false / 手机 true）", async () => {
    const web = await view(WEB);
    expect(web).toMatchObject({
      policy: { mode: "per_trade", maxOrderNotionalUsd: "100", maxDailyLossUsd: "200" },
      killSwitch: { engaged: false },
      canLoosen: false,
      usage: null,
    });
    expect(web.policy).toEqual(web.defaults);
    expect((await view(PHONE)).canLoosen).toBe(true);
    // 本文件首例吃下 isolate 冷启，全量并行时会顶到 15 s 缺省上限
  }, 30_000);

  it("web 调松（切闸内自动 / 调高额度）→ 403 PHONE_REQUIRED 并列出维度；收紧照收；手机可调松", async () => {
    const { policy } = await view(WEB);
    const loosen = await call("/trading-policy", {
      method: "PUT",
      token: WEB,
      body: { policy: { ...policy, mode: "auto", maxOrderNotionalUsd: "500" } },
    });
    expect(loosen.status).toBe(403);
    expect(await loosen.json()).toEqual({
      error: "PHONE_REQUIRED",
      loosened: ["mode", "maxOrderNotionalUsd"],
    });

    const tighten = await call("/trading-policy", {
      method: "PUT",
      token: WEB,
      body: { policy: { ...policy, maxOrderNotionalUsd: "50", marketAllowlist: ["btc"] } },
    });
    expect(tighten.status).toBe(200);
    expect(await tighten.json<TradingPolicyView>()).toMatchObject({
      policy: { maxOrderNotionalUsd: "50", marketAllowlist: ["BTC"] },
    });

    const phone = await call("/trading-policy", {
      method: "PUT",
      token: PHONE,
      body: { policy: { ...policy, mode: "auto", marketAllowlist: null } },
    });
    expect(phone.status).toBe(200);
    expect((await view(WEB)).policy).toMatchObject({ mode: "auto", marketAllowlist: null });
  });

  it("越过平台上限 → 422 INVALID_POLICY 带字段；删日亏上限是形状错 → 400", async () => {
    const { policy } = await view(PHONE);
    // 日亏上限必填（string），null 在契约层就被挡（SIG-228：形状错 400、业务越界 422）
    const missing = await call("/trading-policy", {
      method: "PUT",
      token: PHONE,
      body: { policy: { ...policy, maxDailyLossUsd: null } },
    });
    expect(missing.status).toBe(400);
    const bad = await call("/trading-policy", {
      method: "PUT",
      token: PHONE,
      body: { policy: { ...policy, maxDailyLossUsd: "999999999" } },
    });
    expect(bad.status).toBe(422);
    expect(await bad.json()).toMatchObject({ error: "INVALID_POLICY", field: "maxDailyLossUsd" });
    const tooFast = await call("/trading-policy", {
      method: "PUT",
      token: PHONE,
      body: { policy: { ...policy, perMinuteActionLimit: 30 } },
    });
    expect(tooFast.status).toBe(422);
  });

  it("kill switch：web 能拉下、不能解除（403）；手机解除", async () => {
    const engage = await call("/trading-policy/kill-switch", {
      method: "POST",
      token: WEB,
      body: { engaged: true },
    });
    expect(engage.status).toBe(200);
    expect(await engage.json<TradingPolicyView>()).toMatchObject({
      killSwitch: { engaged: true, changedBy: "web" },
    });
    const webRelease = await call("/trading-policy/kill-switch", {
      method: "POST",
      token: WEB,
      body: { engaged: false },
    });
    expect(webRelease.status).toBe(403);
    expect(await webRelease.json()).toEqual({ error: "PHONE_REQUIRED" });
    expect((await view(WEB)).killSwitch.engaged).toBe(true);
    const phoneRelease = await call("/trading-policy/kill-switch", {
      method: "POST",
      token: PHONE,
      body: { engaged: false },
    });
    expect(phoneRelease.status).toBe(200);
    expect((await view(WEB)).killSwitch).toMatchObject({ engaged: false, changedBy: "mobile" });
  });

  it("拉下 / 解除那一刻投 kill_switch.changed（SIGLA-2051，SIG-88：strategy 经 EXECUTION_EVENTS 消费，SIG-90）；已经拉着再拉不投", async () => {
    const server = env.SERVER as unknown as { executionEvents(): Promise<unknown[]> };
    const killSwitchEvents = async () =>
      (await server.executionEvents()).filter(
        (event): event is { type: string; ownerId: string; engaged: boolean } =>
          (event as { type?: string }).type === "kill_switch.changed" &&
          (event as { ownerId?: string }).ownerId === "99999999-9999-4999-8999-999999999999",
      );
    // 先等此前用例投的事件落定（outbox 由 alarm 异步投出），再记起点
    let before = -1;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const count = (await killSwitchEvents()).length;
      if (count === before) break;
      before = count;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const pull = (engaged: boolean, token: string) =>
      call("/trading-policy/kill-switch", { method: "POST", token, body: { engaged } });

    expect((await pull(true, WEB)).status).toBe(200);
    expect((await pull(true, WEB)).status).toBe(200);
    expect((await pull(false, PHONE)).status).toBe(200);

    // 事件经 DO 的事务 outbox 由 alarm 投进 Queue：等它落到消费者替身
    let delivered: { engaged: boolean }[] = [];
    for (let attempt = 0; attempt < 100 && delivered.length < 2; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      delivered = (await killSwitchEvents()).slice(before);
    }
    expect(delivered.map((event) => event.engaged)).toEqual([true, false]);
  });

  it("坏请求体 → 400；方法不对 → 405", async () => {
    expect(
      (await call("/trading-policy/kill-switch", { method: "POST", token: WEB, body: {} })).status,
    ).toBe(400);
    expect((await call("/trading-policy", { method: "DELETE", token: WEB })).status).toBe(405);
  });
});
