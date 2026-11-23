// 本机测量。用法：pnpm -F strategy sandbox:build && node docs/spikes/strategy-cross-series/probe.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { serialize } from "node:v8";

const requireStrategy = createRequire(
  new URL("../../../apps/strategy/package.json", import.meta.url),
);
const { Miniflare } = requireStrategy("miniflare");
const { build } = requireStrategy("esbuild");
const {
  outputFiles: [entry],
} = await build({
  stdin: {
    contents: 'export { workload as default } from "./workload.mjs";',
    resolveDir: fileURLToPath(new URL(".", import.meta.url)),
  },
  bundle: true,
  write: false,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  mainFields: ["module", "main"],
  loader: { ".txt": "text" },
  // 本地测量直接打包归档投影和沙箱装配的源文件。
  alias: {
    "strategy/src": fileURLToPath(new URL("../../../apps/strategy/src", import.meta.url)),
    "@sigla/strategy/src": fileURLToPath(
      new URL("../../../contexts/strategy/src", import.meta.url),
    ),
  },
});

const mf = new Miniflare({
  inspectorPort: 0,
  workers: [
    {
      name: "sig200-probe",
      modules: [{ type: "ESModule", path: "probe.js", contents: entry.text }],
      compatibilityDate: "2026-07-20",
      workerLoaders: { LOADER: {} },
    },
  ],
});

try {
  await mf.ready;
  const pid = execFileSync("pgrep", ["-P", String(process.pid), "workerd"], {
    encoding: "utf8",
  }).trim();
  function processStats() {
    const [cpu, rss] = execFileSync("ps", ["-p", pid, "-o", "time=", "-o", "rss="], {
      encoding: "utf8",
    })
      .trim()
      .split(/\s+/);
    const seconds = cpu.split(":").reduce((previous, part) => previous * 60 + Number(part), 0);
    return { cpuMs: Math.round(seconds * 1000), rssKiB: Number(rss) };
  }
  async function call(path) {
    const res = await mf.dispatchFetch(`http://localhost${path}`);
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  }
  async function measure(path, count) {
    const before = processStats();
    const result = await call(`${path}?count=${count}`);
    const after = processStats();
    return { meanCpuMs: (after.cpuMs - before.cpuMs) / count, rssKiB: after.rssKiB, result };
  }
  async function heapUsage(tier) {
    const inspector = new URL("/json/list", await mf.getInspectorURL());
    inspector.protocol = "http:";
    const targets = await (await fetch(inspector)).json();
    const target = targets.find(({ id }) => id.startsWith(`LOADER:strategy-bundle-${tier}:`));
    assert(target, `no inspector target for ${tier}`);
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    try {
      return await new Promise((resolve, reject) => {
        socket.addEventListener("open", () => {
          socket.send(JSON.stringify({ id: 1, method: "Runtime.getHeapUsage" }));
        });
        socket.addEventListener("message", ({ data }) => {
          const response = JSON.parse(data);
          if (response.id === 1) {
            if (response.error) reject(new Error(response.error.message));
            else resolve(response.result);
          }
        });
        socket.addEventListener("error", reject, { once: true });
      });
    } finally {
      socket.close();
    }
  }
  function payload(input) {
    const candleColumns = Object.fromEntries(
      Object.entries(input.candleColumns).map(([key, column]) => [
        key,
        { ...column, values: new Float64Array(column.values) },
      ]),
    );
    const values = Object.values(candleColumns).reduce(
      (sum, column) => sum + column.values.length,
      0,
    );
    return { values, bytes: serialize({ ...input, candleColumns }).byteLength };
  }
  for (const bars of [35_040, 48_960]) {
    const inputs = await call(`/prepare?bars=${bars}`);
    const step = await measure("/step", 1);
    const hotStep = await measure("/step", 200);
    const backtest = await measure("/backtest", 1);
    const hotBacktest = await measure("/backtest", 5);
    assert.equal(backtest.result.bars, bars);
    assert(backtest.result.fills > 0);
    assert.equal(step.result.bars, 5001);
    process.stdout.write(
      `${JSON.stringify(
        {
          bars,
          stepInput: payload(inputs.step),
          backtestInput: payload(inputs.backtest),
          step,
          hotStep,
          backtest,
          hotBacktest,
          evaluateHeap: await heapUsage("evaluate"),
          backtestHeap: await heapUsage("backtest"),
        },
        null,
        2,
      )}\n`,
    );
  }
} finally {
  await mf.dispose();
}
