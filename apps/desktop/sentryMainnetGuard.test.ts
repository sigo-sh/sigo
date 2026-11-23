// mainnet 打包 fail-closed（ADR-0317，SIG-60）：真起 `electron-vite build`，main 的构建在 buildStart 就失败。
import { spawnSync } from "node:child_process";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const DESKTOP_ROOT = dirname(fileURLToPath(import.meta.url));

describe("desktop mainnet 打包 Sentry fail-closed", () => {
  it("NETWORK=mainnet 缺 token / org 且带探针：electron-vite build 非零退出并报出各项", () => {
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const key of ["SENTRY_AUTH_TOKEN", "SENTRY_ORG"]) delete env[key];
    const run = spawnSync(
      "pnpm",
      ["exec", "electron-vite", "build", "--outDir", "out-guard-test"],
      {
        cwd: DESKTOP_ROOT,
        env: {
          ...env,
          NETWORK: "mainnet",
          SIGLA_PUBLIC_SENTRY_DSN: "https://k@o1.ingest.us.sentry.io/1",
          SIGLA_PUBLIC_SENTRY_PROBE: "1",
        },
        encoding: "utf8",
        timeout: 120_000,
      },
    );
    const output = `${run.stdout}${run.stderr}`;

    expect(run.status).not.toBe(0);
    expect(output).toContain("mainnet 构建（desktop-main）fail-closed");
    expect(output).toContain("SENTRY_AUTH_TOKEN");
    expect(output).toContain("SIGLA_PUBLIC_SENTRY_PROBE");
  }, 120_000);
});
