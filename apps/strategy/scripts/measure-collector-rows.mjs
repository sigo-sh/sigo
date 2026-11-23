// 从仓库根目录运行；传入旧提交可用同一夹具测该提交的 1m 仓储。
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, relative, resolve } from "node:path";

import { build } from "esbuild";

// 沿用 Workers 测试池实际使用的 Miniflare 版本。
const { Miniflare } = createRequire(import.meta.resolve("@cloudflare/vitest-pool-workers"))(
  "miniflare",
);

const revision = process.argv[2];
const root = process.cwd();
const oldCollector = {
  name: "collector-revision",
  setup(builder) {
    // 旧提交的采集实现，配合当前同一份测量夹具。
    builder.onLoad(
      {
        filter:
          /contexts\/strategy\/src\/.*\/(minuteCollector|collectorMigrations|intrabarRepository|minuteArchiveRepository|minuteRows)\.ts$/,
      },
      ({ path }) => ({
        contents: execFileSync("git", ["show", `${revision}:${relative(root, path)}`], {
          encoding: "utf8",
        }),
        resolveDir: dirname(path),
        loader: "ts",
      }),
    );
  },
};

const { outputFiles } = await build({
  stdin: {
    contents: `
      import { DurableObject } from "cloudflare:workers";
      import { ARCHIVE_COLLECTOR_SCHEMA_MIGRATIONS, migrateStrategySchema } from "@sigla/strategy/server";
      import { measureMinuteRows, measureOtherRows } from "./tests/testing/collectorRows.ts";
      export class Measurement extends DurableObject {
        async fetch(request) {
          const storage = this.ctx.storage;
          migrateStrategySchema(storage, ARCHIVE_COLLECTOR_SCHEMA_MIGRATIONS, () => new Date(0));
          const path = new URL(request.url).pathname;
          return Response.json(path === "/1m"
            ? measureMinuteRows(storage, 24)
            : await measureOtherRows(storage, 24));
        }
      }
      export default {
        fetch(request, env) {
          return env.PROBE.getByName(new URL(request.url).pathname).fetch(request);
        }
      };
    `,
    resolveDir: resolve(root, "apps/strategy"),
  },
  bundle: true,
  write: false,
  format: "esm",
  external: ["cloudflare:workers"],
  plugins: revision ? [oldCollector] : [],
});

const mf = new Miniflare({
  modules: true,
  script: outputFiles[0].text,
  compatibilityDate: "2026-07-29",
  durableObjects: { PROBE: { className: "Measurement", useSQLite: true } },
});
try {
  for (const path of ["/1m", "/other"]) {
    const response = await mf.dispatchFetch(`http://localhost${path}`);
    if (!response.ok) throw new Error(await response.text());
    const samples = await response.json();
    const day = samples[0].map((_, column) => samples.reduce((sum, hour) => sum + hour[column], 0));
    process.stdout.write(
      `${JSON.stringify({ path, hour: samples[0], day, month: day.map((rows) => rows * 30) })}\n`,
    );
  }
} finally {
  await mf.dispose();
}
