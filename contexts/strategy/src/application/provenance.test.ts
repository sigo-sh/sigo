import { describe, expect, it } from "vitest";

import { countingSource, createDeploymentHarness } from "./__fixtures__/deploymentHarness";
import { botStrategies, saveScriptVersion, strategyList, strategyOverviews } from "./authoring";
import { startScriptDeployment } from "./authoringDeployments";
import { strategyDetail } from "./deployment/performance";
import { SaveScriptVersionRequestSchema, ScriptDeploymentRequestSchema } from "./requests";
import { createScript, saveVersion } from "./strategyScripts";

// 出处（SIGLA-2187）：编写入口（Bot）带了 Bot 与对话就记 Bot 出处、没带记 null；策略页（HTTP）记「所有者自己」。归属 Bot =
// 第一版的 Bot；列表可按 Bot 筛，「某个 Bot 的策略」带活跃部署数与其中的实盘数。装配见 `__fixtures__/deploymentHarness.ts`。

const BOT_A = { botId: "bot-a", threadId: "thread-1" };
const BOT_B = { botId: "bot-b", threadId: "thread-7" };
const BTC_4H = { coin: "BTC", interval: "4h", leverage: 1 } as const;

const save = (input: unknown) => SaveScriptVersionRequestSchema.parse(input);
const deploy = (input: unknown) => ScriptDeploymentRequestSchema.parse(input);

describe("版本的出处", () => {
  it("编写入口带 Bot → Bot 出处；不带 → null；策略页保存 → 所有者自己", async () => {
    const harness = createDeploymentHarness();
    const byBot = await saveScriptVersion(
      harness.deps,
      save({ name: "Dip", source: countingSource(), bot: BOT_A }),
      harness.storage.transactionSync,
    );
    if (!byBot.ok) throw new Error(byBot.error);
    expect(byBot.version.provenance).toEqual({ kind: "bot", ...BOT_A });
    const unknown = await saveScriptVersion(
      harness.deps,
      save({ scriptId: byBot.script.id, source: countingSource() }),
      harness.storage.transactionSync,
    );
    expect(unknown.ok && unknown.version.provenance).toBeNull();
    const byUser = await saveVersion(harness.deps, byBot.script.id, { source: countingSource() });
    expect(byUser.ok && byUser.version.provenance).toEqual({ kind: "user" });
    expect(harness.deps.repository.listVersions(byBot.script.id).map((v) => v.provenance)).toEqual([
      { kind: "bot", ...BOT_A },
      null,
      { kind: "user" },
    ]);
  });

  it("Bot 信息收 botId + threadId，也可以只给 botId（SIGLA-2188）；不认识的键、空串一律 invalid", () => {
    const base = { name: "Dip", source: countingSource() };
    expect(SaveScriptVersionRequestSchema.safeParse({ ...base, bot: { botId: "b" } }).success).toBe(
      true,
    );
    expect(
      SaveScriptVersionRequestSchema.safeParse({ ...base, bot: { botId: "b", threadId: "" } })
        .success,
    ).toBe(false);
    expect(
      SaveScriptVersionRequestSchema.safeParse({ ...base, bot: { botId: "", threadId: "t" } })
        .success,
    ).toBe(false);
    expect(
      SaveScriptVersionRequestSchema.safeParse({ ...base, bot: { ...BOT_A, extra: 1 } }).success,
    ).toBe(false);
  });
});

describe("部署的出处", () => {
  it("编写入口启动带 Bot → Bot 出处；不带 → null；策略页启动 → 所有者自己", async () => {
    const harness = createDeploymentHarness();
    const versionId = harness.version(countingSource());
    const start = (request: unknown) =>
      startScriptDeployment(
        harness.deps,
        (startRequest, provenance) => harness.runner.start(startRequest, provenance),
        deploy(request),
      );
    const byBot = await start({ versionId, config: BTC_4H, bot: BOT_B });
    const unknown = await start({ versionId, config: BTC_4H });
    const byUser = await harness.start();
    if (!byBot.ok || !unknown.ok) throw new Error(JSON.stringify({ byBot, unknown }));
    expect(byBot.deployment.provenance).toEqual({ kind: "bot", ...BOT_B });
    expect(harness.deps.deployments.get(byBot.deployment.id)?.provenance).toEqual({
      kind: "bot",
      ...BOT_B,
    });
    expect(unknown.deployment.provenance).toBeNull();
    expect(byUser.provenance).toEqual({ kind: "user" });
  });
});

