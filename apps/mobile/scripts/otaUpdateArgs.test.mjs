import { describe, expect, it } from "vitest";

import { assertMissingEnvironmentRejected } from "./otaEnvironmentFootgunProof.mjs";
import { compareFingerprintBaseline, readAppVersion } from "./otaFingerprintGate.mjs";
import { parseEasUpdateArgs, resolveEasUpdateArgv } from "./otaUpdateArgs.mjs";

describe("parseEasUpdateArgs / resolveEasUpdateArgv（SIGLA-669）", () => {
  it("漏 --environment 时硬拒绝，并点名 footgun", () => {
    const resolved = resolveEasUpdateArgv(
      parseEasUpdateArgs(["--channel", "preview", "-m", "fix"]),
    );
    expect(resolved.ok).toBe(false);
    if (resolved.ok) throw new Error("unreachable");
    expect(resolved.error).toMatch(/--environment/);
    expect(resolved.error).toMatch(/undefined/);
  });

  it("channel 与 environment 必须对齐", () => {
    const resolved = resolveEasUpdateArgv(
      parseEasUpdateArgs(["--channel", "preview", "--environment", "production", "-m", "fix"]),
    );
    expect(resolved.ok).toBe(false);
    if (resolved.ok) throw new Error("unreachable");
    expect(resolved.error).toMatch(/必须配 --environment preview/);
  });

  it("preview 合法组合原样透传", () => {
    const resolved = resolveEasUpdateArgv(
      parseEasUpdateArgs(["--channel", "preview", "--environment", "preview", "-m", "fix: copy"]),
    );
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) throw new Error("unreachable");
    expect(resolved.argv).toEqual([
      "--channel",
      "preview",
      "--environment",
      "preview",
      "--message",
      "fix: copy",
    ]);
    expect(resolved.appliedDefaults).toEqual({});
  });

  it("production 未给 rollout 时默认 10%", () => {
    const resolved = resolveEasUpdateArgv(
      parseEasUpdateArgs([
        "--channel",
        "production",
        "--environment",
        "production",
        "-m",
        "fix: crash",
      ]),
    );
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) throw new Error("unreachable");
    expect(resolved.appliedDefaults.rolloutPercentage).toBe(10);
    expect(resolved.argv).toContain("--rollout-percentage");
    expect(resolved.argv).toContain("10");
  });

  it("production-testnet channel 对齐 environment=production", () => {
    const resolved = resolveEasUpdateArgv(
      parseEasUpdateArgs(["--channel=production-testnet", "--environment=production", "-m", "fix"]),
    );
    expect(resolved.ok).toBe(true);
  });
});

describe("assertMissingEnvironmentRejected（反证护栏）", () => {
  it("漏 environment 的推送被护栏拦住", () => {
    expect(assertMissingEnvironmentRejected()).toEqual({ ok: true });
  });
});

describe("compareFingerprintBaseline（OTA 闸纯核）", () => {
  it("从 app.json 读出版本", () => {
    expect(readAppVersion(JSON.stringify({ expo: { version: "1.0.0" } }))).toBe("1.0.0");
  });

  it("version 一致且 hash 一致 → 通过", () => {
    const base = { appVersion: "1.0.0", ios: "aaa", android: "bbb" };
    expect(compareFingerprintBaseline(base, base)).toEqual({ ok: true });
  });

  it("hash 变了但 version 没 bump → 拦 OTA", () => {
    const result = compareFingerprintBaseline(
      { appVersion: "1.0.0", ios: "aaa", android: "bbb" },
      { appVersion: "1.0.0", ios: "ccc", android: "bbb" },
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.error).toMatch(/ios/);
    expect(result.error).toMatch(/bump/);
  });

  it("baseline 版本与当前 appVersion 不一致 → 拦", () => {
    const result = compareFingerprintBaseline(
      { appVersion: "1.0.0", ios: "aaa", android: "bbb" },
      { appVersion: "1.0.1", ios: "aaa", android: "bbb" },
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.error).toMatch(/1\.0\.1/);
  });
});
