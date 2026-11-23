// mainnet 生产构建 fail-closed（ADR-0317，SIG-60）：真起 `vite build`，缺 Sentry 凭据时在 vite.config 求值阶段就失败，
// 不产出任何东西；同样的缺失放在 testnet 不拦（这条只看 config 闸，不跑完整构建）。
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const WEB_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function viteBuild(env) {
  const base = { ...process.env };
  for (const key of ["SENTRY_AUTH_TOKEN", "SENTRY_ORG", "SIGLA_PUBLIC_SENTRY_DSN"])
    delete base[key];
  return spawnSync("pnpm", ["exec", "vite", "build", "--outDir", "/dev/null/unused"], {
    cwd: WEB_ROOT,
    env: {
      ...base,
      NODE_ENV: "production",
      SIGLA_PUBLIC_API_BASE_URL: "https://api.sigla.pro",
      ...env,
    },
    encoding: "utf8",
    timeout: 120_000,
  });
}

describe("web mainnet 构建 Sentry fail-closed", () => {
  it("NETWORK=mainnet 缺 DSN / token / org：vite build 非零退出，报出缺哪几项", () => {
    const run = viteBuild({ NETWORK: "mainnet" });
    const output = `${run.stdout}${run.stderr}`;

    expect(run.status).not.toBe(0);
    expect(output).toContain("mainnet 构建（web）fail-closed");
    expect(output).toContain("SIGLA_PUBLIC_SENTRY_DSN");
    expect(output).toContain("SENTRY_AUTH_TOKEN");
  }, 120_000);

  it("桌面渲染层（VITE_SIGLA_SHELL=desktop）同闸，且带探针也拦", () => {
    const run = viteBuild({
      NETWORK: "mainnet",
      VITE_SIGLA_SHELL: "desktop",
      SIGLA_PUBLIC_SENTRY_DSN: "https://k@o1.ingest.us.sentry.io/1",
      SENTRY_AUTH_TOKEN: "token",
      SENTRY_ORG: "sigla",
      SIGLA_PUBLIC_SENTRY_PROBE: "1",
    });
    const output = `${run.stdout}${run.stderr}`;

    expect(run.status).not.toBe(0);
    expect(output).toContain("mainnet 构建（desktop-renderer）fail-closed");
    expect(output).toContain("SIGLA_PUBLIC_SENTRY_PROBE");
  }, 120_000);
});