describe("归属 Bot 与按 Bot 查询", () => {
  it("归属 = 第一版的 Bot（之后别的 Bot 改也不变）；列表按 Bot 筛；某个 Bot 的策略带活跃部署数与实盘数", async () => {
    const harness = createDeploymentHarness();
    const owned = await saveScriptVersion(
      harness.deps,
      save({ name: "Owned", source: countingSource(), bot: BOT_A }),
      harness.storage.transactionSync,
    );
    const other = await saveScriptVersion(
      harness.deps,
      save({ name: "Other", source: countingSource(), bot: BOT_B }),
      harness.storage.transactionSync,
    );
    if (!owned.ok || !other.ok) throw new Error("not saved");
    // B 给 A 的策略存了第二版：归属还是 A
    await saveScriptVersion(
      harness.deps,
      save({ scriptId: owned.script.id, source: countingSource(), bot: BOT_B }),
      harness.storage.transactionSync,
    );
    const started = await startScriptDeployment(
      harness.deps,
      (request, provenance) => harness.runner.start(request, provenance),
      deploy({ versionId: owned.version.id, config: BTC_4H, bot: BOT_A }),
    );
    if (!started.ok) throw new Error(JSON.stringify(started));

    const list = strategyList(harness.deps);
    const botOf = (scriptId: string) =>
      list.scripts.find((item) => item.script.id === scriptId)?.bot;
    expect(botOf(owned.script.id)).toEqual(BOT_A);
    expect(botOf(other.script.id)).toEqual(BOT_B);
    // 策略页建的（harness 自带的 counting）没有归属 Bot
    expect(botOf(harness.scriptId)).toBeNull();

    const ofA = strategyList(harness.deps, { botId: "bot-a" });
    expect(ofA.scripts.map((item) => item.script.id)).toEqual([owned.script.id]);
    expect(ofA.summary).toMatchObject({ activeDeployments: 1 });
    expect(strategyList(harness.deps, { botId: "bot-b" }).summary.activeDeployments).toBe(0);
    expect(strategyOverviews(harness.deps, { botId: "nobody" })).toEqual([]);
    expect(strategyOverviews(harness.deps)).toHaveLength(3);

    expect(botStrategies(harness.deps, "bot-a")).toEqual([
      {
        script: owned.script,
        threadId: BOT_A.threadId,
        activeDeployments: 1,
        liveDeployments: 0,
      },
    ]);
    expect(botStrategies(harness.deps, "bot-b")).toMatchObject([
      { script: { id: other.script.id }, activeDeployments: 0, liveDeployments: 0 },
    ]);

    expect(strategyDetail(harness.deps, owned.script.id)?.bot).toEqual(BOT_A);
    expect(strategyDetail(harness.deps, harness.scriptId)?.bot).toBeNull();
    // 模板建的：没有归属 Bot，记下模板 id（SIGLA-1881 列表写「From template」）；其余为 null
    const fromTemplate = createScript(harness.deps, { name: "Template", description: "" });
    await saveVersion(harness.deps, fromTemplate.id, { templateId: "rsi-reversion" });
    const withTemplate = strategyList(harness.deps).scripts;
    expect(withTemplate.find((item) => item.script.id === fromTemplate.id)).toMatchObject({
      bot: null,
      templateId: "rsi-reversion",
    });
    expect(withTemplate.find((item) => item.script.id === owned.script.id)?.templateId).toBeNull();
  });
});
