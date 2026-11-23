import { describe, expect, it } from "vitest";

import { versionRoute } from "./version";

const VERSION_ID = "43da8da2-a208-4b9c-9a9d-569e4fb91b3c";

async function getVersion(env: Record<string, unknown>): Promise<Response> {
  return versionRoute.request("https://strategy.testnet.sigla.pro/version", undefined, env);
}

describe("GET /version —— 发布确认探针（ADR-0318 §4.2）", () => {
  it("回 version_metadata 的版本 id 与发布序号，且不进缓存", async () => {
    const res = await getVersion({
      CF_VERSION_METADATA: { id: VERSION_ID, tag: "", timestamp: "" },
      SIGLA_RELEASE: "19473829101",
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ ok: true, versionId: VERSION_ID, release: "19473829101" });
  });

  it("🔒 不回 git sha", async () => {
    const body = await (await getVersion({ SIGLA_COMMIT_SHA: "46ca48cfb" })).json();
    expect(body).not.toHaveProperty("sha");
  });

  it("未绑 version_metadata / 未注入 release → null", async () => {
    expect(await (await getVersion({})).json()).toEqual({
      ok: true,
      versionId: null,
      release: null,
    });
  });
});
