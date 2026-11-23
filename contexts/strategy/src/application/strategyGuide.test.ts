import { describe, expect, it } from "vitest";

import { STRATEGY_GUIDE, STRATEGY_GUIDE_EXAMPLES } from "../domain/guide/strategyGuide";
import { SCRIPT_BUILTINS } from "../domain/script/globals";
import { DSL_GLOBALS, type StrategyDsl } from "../domain/signal/dsl";
import { createSignalRuntime } from "../domain/signal/runtime";
import { RunConfigSchema } from "../domain/value-objects/runConfig";
import { TIMEFRAMES } from "../domain/value-objects/timeframe";
import { DSL_VERSION } from "../domain/value-objects/versions";
import { createChunkedArchive } from "../infrastructure/archive/chunkedArchive";
import { SAMPLE_ARCHIVE_RANGE, SAMPLE_CHUNKS } from "../infrastructure/archive/sampleArchive";
import { createBacktestDetailsStore } from "../infrastructure/backtests/backtestDetailsStore";
import { createNodeSqliteStorage } from "../infrastructure/sqlite/__fixtures__/nodeSqliteStorage";
import { migrateStrategySchema } from "../infrastructure/sqlite/migrate";
import { STRATEGY_SCHEMA_MIGRATIONS } from "../infrastructure/sqlite/migrations";
import { createSqliteStrategyRepository } from "../infrastructure/sqlite/strategyRepository";
import { createMemoryChunkBucket } from "../testing/memoryChunkBucket";
import { createInProcessSandbox } from "./__fixtures__/inProcessSandbox";
import { runScriptBacktest, saveScriptVersion } from "./authoring";
import { createBacktestRunner, type BacktestDeps } from "./backtests";

// 给 AI 的 DSL 指南（SIGLA-1876 AC「覆盖所有已实现的 API，并附示例」）：API 清单从运行时实现里取（不手抄），加了新 API
// 而指南没写就红；每个示例都要过静态校验、并在样例行情上跑完回测不出错。

/** 运行时真正注入给脚本的对象（抓一次求值时的 dsl）。 */
function injectedDsl(): StrategyDsl {
  let captured: StrategyDsl | null = null;
  const runtime = createSignalRuntime((dsl) => {
    captured = dsl;
  }, {});
  runtime.evaluate({ open: 1, high: 1, low: 1, close: 1, volume: 1 });
  if (captured === null) throw new Error("script was not evaluated");
  return captured;
}

const text = STRATEGY_GUIDE.text;

describe("STRATEGY_GUIDE：覆盖全部已实现的 DSL", () => {
  it("带当前 DSL 版本", () => {
    expect(STRATEGY_GUIDE.dslVersion).toBe(DSL_VERSION);
  });

  it("每个注入的全局名都写到了", () => {
    for (const name of DSL_GLOBALS) expect(text).toContain(`\`${name}`);
  });

  it("input / ta / strategy 的每个方法都写到了（取自运行时）", () => {
    const dsl = injectedDsl();
    for (const api of ["input", "ta", "strategy"] as const) {
      const methods = Object.entries(dsl[api])
        .filter(([, value]) => typeof value === "function")
        .map(([name]) => name);
      expect(methods.length).toBeGreaterThan(0);
      for (const method of methods) expect(text).toContain(`${api}.${method}(`);
    }
  });

  it("校验器放行的每个内建都写到了（取自白名单）", () => {
    for (const name of SCRIPT_BUILTINS) expect(text).toContain(`\`${name}`);
  });

  it("每条价格序列的 `.at(n)` 写法都写到了", () => {
    for (const name of ["open", "high", "low", "close", "volume"] as const) {
      expect(text).toContain(`${name}.at(`);
    }
  });

  it("下单选项、仓位口径、参数上下限与可选周期都写到了", () => {
    for (const option of [
      "qty",
      "qty_type",
      "fixed",
      "percent_of_equity",
      "cash",
      "risk",
      "limit",
      "stop",
      "trail_offset",
      "trail_price",
      "reason",
      "minval",
      "maxval",
    ]) {
      expect(text).toContain(option);
    }
    for (const interval of TIMEFRAMES) expect(text).toContain(`\`${interval}\``);
  });

  it("每个示例都原样出现在指南里", () => {
    expect(STRATEGY_GUIDE_EXAMPLES.length).toBeGreaterThanOrEqual(4);
    for (const example of STRATEGY_GUIDE_EXAMPLES) expect(text).toContain(example.source);
  });
});

describe("STRATEGY_GUIDE_EXAMPLES：每个示例都能存成版本、在样例行情上跑完回测", () => {
  const storage = createNodeSqliteStorage();
  migrateStrategySchema(storage, STRATEGY_SCHEMA_MIGRATIONS, () => new Date(0));
  const deps: BacktestDeps = {
    repository: createSqliteStrategyRepository(storage.sql),
    archive: createChunkedArchive(createMemoryChunkBucket(SAMPLE_CHUNKS)),
    detailsStore: createBacktestDetailsStore(createMemoryChunkBucket()),
    sandbox: createInProcessSandbox(),
    now: () => SAMPLE_ARCHIVE_RANGE.to,
    newId: () => crypto.randomUUID(),
  };
  const run = createBacktestRunner(deps);

  it.each(STRATEGY_GUIDE_EXAMPLES.map((example) => [example.title, example] as const))(
    "%s",
    async (_title, example) => {
      const saved = await saveScriptVersion(
        deps,
        {
          name: example.title,
          description: "",
          source: example.source,
        },
        storage.transactionSync,
      );
      if (!saved.ok) throw new Error(JSON.stringify(saved));
      const result = await runScriptBacktest(deps, run, {
        versionId: saved.version.id,
        config: RunConfigSchema.parse({ coin: "BTC", interval: "4h", leverage: 3 }),
        from: SAMPLE_ARCHIVE_RANGE.from,
        to: SAMPLE_ARCHIVE_RANGE.to,
      });
      if (!result.ok) throw new Error(result.error);
      expect(result.backtest.outcome).toMatchObject({ status: "completed" });
    },
  );
});
