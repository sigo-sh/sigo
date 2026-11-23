import { createExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { NO_TRACE } from "@sigla/observability/testing";
import { SAMPLE_ARCHIVE_RANGE, SAMPLE_CHUNKS } from "@sigla/strategy/testing";

import type { Env } from "./bindings";
import { StrategyRpc } from "./routes/strategyRpc";

// 观察点库（SIG-202）在真 StrategyOwner DO + 真 Dynamic Workers 沙箱里：Bot 经 `StrategyRpc` 建库、引用、改库；App 经 HTTP 读库
// 与「更新到新版」。自定义观察点的代码随编译出的策略脚本只在沙箱里执行，结果与等价的手写脚本一致。

beforeEach(async () => {
  for (const [key, value] of SAMPLE_CHUNKS) {
    await env.MARKET_ARCHIVE.put(key, JSON.stringify(value));
  }
});

/** tests/fakeServer.js 里 token `a…a` 的所有者。 */
const OWNER_A_TOKEN = "a".repeat(43);
const OWNER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORIGIN = "https://strategy.testnet.sigla.pro";
const BTC_4H = { coin: "BTC", interval: "4h", leverage: 2 } as const;

function rpc() {
  return new StrategyRpc(createExecutionContext(), env as unknown as Env);
}

async function call(method: string, path: string, body?: unknown) {
  const response = await exports.default.fetch(
    new Request(`${ORIGIN}/v1${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${OWNER_A_TOKEN}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

const aboveAverage = (length: number) => ({
  name: "Above average",
  description: "True when the close is above its average.",
  output: "boolean" as const,
  code: `const average = ta.sma(close, ${length});\nreturn close.at(0) > average;`,
});

function trendDefinition(libraryId: string) {
  const trend = { kind: "true", observation: { kind: "observation", id: "trend" } };
  return {
    schemaVersion: 1,
    parameters: [],
    observations: [{ id: "trend", kind: "custom", libraryId }],
    rules: {
      entryExit: [
        {
          id: "exit",
          condition: { kind: "not", condition: trend },
          action: { kind: "close", entryId: "long" },
        },
        {
          id: "enter",
          condition: trend,
          action: { kind: "open", direction: "long", entryId: "long" },
        },
      ],
    },
  };
}

/** 不给 `base` = 新建；给了 = 在库里那条的这个修订上改（乐观锁）。 */
async function createObservation(
  ownerId: string,
  length: number,
  base?: { readonly observationId: string; readonly baseRevision: number },
) {
  const saved = await rpc().saveCustomObservation(
    {
      ownerId,
      request: {
        ...aboveAverage(length),
        ...base,
        bot: { botId: "bot-1", threadId: "thread-1" },
      },
    },
    NO_TRACE,
  );
  if (!saved.ok) throw new Error(JSON.stringify(saved));
  return saved.observation;
}

async function backtest(
  ownerId: string,
  content: Parameters<StrategyRpc["saveStrategyVersion"]>[0]["request"],
) {
  const saved = await rpc().saveStrategyVersion({ ownerId, request: content }, NO_TRACE);
  if (!saved.ok) throw new Error(JSON.stringify(saved));
  const result = await rpc().runStrategyBacktest(
    {
      ownerId,
      request: {
        versionId: saved.version.id,
        config: BTC_4H,
        from: SAMPLE_ARCHIVE_RANGE.from,
        to: SAMPLE_ARCHIVE_RANGE.to,
      },
    },
    NO_TRACE,
  );
  if (!result.ok) throw new Error(JSON.stringify(result));
  return { saved, outcome: result.backtest.outcome, equity: result.equity };
}

describe("观察点库（workerd）", () => {
  it("引用自定义观察点的结构化策略在沙箱里回测，与等价的手写脚本一致", async () => {
    const ownerId = crypto.randomUUID();
    const observation = await createObservation(ownerId, 20);
    const rules = await backtest(ownerId, {
      name: "Rules",
      definition: trendDefinition(observation.id),
    });
    const code = await backtest(ownerId, {
      name: "Code",
      source: `const average = ta.sma(close, 20);
const trend = Number.isFinite(average) ? close.at(0) > average : null;
if (trend === false) {
  strategy.close("long");
} else if (trend === true) {
  strategy.entry("long", "long");
}`,
    });
    expect(rules.outcome).toMatchObject({ status: "completed" });
    expect(rules.outcome).toEqual(code.outcome);
    expect(rules.equity).toEqual(code.equity);
  });

  it("HTTP：列表带「被谁用」、详情按修订读代码、更新到新版存成新版本，已是最新回 409", async () => {
    const created = await createObservation(OWNER_A, 20);
    const { saved } = await backtest(OWNER_A, {
      name: "Trend",
      definition: trendDefinition(created.id),
    });
    await createObservation(OWNER_A, 50, { observationId: created.id, baseRevision: 1 });

    const list = await call("GET", "/observations");
    expect(list.status).toBe(200);
    expect(list.json["observations"]).toContainEqual(
      expect.objectContaining({
        id: created.id,
        revision: 2,
        reads: ["close"],
        provenance: { kind: "bot", botId: "bot-1", threadId: "thread-1" },
        usedBy: [
          expect.objectContaining({
            scriptId: saved.script.id,
            versionNumber: 1,
            revision: 1,
            behind: true,
          }),
        ],
      }),
    );

    const first = await call("GET", `/observations/${created.id}?revision=1`);
    expect(first).toMatchObject({
      status: 200,
      json: { observation: { revision: 1, latestRevision: 2, code: aboveAverage(20).code } },
    });
    expect((await call("GET", "/observations/not-an-id")).status).toBe(404);
    expect((await call("GET", `/observations/${crypto.randomUUID()}`)).status).toBe(404);

    const updated = await call("POST", `/scripts/${saved.script.id}/observation-updates`);
    expect(updated).toMatchObject({
      status: 201,
      json: {
        version: { number: 2, provenance: { kind: "user" } },
        updates: [{ observationId: created.id, fromRevision: 1, toRevision: 2 }],
      },
    });
    expect(
      await call("POST", `/scripts/${saved.script.id}/observation-updates`, {
        observationIds: [created.id],
      }),
    ).toMatchObject({ status: 409, json: { error: "UP_TO_DATE" } });
  });
});
