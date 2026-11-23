import { describe, expect, it } from "vitest";

import { assertMainnetSentryBuild, mainnetSentryBuildProblems } from "./buildGuard.mjs";

const COMPLETE = {
  network: "mainnet",
  dsn: "https://k@o1.ingest.us.sentry.io/1",
  authToken: "token",
  org: "sigla",
} as const;

describe("mainnet 构建 Sentry fail-closed", () => {
  it("testnet / 未设网络：缺什么都放行（只是没有遥测）", () => {
    for (const network of ["testnet", undefined]) {
      expect(
        mainnetSentryBuildProblems({
          target: "web",
          network,
          dsn: undefined,
          authToken: undefined,
          org: undefined,
          probe: true,
          allowUploadFailure: true,
        }),
      ).toEqual([]);
    }
  });

  it("mainnet 齐备：放行", () => {
    expect(() => assertMainnetSentryBuild({ target: "web", ...COMPLETE })).not.toThrow();
  });

  it.each([
    ["web 缺 DSN", { target: "web", dsn: "" }, /SIGLA_PUBLIC_SENTRY_DSN/],
    ["web 缺 token", { target: "web", authToken: undefined }, /SENTRY_AUTH_TOKEN/],
    ["web 缺 org", { target: "web", org: " " }, /SENTRY_ORG/],
    ["桌面渲染层带探针", { target: "desktop-renderer", probe: true }, /SIGLA_PUBLIC_SENTRY_PROBE/],
    ["桌面 main 缺 token", { target: "desktop-main", authToken: "" }, /SENTRY_AUTH_TOKEN/],
    ["mobile 缺 DSN", { target: "mobile", dsn: undefined }, /EXPO_PUBLIC_SENTRY_DSN/],
    ["mobile 允许上传失败", { target: "mobile", allowUploadFailure: true }, /SENTRY_ALLOW_FAILURE/],
  ] as const)("mainnet %s：抛错", (_label, patch, message) => {
    expect(() => assertMainnetSentryBuild({ ...COMPLETE, ...patch })).toThrow(message);
  });
});
