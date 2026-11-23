/* eslint-disable max-lines -- spike 单文件，按验收条目分路由 */
// SIGLA-1865 spike：Dynamic Workers 沙箱可行性 —— loader Worker。
// 每个路由对应一条验收，返回 JSON 原始结果；驱动脚本见 ../run.mjs。
import { WorkerEntrypoint } from "cloudflare:workers";

// 真实引擎会带 BigNumber 进沙箱（ADR-0226 账本层），冷启动要把它的解析成本算进去
// 必须按文件路径导入，wrangler.jsonc 的 Text 规则才会把它当字符串（按包名导入会被 esbuild 直接打包成 JS）
// eslint-disable-next-line import-x/no-relative-packages -- 要的是源码文本，不是模块
import BIGNUMBER from "../../../../node_modules/bignumber.js/bignumber.mjs";
import ATTACKS from "./guests/attacks.guest.js";
import CLOCK from "./guests/clock.guest.js";
import COMPUTE from "./guests/compute.guest.js";
import MEM from "./guests/mem.guest.js";
import NET from "./guests/net.guest.js";
import PRELUDE from "./guests/prelude.guest.js";
import SPIN from "./guests/spin.guest.js";
import VERSION_TPL from "./guests/version.guest.js";

const COMPAT = "2026-10-01";
// 关闭 Node.js 兼容层（compat date ≥ 2026-08-04 默认开启），见 compatibility-flags 文档「Node.js compatibility flag」
const NO_NODE = ["no_nodejs_compat", "no_nodejs_compat_v2"];

// —— Tail 采集：Dynamic Worker 每次调用结束后，runtime 把 TraceItem 投递到这里（含 cpuTime / wallTime / outcome）——
const TAILS = new Map();

export class Tailer extends WorkerEntrypoint {
  tail(events) {
    const key = this.ctx.props?.key;
    const arr = TAILS.get(key) ?? [];
    for (const e of events) {
      arr.push({
        cpuTime: e.cpuTime,
        wallTime: e.wallTime,
        outcome: e.outcome,
        rpcMethod: e.event?.rpcMethod,
        exceptions: (e.exceptions ?? []).map((x) => `${x.name}: ${x.message}`),
        // 字段清单只在每个 key 的第一条里记一次
        ...(arr.length === 0 ? { fields: Object.keys(e) } : {}),
      });
    }
    TAILS.set(key, arr);
  }
}

async function waitTails(expect, timeoutMs = 5000) {
  // expect: { key: 期望的事件数 }
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const missing = Object.entries(expect).filter(([k, n]) => (TAILS.get(k)?.length ?? 0) < n);
    if (missing.length === 0 || Date.now() > deadline) break;
    await scheduler.wait(100);
  }
  const out = {};
  for (const k of Object.keys(expect)) out[k] = TAILS.get(k) ?? null;
  return out;
}

