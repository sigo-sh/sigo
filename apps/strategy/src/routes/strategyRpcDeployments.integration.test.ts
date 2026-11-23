import { createExecutionContext, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { NO_TRACE } from "@sigla/observability/testing";
import { createSqliteDeploymentRepository } from "@sigla/strategy/server";

import {
  afterClose,
  H4,
  call as httpCall,
  publishCoverage,
  seedSampleArchive,
  server,
  START,
  WARM_BARS,
} from "../../tests/testing/deploymentWorld";
import type { Env } from "../bindings";
import { StrategyRpc } from "./strategyRpc";

// `StrategyRpc` 的模拟部署入口（SIGLA-1880，ADR-0231）：Bot 先检查 / 读快照建确认卡（不写任何东西），用户批准后再启动 / 暂停 /
// 换版本 / 停止。入口只做形状校验与按所有者分派；预热在真 Dynamic Workers 沙箱里跑，行情与假时钟见 `deploymentWorld.ts`。

const SOURCE = [
  `const warm = ${WARM_BARS};`,
  "const n = (typeof state.n === 'number' ? state.n : 0) + 1;",
  "state.n = n;",
  "if (n === warm + 1) strategy.entry('L', 'long', { qty: 50 });",
].join("\n");

const CONFIG = {
  coin: "BTC",
  interval: "4h",
  leverage: 1,
  initialCapital: "2000",
  costs: { slippageBps: 0, hlFeeRate: "0" },
} as const;

/** 生成的 `Cloudflare.Env` 里 SERVER 只是 Fetcher；本 Worker 的 `Env` 把它换成了 RPC 契约（bindings.ts）。 */
function rpc() {
  return new StrategyRpc(createExecutionContext(), env as unknown as Env);
}

/** 每个用例一个新所有者：DO 存储跨用例保留，互不干扰。 */
async function newOwner(): Promise<string> {
  const ownerId = crypto.randomUUID();
  // 替身默认按真实时钟答「刚刚用过」；DO 的时钟拨到了 2031，先对齐，免得被判 30 天没打开 App。
  await server.setLastSeen(ownerId, new Date(START).toISOString());
  return ownerId;
}

/** 存 v1 与 v2（同一个策略）。 */
async function twoVersions(ownerId: string) {
  const v1 = await rpc().saveStrategyVersion(
    { ownerId, request: { name: "Counting", source: SOURCE } },
    NO_TRACE,
  );
  if (!v1.ok) throw new Error(JSON.stringify(v1));
  const v2 = await rpc().saveStrategyVersion(
    {
      ownerId,
      request: {
        scriptId: v1.script.id,
        source: `${SOURCE}\n// v2`,
      },
    },
    NO_TRACE,
  );
  if (!v2.ok) throw new Error(JSON.stringify(v2));
  return { scriptId: v1.script.id, v1: v1.version.id, v2: v2.version.id };
}

const alarmOf = (ownerId: string) =>
  runInDurableObject(env.STRATEGY_OWNER.getByName(ownerId), (_, state) => state.storage.getAlarm());

beforeEach(async () => {
  await seedSampleArchive();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("StrategyRpc 模拟部署（SIGLA-1880）", () => {
  it("归档落后：旧建卡 RPC schema 保留 coin，批准后启动回 no_market_data", async () => {
    const ownerId = await newOwner();
    const { v1 } = await twoVersions(ownerId);
    const input = { ownerId, request: { versionId: v1, config: CONFIG } };
    await publishCoverage(START - 3 * H4);

    const checked = await rpc().checkPaperDeployment(input, NO_TRACE);
    const legacyUnknownMarket = {
      ok: false,
      error: "unknown_market",
      coin: CONFIG.coin,
    };
    expect(checked).toEqual({ ...legacyUnknownMarket, archiveUnavailable: true });
    // 94f7244fa5 的 checkDeploymentResultSchema 带 coin 的分支。
    const legacySchema = z.object({
      ok: z.literal(false),
      error: z.literal("unknown_market"),
      coin: z.string(),
    });
    expect(legacySchema.parse(checked)).toEqual(legacyUnknownMarket);
    expect(await rpc().startPaperDeployment(input, NO_TRACE)).toEqual({
      ok: false,
      error: "no_market_data",
    });
  });

  it("Bot RPC 只返回模拟部署，HTTP 返回全部模式；模拟工具不能操作实盘", async () => {
    const ownerId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    await server.setLastSeen(ownerId, new Date(START).toISOString());
    const { scriptId, v1 } = await twoVersions(ownerId);
    const owner = env.STRATEGY_OWNER.getByName(ownerId);
    // 用同一份真实存储插入实盘夹具；启动链路在 context 的 fake Bot 单测覆盖。
    const started = await rpc().startPaperDeployment(
      { ownerId, request: { versionId: v1, config: CONFIG } },
      NO_TRACE,
    );
    if (!started.ok) throw new Error(JSON.stringify(started));
    const liveId = crypto.randomUUID();
    await runInDurableObject(owner, (_, state) => {
      const repository = createSqliteDeploymentRepository(state.storage);
      repository.insert(
        { ...started.deployment, id: liveId, mode: "live", nextRunAt: null },
        repository.snapshot(started.deployment.id)!,
      );
    });
    expect(
      (await rpc().listStrategies({ ownerId }, NO_TRACE))[0]?.deployments.map(
        (deployment) => deployment.id,
      ),
    ).toEqual([started.deployment.id]);
    const overview = await rpc().getStrategy({ ownerId, request: { scriptId } }, NO_TRACE);
    if (!overview.ok) throw new Error("overview missing");
    expect(overview.overview.deployments.map((deployment) => deployment.id)).toEqual([
      started.deployment.id,
    ]);
    const http = await httpCall<{ deployments: { deployment: { id: string; mode: string } }[] }>(
      "GET",
      "/deployments",
      "a".repeat(43),
    );
    expect(http.status).toBe(200);
    expect(http.json.deployments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          deployment: expect.objectContaining({ id: liveId, mode: "live" }),
        }),
      ]),
    );
    expect(
      await rpc().getPaperDeployment({ ownerId, request: { deploymentId: liveId } }, NO_TRACE),
    ).toEqual({
      ok: false,
      error: "deployment_not_found",
    });
    expect(await rpc().pausePaperDeployment({ ownerId, deploymentId: liveId }, NO_TRACE)).toEqual({
      ok: false,
      error: "deployment_not_found",
    });
    expect(await rpc().stopPaperDeployment({ ownerId, deploymentId: liveId }, NO_TRACE)).toEqual({
      ok: false,
      error: "deployment_not_found",
    });
    expect(
      await rpc().switchDeploymentVersion(
        { ownerId, request: { deploymentId: liveId, versionId: v1 } },
        NO_TRACE,
      ),
    ).toEqual({ ok: false, error: "deployment_not_found" });
    expect((await owner.deploymentView(liveId))?.deployment.status).toBe("running");
  });

  it("检查 → 启动 → 快照 → 换版本 → 暂停 → 停止：检查不写任何东西，启动后挂上 alarm", async () => {
    const ownerId = await newOwner();
    const { scriptId, v1, v2 } = await twoVersions(ownerId);

    const checked = await rpc().checkPaperDeployment(
      { ownerId, request: { versionId: v1, config: CONFIG } },
      NO_TRACE,
    );
    expect(checked).toMatchObject({
      ok: true,
      script: { id: scriptId, name: "Counting" },
      version: { id: v1, number: 1 },
      config: { coin: "BTC", initialCapital: "2000" },
    });
    expect((await rpc().listStrategies({ ownerId }, NO_TRACE))[0]?.deployments).toEqual([]);

    const started = await rpc().startPaperDeployment(
      {
        ownerId,
        request: {
          versionId: v1,
          config: CONFIG,
          maxDrawdownPct: "30",
        },
      },
      NO_TRACE,
    );
    if (!started.ok) throw new Error(JSON.stringify(started));
    const { id } = started.deployment;
    expect(started.deployment).toMatchObject({
      versionId: v1,
      status: "running",
      maxDrawdownPct: "30",
      config: { initialCapital: "2000" },
    });
    expect(await alarmOf(ownerId)).toBe(afterClose(1));

    expect(
      await rpc().getPaperDeployment(
        { ownerId, request: { deploymentId: id, versionId: v2 } },
        NO_TRACE,
      ),
    ).toMatchObject({
      ok: true,
      preview: {
        deployment: { id, status: "running" },
        script: { id: scriptId },
        version: { id: v1, number: 1 },
        targetVersion: { id: v2, number: 2 },
        account: { equity: "2000" },
      },
    });

    expect(
      await rpc().switchDeploymentVersion(
        { ownerId, request: { deploymentId: id, versionId: v2 } },
        NO_TRACE,
      ),
    ).toMatchObject({ ok: true, deployment: { versionId: v2, status: "running" } });
    expect(await rpc().pausePaperDeployment({ ownerId, deploymentId: id }, NO_TRACE)).toMatchObject(
      {
        ok: true,
        deployment: { status: "paused", pauseReason: "user" },
      },
    );
    expect(await rpc().stopPaperDeployment({ ownerId, deploymentId: id }, NO_TRACE)).toMatchObject({
      ok: true,
      deployment: { status: "stopped", stopReason: "user" },
    });
    expect(await rpc().pausePaperDeployment({ ownerId, deploymentId: id }, NO_TRACE)).toEqual({
      ok: false,
      error: "deployment_stopped",
    });
  });

  it("所有者隔离与 id 形状：别人的部署 / 版本一律当不存在；入参不合契约回 invalid_request", async () => {
    const owner = await newOwner();
    const stranger = await newOwner();
    const { v1 } = await twoVersions(owner);
    const started = await rpc().startPaperDeployment(
      { ownerId: owner, request: { versionId: v1, config: CONFIG } },
      NO_TRACE,
    );
    if (!started.ok) throw new Error(JSON.stringify(started));
    const { id } = started.deployment;

    expect(
      await rpc().getPaperDeployment(
        { ownerId: stranger, request: { deploymentId: id } },
        NO_TRACE,
      ),
    ).toEqual({
      ok: false,
      error: "deployment_not_found",
    });
    expect(
      await rpc().stopPaperDeployment({ ownerId: stranger, deploymentId: id }, NO_TRACE),
    ).toEqual({
      ok: false,
      error: "deployment_not_found",
    });
    expect(
      await rpc().checkPaperDeployment(
        { ownerId: stranger, request: { versionId: v1, config: CONFIG } },
        NO_TRACE,
      ),
    ).toEqual({
      ok: false,
      error: "version_not_found",
    });
    expect(
      await rpc().pausePaperDeployment({ ownerId: owner, deploymentId: "not-a-uuid" }, NO_TRACE),
    ).toEqual({
      ok: false,
      error: "deployment_not_found",
    });
    expect(
      await rpc().switchDeploymentVersion(
        { ownerId: owner, request: { deploymentId: id, versionId: "not-a-uuid" } },
        NO_TRACE,
      ),
    ).toEqual({ ok: false, error: "version_not_found" });
    expect(
      await rpc().startPaperDeployment(
        {
          ownerId: owner,
          request: {
            versionId: v1,
            config: CONFIG,
            maxDrawdownPct: "150",
          },
        },
        NO_TRACE,
      ),
    ).toMatchObject({
      ok: false,
      error: "invalid_request",
      message: expect.stringContaining("maxDrawdownPct"),
    });
  });
});

