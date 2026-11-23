// @vitest-environment node
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";
import { unstable_readConfig } from "wrangler";

import { createServerApp } from "../app";

// 最低客户端版本闸在 server 的挂载（ADR-0319 §6，SIG-81）：闸本身的规则由 `@sigla/client-version` 测，这里只证「挂对了」——
// 排在 CORS 之后、业务门之前，豁免表命中的路径放行。
const SELF = "https://api.testnet.sigla.pro";
const ENV = { SIGLA_ENV: "staging", CLIENT_VERSION_NETWORK: "testnet" };

function send(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("CF-Connecting-IP", "12.12.12.12");
  return Promise.resolve(
    createServerApp({ now: () => 1_752_800_000_000 }).request(
      new Request(`${SELF}${path}`, { ...init, headers }),
      undefined,
      ENV,
    ),
  );
}

describe("server 的最低客户端版本闸", () => {
  it("不带版本头的会话端点 → 426，先于会话门", async () => {
    const response = await send("/api/user/v1/me/sessions", {
      headers: { Authorization: "Bearer x" },
    });
    expect(response.status).toBe(426);
    expect(await response.json()).toEqual({
      error: "CLIENT_VERSION_UNSUPPORTED",
      platform: null,
      minVersion: null,
    });
  });

  it("带合格版本头 → 放过闸，进到后面的门（裸 env 无 USER_DB 回 503）", async () => {
    const response = await send("/api/user/v1/me/sessions", {
      headers: { "X-Sigla-App-Version": "ios/1.0.0" },
    });
    expect(response.status).not.toBe(426);
  });

  it("豁免：/version、部署探针、公开读端、运营台、群图片直读不要版本头", async () => {
    expect((await send("/version")).status).toBe(200);
    expect((await send("/api/ping/v1")).status).toBe(200);
    for (const path of [
      "/api/user/v1/users/0x0000000000000000000000000000000000000001",
      "/api/ops/v1/reports",
      "/api/social/v1/groups/g1/media/m1/0",
      "/api/csp-report/v1",
    ])
      expect((await send(path)).status, path).not.toBe(426);
  });

  it("CORS 预检放行版本头", async () => {
    const response = await send("/api/user/v1/me/sessions", {
      method: "OPTIONS",
      headers: {
        Origin: "https://testnet.sigla.pro",
        "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "authorization,x-sigla-app-version",
      },
    });
    expect(response.status).toBe(204);
    expect(response.headers.get("Access-Control-Allow-Headers")?.toLowerCase()).toContain(
      "x-sigla-app-version",
    );
  });
});

// 三个 Worker 各环境都要开闸并选对 policy 行：漏配 = 那个环境的闸静默不启用。
describe("三个 Worker 的 CLIENT_VERSION_NETWORK", () => {
  const read = (app: string, file: string, env?: string) => {
    const config = fileURLToPath(new URL(`../../../${app}/${file}`, import.meta.url));
    return (
      unstable_readConfig(env === undefined ? { config } : { config, env }) as {
        vars: Record<string, unknown>;
      }
    ).vars["CLIENT_VERSION_NETWORK"];
  };

  it.each(["server", "bot", "strategy"])(
    "%s：testnet / 本地 = testnet，mainnet = mainnet",
    (app) => {
      expect(read(app, "wrangler.jsonc")).toBe("testnet");
      expect(read(app, "wrangler.jsonc", "mainnet")).toBe("mainnet");
      expect(read(app, "wrangler.local.jsonc")).toBe("testnet");
    },
  );
});
