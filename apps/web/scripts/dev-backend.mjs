// dev 构建的后端单开关（SIGLA-1843）：`SIGLA_DEV_BACKEND` 一次决定 API + Bot + strategy + execution 一组 origin（strategy 随 SIGLA-1978、execution 随 SIG-89 加入）。
// bot / strategy 经 service binding 找同环境的 server 校验 users 会话，分开配（本地 API + staging Bot）必挂，
// 故只给成对的取值，单配一轴的旧变量在 dev 下直接拒。生产构建不经过这里（vite.config.mts 只在非生产调用）。
// 纯 JS（.mjs）：vite.config.mts 由 node 直接执行，见该文件顶部注释。

/** remote = staging 两 Worker（CORS 放行 localhost 任意端口，ADR-0222）；local = 本检出的本地 wrangler dev。 */
const DEV_BACKENDS = ["remote", "local"];

const REMOTE = {
  apiOrigin: "https://api.testnet.sigla.pro",
  botOrigin: "https://bot.testnet.sigla.pro",
  strategyOrigin: "https://strategy.testnet.sigla.pro",
  executionOrigin: "https://execution.testnet.sigla.pro",
};

const LEGACY_SINGLE_AXIS_VARS = ["SIGLA_PUBLIC_API_BASE_URL", "SIGLA_PUBLIC_BOT_BASE_URL"];

/**
 * @param {{ env: Record<string, string | undefined>, apiPort: string, botPort: string, strategyPort: string, executionPort: string }} input
 * @returns {{ backend: "remote" | "local", apiOrigin: string, botOrigin: string, strategyOrigin: string, executionOrigin: string }}
 */
export function resolveDevBackendOrigins({ env, apiPort, botPort, strategyPort, executionPort }) {
  for (const name of LEGACY_SINGLE_AXIS_VARS) {
    if (env[name]) {
      throw new Error(
        `dev 构建不再读 ${name}：API 与 Bot 必须同一套后端，改用 SIGLA_DEV_BACKEND=remote|local（SIGLA-1843）。`,
      );
    }
  }
  const backend = parseDevBackend(env["SIGLA_DEV_BACKEND"]);
  if (backend === "remote") return { backend, ...REMOTE };
  return {
    backend,
    apiOrigin: `http://localhost:${apiPort}`,
    botOrigin: `http://localhost:${botPort}`,
    strategyOrigin: `http://localhost:${strategyPort}`,
    executionOrigin: `http://localhost:${executionPort}`,
  };
}

/**
 * 未设 = remote；打错值即炸。根脚本（scripts/web-dev-env.mjs）定起哪些 Worker 时用同一份。
 * @param {string | undefined} value
 * @returns {"remote" | "local"}
 */
export function parseDevBackend(value) {
  const backend = value || "remote";
  if (backend === "remote" || backend === "local") return backend;
  throw new Error(`SIGLA_DEV_BACKEND must be one of ${DEV_BACKENDS.join(" | ")}, got "${backend}"`);
}