// —— 工具 ——
const json = (o, status = 200) =>
  new Response(JSON.stringify(o, null, 2), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

const errInfo = (e) => ({
  name: e?.name,
  ctor: e?.constructor?.name,
  message: String(e?.message ?? e),
  remote: e?.remote,
  retryable: e?.retryable,
  overloaded: e?.overloaded,
});

const rid = () => crypto.randomUUID().slice(0, 8);

const pct = (arr, p) => {
  const a = arr.filter((x) => typeof x === "number").sort((x, y) => x - y);
  if (a.length === 0) return null;
  return a[Math.min(a.length - 1, Math.ceil((p / 100) * a.length) - 1)];
};
const stats = (arr) => ({
  n: arr.length,
  p50: pct(arr, 50),
  p95: pct(arr, 95),
  min: pct(arr, 0.0001),
  max: pct(arr, 100),
});

// 与 guests/compute.guest.js 的 genBars 相同（loader 侧生成数据再经 RPC 传入，贴近「DO 读归档 → 传给沙箱」）
function genBars(n, seed) {
  let s = seed >>> 0 || 1;
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const open = new Float64Array(n);
  const high = new Float64Array(n);
  const low = new Float64Array(n);
  const close = new Float64Array(n);
  let px = 60000;
  for (let i = 0; i < n; i++) {
    const o = px;
    const c = o * (1 + (rnd() - 0.5) * 0.01);
    open[i] = o;
    close[i] = c;
    high[i] = Math.max(o, c) * (1 + rnd() * 0.003);
    low[i] = Math.min(o, c) * (1 - rnd() * 0.003);
    px = c;
  }
  return { open, high, low, close };
}

// 用户脚本：一个 run() + 填充到 kb KB 的辅助函数（量 64KB 脚本的解析成本）
function userScript(kb) {
  let src = "export function run(ctx) { return ctx.x + 1; }\n";
  let i = 0;
  while (src.length < kb * 1024) {
    src += `export function helper${i}(a, b) { const t = a * ${i + 1}.5 + b; return t > ${i} ? t - ${i} : t + ${i}; }\n`;
    i++;
  }
  return src;
}

// —— 各类 WorkerCode ——
const sandboxModules = (harden) => ({
  "prelude.js": PRELUDE,
  "prelude-config.json": { json: { harden } },
});

function benchCode(kb, key, ctx, cpuMs) {
  const withUser = kb > 0;
  const entry = `
import { WorkerEntrypoint } from "cloudflare:workers";
import BigNumber from "./bignumber.js";
import "./prelude.js";
import * as compute from "./compute.js";
${withUser ? 'import * as user from "./user.js";' : ""}
export default class extends WorkerEntrypoint {
  evaluate(input) { const r = compute.evaluateOnce(input, BigNumber); ${withUser ? "r.user = user.run({ x: 1 });" : ""} return r; }
  backtest(input) { return compute.backtest(input, BigNumber); }
}`;
  const modules = {
    "entry.js": entry,
    // bignumber.js 在模块初始化时就调用 Math.random()，必须排在 prelude 之前求值
    "bignumber.js": BIGNUMBER,
    "compute.js": COMPUTE,
    ...sandboxModules(false),
  };
  if (withUser) modules["user.js"] = userScript(kb);
  return {
    compatibilityDate: COMPAT,
    mainModule: "entry.js",
    modules,
    globalOutbound: null,
    limits: { cpuMs },
    tails: [ctx.exports.Tailer({ props: { key } })],
  };
}

// 验收 5：同一所有者的多个版本打进一个 Worker，按版本 id 分发
function multiCode({ versionIds, harden, lazy, key, ctx }) {
  const modules = { ...sandboxModules(harden) };
  versionIds.forEach((v, i) => {
    modules[`versions/${v}.js`] = VERSION_TPL.replaceAll("__VERSION_ID__", v).replaceAll(
      "__MULT__",
      String(i + 2),
    );
  });
  const table = lazy
    ? // 懒加载：只有被调用的版本才求值，冷启动不随版本数线性增长
      `const VERSIONS = {${versionIds.map((v) => `"${v}": () => import("./versions/${v}.js")`).join(",")}};`
    : `${versionIds.map((v, i) => `import * as V${i} from "./versions/${v}.js";`).join("\n")}
const VERSIONS = {${versionIds.map((v, i) => `"${v}": async () => V${i}`).join(",")}};`;
  modules["entry.js"] = `
import { WorkerEntrypoint } from "cloudflare:workers";
import "./prelude.js";
${table}
async function mod(versionId) {
  const load = VERSIONS[versionId];
  if (!load) throw new Error("unknown version " + versionId);
  return load();
}
export default class extends WorkerEntrypoint {
  async evaluate(versionId, input) { return (await mod(versionId)).evaluate(input); }
  async pollute(versionId) { return (await mod(versionId)).pollute(); }
  async observe(versionId) { return (await mod(versionId)).observe(); }
}`;
  return {
    compatibilityDate: COMPAT,
    mainModule: "entry.js",
    modules,
    globalOutbound: null,
    limits: { cpuMs: 100 },
    ...(key ? { tails: [ctx.exports.Tailer({ props: { key } })] } : {}),
  };
}

// —— 路由 ——
const routes = {
  // 验收 1：断网
  async "/net"(q, env) {
    const outbound = q.get("outbound") ?? "null"; // null | omit
    const code = { compatibilityDate: COMPAT, mainModule: "net.js", modules: { "net.js": NET } };
    if (outbound === "null") code.globalOutbound = null;
    const w = env.LOADER.get(`net-${outbound}-${q.get("tag") ?? "1"}`, () => code);
    try {
      return { outbound, result: await w.getEntrypoint().probe() };
    } catch (e) {
      return { outbound, loaderCaught: errInfo(e) };
    }
  },

  // 验收 2：cpuMs 终止死循环
  async "/cpu"(q, env, ctx) {
    const limit = Number(q.get("limit") ?? 50);
    const how = q.get("how") ?? "code"; // code | entrypoint | none
    const op = q.get("op") ?? "forever"; // forever | spin | fetch
    const iters = Number(q.get("iters") ?? 1e8);
    const key = `spin-${how}-${limit}-${op}-${q.get("tag") ?? rid()}`;
    const code = {
      compatibilityDate: COMPAT,
      mainModule: "spin.js",
      modules: { "spin.js": SPIN },
      globalOutbound: null,
      tails: [ctx.exports.Tailer({ props: { key } })],
    };
    if (how === "code") code.limits = { cpuMs: limit };
    const w = env.LOADER.get(key, () => code);
    const ep =
      how === "entrypoint"
        ? w.getEntrypoint(null, { limits: { cpuMs: limit } })
        : w.getEntrypoint();
    const before = await ep.id();
    const t0 = Date.now();
    let result;
    let error;
    try {
      if (op === "forever") result = await ep.forever();
      else if (op === "fetch") {
        const r = await ep.fetch("http://guest/");
        result = { status: r.status, body: (await r.text()).slice(0, 300) };
      } else result = await ep.spin(iters);
    } catch (e) {
      error = errInfo(e);
    }
    const wallMs = Date.now() - t0;
    let after;
    try {
      after = await ep.id();
    } catch (e) {
      after = { error: errInfo(e) };
    }
    let afterFreshStub;
    try {
      afterFreshStub = await env.LOADER.get(key, () => code)
        .getEntrypoint()
        .id();
    } catch (e) {
      afterFreshStub = { error: errInfo(e) };
    }
    const tails = await waitTails({ [key]: 4 }, 3000);
    return {
      limit,
      how,
      op,
      iters: op === "spin" ? iters : undefined,
      before,
      wallMs,
      result,
      error,
      after,
      afterFreshStub,
      sameIsolateAfter: before.iso === after?.iso,
      tails: tails[key],
    };
  },

  // 验收 3 附带：Date.now() 在 I/O 之间冻结
  async "/clock"(q, env) {
    const iters = Number(q.get("iters") ?? 2e7);
    // loader 侧同样量一遍
    const l0 = Date.now();
    let x = 0;
    for (let i = 0; i < iters; i++) x = (x + i * 1.0000001) % 1e9;
    const l1 = Date.now();
    await scheduler.wait(20);
    const l2 = Date.now();
    const w = env.LOADER.get(`clock-${q.get("tag") ?? rid()}`, () => ({
      compatibilityDate: COMPAT,
      mainModule: "clock.js",
      modules: { "clock.js": CLOCK },
      globalOutbound: null,
    }));
    const guest = await w.getEntrypoint().run(iters);
    return { loader: { afterBurn: l1 - l0, afterSchedulerWait20: l2 - l1, x }, guest };
  },

  // 验收 3：模块层屏蔽 + 绕过尝试
  async "/sandbox"(q, env) {
    const prelude = q.get("prelude") !== "0";
    const harden = q.get("harden") === "1";
    const entry = `
import { WorkerEntrypoint } from "cloudflare:workers";
${prelude ? 'import { report } from "./prelude.js";' : "const report = null;"}
import { attacks } from "./attacks.js";
export default class extends WorkerEntrypoint {
  async run() { return { report, attacks: await attacks() }; }
  ping() { return "pong"; }
}`;
    // compat date ≥ 2026-08-04 默认开 nodejs_compat，node:* 内建模块可被 import()；nonode=1 显式关掉
    const nonode = q.get("nonode") === "1";
    const key = `sandbox-p${+prelude}-h${+harden}-n${+nonode}-${q.get("tag") ?? rid()}`;
    const w = env.LOADER.get(key, () => ({
      compatibilityDate: COMPAT,
      ...(nonode ? { compatibilityFlags: NO_NODE } : {}),
      mainModule: "entry.js",
      // 对照组不放 prelude 模块：否则用户脚本 import("./prelude.js") 会把 lockdown 跑起来，污染对照
      modules: {
        "entry.js": entry,
        "attacks.js": ATTACKS,
        ...(prelude ? sandboxModules(harden) : {}),
      },
      globalOutbound: null,
      limits: { cpuMs: 1000, ...(q.has("sub") ? { subRequests: Number(q.get("sub")) } : {}) },
    }));
    try {
      return { prelude, harden, nonode, ...(await w.getEntrypoint().run()) };
    } catch (e) {
      return { prelude, harden, nonode, loaderCaught: errInfo(e) };
    }
  },

  // 验收 4：内存上限
  async "/mem"(q, env, ctx) {
    const mode = q.get("mode") ?? "buffer"; // buffer | heap
    const step = Number(q.get("step") ?? 8);
    const max = Number(q.get("max") ?? 512);
    const style = q.get("style") ?? "inc"; // inc：每次调用涨 step；single：一次调用涨到 max
    const key = `mem-${mode}-${style}-${q.get("tag") ?? rid()}`;
    const code = {
      compatibilityDate: COMPAT,
      mainModule: "mem.js",
      modules: { "mem.js": MEM },
      globalOutbound: null,
      tails: [ctx.exports.Tailer({ props: { key } })],
    };
    const ep = env.LOADER.get(key, () => code).getEntrypoint();
    const before = await ep.id();
    const steps = [];
    let error;
    let calls = 1;
    const t0 = Date.now();
    if (style === "single") {
      calls += 1;
      try {
        steps.push(await ep.growTo(step, mode, max));
      } catch (e) {
        error = errInfo(e);
      }
    } else {
      for (let mb = 0; mb < max;) {
        calls += 1;
        try {
          const r = await ep.grow(step, mode);
          steps.push({ ...r, t: Date.now() - t0 });
          mb = r.totalMb;
        } catch (e) {
          error = { ...errInfo(e), atCall: calls, t: Date.now() - t0 };
          break;
        }
      }
    }
    const after = [];
    for (let i = 0; i < 3; i++) {
      calls += 1;
      try {
        after.push(
          await env.LOADER.get(key, () => code)
            .getEntrypoint()
            .id(),
        );
      } catch (e) {
        after.push({ error: errInfo(e) });
      }
    }
    const tails = await waitTails({ [key]: calls }, 3000);
    const tailArr = tails[key] ?? [];
    return {
      mode,
      step,
      max,
      style,
      before,
      lastOk: steps.at(-1) ?? null,
      okCalls: steps.length,
      error,
      after,
      isolateRebuilt: after.some((a) => a.iso && a.iso !== before.iso),
      tailOutcomes: tailArr.map((t) => t.outcome),
      tailLast: tailArr.slice(-5),
    };
  },

  // 验收 5：多版本打包
  async "/multi"(q, env, ctx) {
    const n = Number(q.get("versions") ?? 3);
    const harden = q.get("harden") === "1";
    const lazy = q.get("lazy") !== "0";
    const versionIds = Array.from(
      { length: n },
      (_, i) => `v_${String.fromCharCode(97 + (i % 26))}${i}`,
    );
    const key = `multi-owner1-h${+harden}-l${+lazy}-${q.get("tag") ?? rid()}`;
    const w = env.LOADER.get(key, () => multiCode({ versionIds, harden, lazy, key, ctx }));
    const ep = w.getEntrypoint();
    const calls = [];
    for (let r = 0; r < 2; r++)
      for (const v of versionIds) calls.push(await ep.evaluate(v, { x: 10 }));
    let unknown;
    try {
      await ep.evaluate("v_missing", { x: 1 });
    } catch (e) {
      unknown = errInfo(e);
    }
    const pollution = {
      pollute: await ep.pollute(versionIds[0]),
      observedByOther: await ep.observe(versionIds[1]),
    };
    const tails = await waitTails({ [key]: calls.length + 3 }, 3000);
    return {
      key,
      harden,
      lazy,
      versionIds,
      calls,
      unknown,
      pollution,
      tailCpu: (tails[key] ?? []).map((t) => [t.rpcMethod, t.cpuTime, t.wallTime, t.outcome]),
    };
  },

  // 验收 6：冷启动 / 单次求值 CPU / 单次回测 CPU
  async "/bench"(q, env, ctx) {
    const mode = q.get("mode") ?? "cold"; // cold | warm | backtest
    const n = Number(q.get("n") ?? 20);
    const kb = Number(q.get("kb") ?? 0);
    const bars = Number(q.get("bars") ?? (mode === "backtest" ? 35040 : 1000));
    const stateKb = Number(q.get("stateKb") ?? 0);
    const cpuMs = Number(q.get("cpuMs") ?? (mode === "backtest" ? 30000 : 1000));
    const runId = q.get("tag") ?? rid();
    const data = genBars(bars, 42);
    const state = { equity: "10000", ...(stateKb ? { blob: "x".repeat(stateKb * 1024) } : {}) };
    const samples = [];
    const expect = {};
    let warmAvgMs;
    if (mode === "cold") {
      for (let i = 0; i < n; i++) {
        const key = `cold-${runId}-${i}`;
        const ep = env.LOADER.get(key, () => benchCode(kb, key, ctx, cpuMs)).getEntrypoint();
        const t0 = Date.now();
        const r = await ep.evaluate({ close: data.close, state });
        const t1 = Date.now();
        await ep.evaluate({ close: data.close, state });
        const t2 = Date.now();
        samples.push({ key, coldWall: t1 - t0, warmWall: t2 - t1, signal: r.signal });
        expect[key] = 2;
      }
    } else if (mode === "warm") {
      const key = `warm-${runId}`;
      const ep = env.LOADER.get(key, () => benchCode(kb, key, ctx, cpuMs)).getEntrypoint();
      await ep.evaluate({ close: data.close, state });
      // Date.now() 只有毫秒精度，单次热调用常 <1ms：另记 n 次总墙钟 / n
      const tAll = Date.now();
      for (let i = 0; i < n; i++) {
        const t0 = Date.now();
        await ep.evaluate({ close: data.close, state });
        samples.push({ key, warmWall: Date.now() - t0 });
      }
      warmAvgMs = (Date.now() - tAll) / n;
      expect[key] = n + 1;
    } else {
      const key = `bt-${runId}`;
      const ep = env.LOADER.get(key, () => benchCode(kb, key, ctx, cpuMs)).getEntrypoint();
      for (let i = 0; i < n; i++) {
        const t0 = Date.now();
        try {
          const r = await ep.backtest(data);
          samples.push({ key, wall: Date.now() - t0, result: r });
        } catch (e) {
          samples.push({ key, wall: Date.now() - t0, error: errInfo(e) });
        }
      }
      expect[key] = n;
    }
    const tails = await waitTails(expect, 8000);
    // 每个 key 的事件按调用顺序到达：cold 模式第 0 条 = 冷调用，第 1 条 = 热调用
    const cpuCold = [];
    const cpuWarm = [];
    const tailWallCold = [];
    for (const evs of Object.values(tails)) {
      if (!evs) continue;
      if (mode === "cold") {
        cpuCold.push(evs[0]?.cpuTime);
        tailWallCold.push(evs[0]?.wallTime);
        cpuWarm.push(evs[1]?.cpuTime);
      } else if (mode === "warm") {
        evs.slice(1).forEach((e) => cpuWarm.push(e.cpuTime));
      } else {
        evs.forEach((e) => cpuWarm.push(e.cpuTime));
      }
    }
    const tailsReceived = Object.values(tails).reduce((a, evs) => a + (evs?.length ?? 0), 0);
    return {
      mode,
      n,
      kb,
      bars,
      stateKb,
      cpuMs,
      warmAvgMs,
      tailsReceived,
      tailsExpected: Object.values(expect).reduce((a, b) => a + b, 0),
      wall: {
        cold: stats(samples.map((s) => s.coldWall)),
        warm: stats(samples.map((s) => s.warmWall ?? s.wall)),
      },
      cpu: { cold: stats(cpuCold), warm: stats(cpuWarm) },
      tailWallCold: stats(tailWallCold),
      sampleTail: Object.values(tails)[0]?.slice(0, 2),
      samples: samples.slice(0, 3),
      backtestResult: mode === "backtest" ? (samples[0]?.result ?? samples[0]?.error) : undefined,
    };
  },

  // 验收 5：计费计数对照组（固定 id，便于和 GraphQL 的 distinctDynamicWorkerCount 对账）
  async "/billing"(q, env) {
    const step = q.get("step");
    const day = q.get("day") ?? "d";
    const mk = (ver) => ({
      compatibilityDate: COMPAT,
      mainModule: "m.js",
      modules: {
        "m.js": `import { WorkerEntrypoint } from "cloudflare:workers";
export default class extends WorkerEntrypoint { ping() { return "${ver}"; } }`,
      },
      globalOutbound: null,
    });
    const out = [];
    if (step === "A")
      for (let i = 0; i < 5; i++)
        out.push(
          await env.LOADER.get(`billing-${day}-A`, () => mk("v1"))
            .getEntrypoint()
            .ping(),
        );
    else if (step === "B")
      for (let i = 0; i < 3; i++)
        out.push(
          await env.LOADER.get(`billing-${day}-B`, () => mk("v1"))
            .getEntrypoint()
            .ping(),
        );
    else if (step === "C")
      for (let i = 0; i < 3; i++) out.push(await env.LOADER.load(mk("v1")).getEntrypoint().ping());
    else if (step === "D") {
      const versionIds = ["v_a0", "v_b1", "v_c2"];
      const key = `billing-${day}-owner1-bundle`;
      const ep = env.LOADER.get(key, () =>
        multiCode({ versionIds, harden: true, lazy: true }),
      ).getEntrypoint();
      for (let r = 0; r < 3; r++)
        for (const v of versionIds) out.push((await ep.evaluate(v, { x: 1 })).version);
    } else if (step === "E") {
      // 同 id 换代码：文档要求「内容变了必须换 id」，这里看 runtime 是否复用旧 isolate
      for (let i = 0; i < 3; i++)
        out.push(
          await env.LOADER.get(`billing-${day}-A`, () => mk("v2"))
            .getEntrypoint()
            .ping(),
        );
    } else return { error: "step 必须是 A|B|C|D|E" };
    return { step, out };
  },
};

// eslint-disable-next-line import-x/no-default-export -- Workers 入口必须 default export
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const handler = routes[url.pathname];
    if (!handler) return json({ routes: Object.keys(routes) }, 404);
    try {
      return json(await handler(url.searchParams, env, ctx));
    } catch (e) {
      return json({ loaderError: errInfo(e), stack: String(e?.stack ?? "") }, 500);
    }
  },
};
/* eslint-enable max-lines -- 与文件头的 disable 成对 */
