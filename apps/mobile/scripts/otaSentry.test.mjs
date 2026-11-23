import { describe, expect, it } from "vitest";

import { readEasJson } from "./easJson.mjs";
import { otaSentryEnv } from "./otaSentry.mjs";

const DSN = "https://k@o1.ingest.us.sentry.io/2";
const easJson = {
  build: {
    production: {
      channel: "production",
      env: { EXPO_PUBLIC_HL_NETWORK: "mainnet", EXPO_PUBLIC_SENTRY_DSN: DSN },
    },
    "production-testnet": {
      extends: "production",
      channel: "production-testnet",
      env: { EXPO_PUBLIC_HL_NETWORK: "testnet", SENTRY_ALLOW_FAILURE: "true" },
    },
    preview: { channel: "preview", env: { EXPO_PUBLIC_HL_NETWORK: "testnet" } },
  },
};

describe("otaSentryEnv（SIG-45 review #4）", () => {
  it("按 channel 取同名 build profile 的 DSN（含 extends 链），注入 eas update 子进程 env", () => {
    expect(
      otaSentryEnv({ easJson, channel: "production", baseEnv: {}, sentryAuthToken: "t" }),
    ).toEqual({ network: "mainnet", env: { EXPO_PUBLIC_SENTRY_DSN: DSN }, problems: [] });
    expect(otaSentryEnv({ easJson, channel: "production-testnet", baseEnv: {} }).env).toEqual({
      EXPO_PUBLIC_SENTRY_DSN: DSN,
    });
  });

  it("mainnet 缺 token / 缺 DSN：fail-closed", () => {
    expect(otaSentryEnv({ easJson, channel: "production", baseEnv: {} }).problems).toEqual([
      expect.stringContaining("SENTRY_AUTH_TOKEN"),
    ]);
    const noDsn = {
      build: { production: { env: { EXPO_PUBLIC_HL_NETWORK: "mainnet" } } },
    };
    expect(
      otaSentryEnv({ easJson: noDsn, channel: "production", baseEnv: {}, sentryAuthToken: "t" })
        .problems,
    ).toEqual([expect.stringContaining("缺 DSN")]);
  });

  it("testnet 缺 DSN / token 不拦（只是没有遥测）", () => {
    expect(otaSentryEnv({ easJson, channel: "preview", baseEnv: {} })).toEqual({
      network: "testnet",
      env: {},
      problems: [],
    });
  });

  it("真 eas.json：production / production-testnet channel 都能取到 DSN", () => {
    const real = readEasJson();
    for (const channel of ["production", "production-testnet"]) {
      expect(
        otaSentryEnv({ easJson: real, channel, baseEnv: {}, sentryAuthToken: "t" }).env
          .EXPO_PUBLIC_SENTRY_DSN,
      ).toMatch(/^https:\/\/.+@.+\.ingest\..*sentry\.io\/\d+$/);
    }
  });
});
