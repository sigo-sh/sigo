import { describe, expect, it } from "vitest";

import { resolveDevBackendOrigins } from "./dev-backend.mjs";

const PORTS = { apiPort: "8787", botPort: "8788", strategyPort: "8789", executionPort: "8790" };

describe("resolveDevBackendOrigins", () => {
  it("未配置 = remote：API、Bot、strategy 与 execution 成组指 staging", () => {
    expect(resolveDevBackendOrigins({ env: {}, ...PORTS })).toEqual({
      backend: "remote",
      apiOrigin: "https://api.testnet.sigla.pro",
      botOrigin: "https://bot.testnet.sigla.pro",
      strategyOrigin: "https://strategy.testnet.sigla.pro",
      executionOrigin: "https://execution.testnet.sigla.pro",
    });
  });

  it("local：API、Bot、strategy 与 execution 成组指本地 Worker 端口", () => {
    expect(
      resolveDevBackendOrigins({
        env: { SIGLA_DEV_BACKEND: "local" },
        apiPort: "8790",
        botPort: "8890",
        strategyPort: "8990",
        executionPort: "9090",
      }),
    ).toEqual({
      backend: "local",
      apiOrigin: "http://localhost:8790",
      botOrigin: "http://localhost:8890",
      strategyOrigin: "http://localhost:8990",
      executionOrigin: "http://localhost:9090",
    });
  });

  it("未知取值启动即炸", () => {
    expect(() =>
      resolveDevBackendOrigins({ env: { SIGLA_DEV_BACKEND: "staging" }, ...PORTS }),
    ).toThrow(/SIGLA_DEV_BACKEND/);
  });

  it.each(["SIGLA_PUBLIC_API_BASE_URL", "SIGLA_PUBLIC_BOT_BASE_URL"])(
    "dev 下残留 %s 启动即炸（单独配一轴 = 可配出 API / Bot 错配）",
    (name) => {
      expect(() =>
        resolveDevBackendOrigins({ env: { [name]: "http://localhost:8788" }, ...PORTS }),
      ).toThrow(new RegExp(name));
    },
  );
});
