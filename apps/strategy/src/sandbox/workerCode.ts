import type { ExecutableVersion } from "@sigla/strategy/server";

import ENGINE_SOURCE from "./generated/engine.txt";
import PRELUDE_SOURCE from "./generated/prelude.txt";
import { GUEST_COMPATIBILITY_DATE, GUEST_COMPATIBILITY_FLAGS, SANDBOX_CPU_MS } from "./limits";
import { ENGINE_MODULE, ENTRY_MODULE, PRELUDE_MODULE, versionModuleName } from "./moduleNames";

// 一个沙箱包的 WorkerCode（SIGLA-1865 FINDINGS「对 SIGLA-1870 的落地口径」第 1 / 2 条）。
// 模块按求值顺序：平台 import → 引擎包（含 bignumber.js：它初始化时要调 `Math.random`，必须排在屏蔽层前）→ 屏蔽层 →
// 版本模块（按 id 懒加载，冷启动不随版本数线性增长）。`engine.txt` / `prelude.txt` 是 `scripts/build-sandbox.mjs` 的产物。

/** 入口模块：RPC 方法 `backtest` / `warmup` / `step`（参数都是 `(versionId, input)`）。只走 RPC，不开 `fetch` 入口。 */
function entrySource(versionIds: readonly string[]): string {
  const table = versionIds
    .map(
      (id) =>
        `${JSON.stringify(id)}: () => import(${JSON.stringify(`./${versionModuleName(id)}`)})`,
    )
    .join(",\n  ");
  return `import { WorkerEntrypoint } from "cloudflare:workers";
import { backtest, step, warmup } from "./${ENGINE_MODULE}";
import "./${PRELUDE_MODULE}";

const VERSIONS = {
  ${table}
};

async function compiledOf(versionId) {
  const load = Object.hasOwn(VERSIONS, versionId) ? VERSIONS[versionId] : undefined;
  if (load === undefined) throw new Error("unknown version " + versionId);
  return (await load()).default;
}

export default class StrategySandbox extends WorkerEntrypoint {
  async backtest(versionId, input) {
    return backtest(await compiledOf(versionId), versionId, input);
  }

  async warmup(versionId, input) {
    return warmup(await compiledOf(versionId), versionId, input);
  }

  async step(versionId, input) {
    return step(await compiledOf(versionId), versionId, input);
  }
}
`;
}

/** 包身份里除了版本 id 之外的全部内容：引擎 / 屏蔽层 / 入口模板 / 配置变了，包 id 就跟着变（同 id 必须同代码）。 */
export const SANDBOX_BUILD_INPUT = JSON.stringify({
  engine: ENGINE_SOURCE,
  prelude: PRELUDE_SOURCE,
  entry: entrySource([]),
  compatibilityDate: GUEST_COMPATIBILITY_DATE,
  compatibilityFlags: GUEST_COMPATIBILITY_FLAGS,
  cpuMs: SANDBOX_CPU_MS,
  // 装载时挂所有者的 tail（SIGLA-1886）：配置变了，换一批 id，已在跑的旧 Worker 不会沿用没挂 tail 的配置。
  tails: "owner-sandbox-tailer",
});

/**
 * 一个沙箱包按 CPU 上限分两档装成两个 Worker（同一 id 必须同代码同配置）：`backtest` 档跑整段回测与启动预热，`evaluate`
 * 档跑模拟部署的逐根推进（SIGLA-1877）。代价是同时回测和跑部署的所有者一天按两个 Worker 计费。
 */
export type SandboxTier = keyof typeof SANDBOX_CPU_MS;

export function sandboxWorkerCode(
  versions: readonly ExecutableVersion[],
  tier: SandboxTier,
  /** 收这个 Worker 每次调用的 tail（CPU 时间与结局，SIGLA-1886）；runtime 投递，不经脚本。 */
  tails: readonly Fetcher[] = [],
): WorkerLoaderWorkerCode {
  const modules: Record<string, string> = {
    [ENTRY_MODULE]: entrySource(versions.map((version) => version.id)),
    [ENGINE_MODULE]: ENGINE_SOURCE,
    [PRELUDE_MODULE]: PRELUDE_SOURCE,
  };
  for (const version of versions) {
    modules[versionModuleName(version.id)] = `export default ${version.compiled}`;
  }
  return {
    compatibilityDate: GUEST_COMPATIBILITY_DATE,
    compatibilityFlags: [...GUEST_COMPATIBILITY_FLAGS],
    mainModule: ENTRY_MODULE,
    modules,
    // 断网：不传就继承父 Worker 的网络，必须显式 null（FINDINGS §1）。
    globalOutbound: null,
    limits: { cpuMs: SANDBOX_CPU_MS[tier], subRequests: 0 },
    env: {},
    ...(tails.length === 0 ? {} : { tails: [...tails] }),
  };
}
