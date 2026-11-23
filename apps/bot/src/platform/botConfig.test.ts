// 发布闸 / 紧急关停的 KV 读（SIGLA-2380 review 第 4 条）：读失败与缺键分开——读失败沿用上次读成功的值，没有就全关。
import { afterEach, describe, expect, it, vi } from "vitest";

import { readConnectorReleaseGates } from "./botConfig";

function kvOf(get: () => Promise<unknown>): KVNamespace {
  return { get } as unknown as KVNamespace;
}

const OWNER = "owner-1";

afterEach(() => vi.restoreAllMocks());

describe("readConnectorReleaseGates", () => {
  it("缺键：按缺省（带闸关、其余开）", async () => {
    const gates = await readConnectorReleaseGates(
      kvOf(() => Promise.resolve(null)),
      "production",
    );
    expect(gates.isOpen("google_calendar", false, OWNER)).toBe(true);
    expect(gates.isOpen("gmail", true, OWNER)).toBe(false);
  });

  it("读失败且没有上次的值：一律关", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const gates = await readConnectorReleaseGates(
      kvOf(() => Promise.reject(new Error("kv down"))),
      "production",
    );
    expect(gates.isOpen("google_calendar", false, OWNER)).toBe(false);
    expect(gates.isOpen("telegram", false, OWNER)).toBe(false);
  });

  it("读失败：沿用上次读成功的值（紧急关停不因 KV 抖动失效）", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    let fail = false;
    const kv = kvOf(() =>
      fail
        ? Promise.reject(new Error("kv down"))
        : Promise.resolve({ releaseGates: { telegram: "closed", gmail: "open" } }),
    );
    const first = await readConnectorReleaseGates(kv, "production");
    expect(first.isOpen("telegram", false, OWNER)).toBe(false);
    fail = true;
    const second = await readConnectorReleaseGates(kv, "production");
    expect(second.isOpen("telegram", false, OWNER)).toBe(false);
    expect(second.isOpen("gmail", true, OWNER)).toBe(true);
    expect(second.isOpen("google_calendar", false, OWNER)).toBe(true);
  });
});
