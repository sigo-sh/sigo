// @vitest-environment node
import { describe, expect, it } from "vitest";

import { createServerApp } from "../app";

const VERSION_ID = "43da8da2-a208-4b9c-9a9d-569e4fb91b3c";

function getVersion(env: Record<string, unknown>, query = ""): Promise<Response> {
  return Promise.resolve(
    createServerApp().request(
      new Request(`https://api.testnet.sigla.pro/version${query}`),
      undefined,
      env,
    ),
  );
}

describe("GET /version —— 发布确认探针（ADR-0318 §4.2）", () => {
  it("回 version_metadata 的版本 id 与发布序号，且不进缓存", async () => {
    const res = await getVersion({
      SIGLA_ENV: "production",
      CF_VERSION_METADATA: { id: VERSION_ID, tag: "", timestamp: "" },
      SIGLA_RELEASE: "19473829101",
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ ok: true, versionId: VERSION_ID, release: "19473829101" });
  });

  it("🔒 不回 git sha（部署 var 里有也不回）", async () => {
    const body = await (
      await getVersion({ SIGLA_ENV: "staging", SIGLA_COMMIT_SHA: "46ca48cfb" })
    ).json();
    expect(body).not.toHaveProperty("sha");
  });

  it("未绑 version_metadata / 未注入 release → null（确认方据此判未上线，而不是 200 空壳当通过）", async () => {
    expect(await (await getVersion({})).json()).toEqual({
      ok: true,
      versionId: null,
      release: null,
    });
  });

  it("发布管线探针自带的防缓存参数（确认轮询 release + t、漂移对账 drift）放行；其他参数照旧 400", async () => {
    const env = {
      CF_VERSION_METADATA: { id: VERSION_ID, tag: "", timestamp: "" },
      SIGLA_RELEASE: "7",
    };
    expect((await getVersion(env, "?release=7&t=1763600000000")).status).toBe(200);
    expect((await getVersion(env, "?drift=1763600000000")).status).toBe(200);
    expect((await getVersion(env, "?foo=1")).status).toBe(400);
  });
});