describe("出处（SIGLA-2187）", () => {
  it("编写入口带 bot：版本与部署落库带 Bot 出处；列表按 Bot 筛；某个 Bot 的策略带部署数；策略页存的版本记用户", async () => {
    const ownerId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const token = "a".repeat(43);
    await server.setLastSeen(ownerId, new Date(START).toISOString());
    const bot = { botId: crypto.randomUUID(), threadId: "thread-1" };
    const provenance = { kind: "bot", ...bot };

    const saved = await rpc().saveStrategyVersion(
      {
        ownerId,
        request: {
          name: "From bot",
          source: SOURCE,
          bot,
        },
      },
      NO_TRACE,
    );
    if (!saved.ok) throw new Error(JSON.stringify(saved));
    expect(saved.version.provenance).toEqual(provenance);
    const started = await rpc().startPaperDeployment(
      {
        ownerId,
        request: {
          versionId: saved.version.id,
          config: CONFIG,
          bot,
        },
      },
      NO_TRACE,
    );
    if (!started.ok) throw new Error(JSON.stringify(started));
    expect(started.deployment.provenance).toEqual(provenance);
    const view = await httpCall<{ deployment: { provenance: unknown } }>(
      "GET",
      `/deployments/${started.deployment.id}`,
      token,
    );
    expect(view.json.deployment.provenance).toEqual(provenance);

    expect(
      (await rpc().listStrategies({ ownerId, filter: { botId: bot.botId } }, NO_TRACE)).map(
        (item) => item.script.id,
      ),
    ).toEqual([saved.script.id]);
    expect(
      await rpc().listStrategies({ ownerId, filter: { botId: "x".repeat(65) } }, NO_TRACE),
    ).toEqual([]);
    const listed = await httpCall<{ scripts: { script: { id: string }; bot: unknown }[] }>(
      "GET",
      `/scripts?botId=${bot.botId}`,
      token,
    );
    expect(listed.json.scripts).toMatchObject([{ script: { id: saved.script.id }, bot }]);
    const ofBot = await httpCall<{ strategies: unknown[] }>(
      "GET",
      `/bots/${bot.botId}/strategies`,
      token,
    );
    expect(ofBot.json.strategies).toEqual([
      { script: saved.script, threadId: bot.threadId, activeDeployments: 1, liveDeployments: 0 },
    ]);

    const byUser = await httpCall<{ version: { provenance: unknown } }>(
      "POST",
      `/scripts/${saved.script.id}/versions`,
      token,
      { source: SOURCE },
    );
    expect(byUser.json.version.provenance).toEqual({ kind: "user" });
    expect(
      await rpc().saveStrategyVersion(
        {
          ownerId,
          request: {
            name: "Bad",
            source: SOURCE,
            bot: { botId: "", threadId: "t" },
          },
        },
        NO_TRACE,
      ),
    ).toMatchObject({
      ok: false,
      error: "invalid_request",
      message: expect.stringContaining("bot.botId"),
    });
  });

  it("只带 botId（SIGLA-2188，Bot 的 Routine 发起的）：出处记 Bot、对话为 null；归属 Bot 与某个 Bot 的策略照常", async () => {
    const ownerId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const token = "a".repeat(43);
    await server.setLastSeen(ownerId, new Date(START).toISOString());
    const botId = crypto.randomUUID();
    const provenance = { kind: "bot", botId, threadId: null };

    const saved = await rpc().saveStrategyVersion(
      {
        ownerId,
        request: {
          name: "From routine",
          source: SOURCE,
          bot: { botId },
        },
      },
      NO_TRACE,
    );
    if (!saved.ok) throw new Error(JSON.stringify(saved));
    expect(saved.version.provenance).toEqual(provenance);
    const started = await rpc().startPaperDeployment(
      {
        ownerId,
        request: {
          versionId: saved.version.id,
          config: CONFIG,
          bot: { botId },
        },
      },
      NO_TRACE,
    );
    if (!started.ok) throw new Error(JSON.stringify(started));
    const view = await httpCall<{ deployment: { provenance: unknown } }>(
      "GET",
      `/deployments/${started.deployment.id}`,
      token,
    );
    expect(view.json.deployment.provenance).toEqual(provenance);
    const listed = await httpCall<{ scripts: { script: { id: string }; bot: unknown }[] }>(
      "GET",
      `/scripts?botId=${botId}`,
      token,
    );
    expect(listed.json.scripts).toMatchObject([
      { script: { id: saved.script.id }, bot: { botId, threadId: null } },
    ]);
    const ofBot = await httpCall<{ strategies: unknown[] }>(
      "GET",
      `/bots/${botId}/strategies`,
      token,
    );
    expect(ofBot.json.strategies).toEqual([
      { script: saved.script, threadId: null, activeDeployments: 1, liveDeployments: 0 },
    ]);
  });
});
