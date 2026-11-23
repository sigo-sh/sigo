import { describe, expect, it } from "vitest";

import {
  checkAscAppId,
  NETWORK_PROFILE,
  readEasJson,
  resolveBuildEnv,
  resolveSubmitIos,
  stripJsonComments,
} from "./easJson.mjs";
import { readSentryAuthToken } from "./sentryEnv.mjs";
import {
  buildEnv,
  readAppVersion,
  sentryBuildProblems,
  summarizeLog,
  versionProblems,
} from "./shipBuild.mjs";

describe("stripJsonComments", () => {
  it("去掉行 / 块注释，保留字符串里的 //", () => {
    const text = '{\n  // 注释\n  "url": "https://api.sigla.pro", /* 块 */ "a": "x\\"//y"\n}';
    expect(JSON.parse(stripJsonComments(text))).toEqual({
      url: "https://api.sigla.pro",
      a: 'x"//y',
    });
  });
});

describe("resolveSubmitIos", () => {
  const easJson = {
    submit: {
      production: { ios: { ascAppId: "111", ascApiKeyId: "K" } },
      "production-testnet": { extends: "production", ios: { ascAppId: "222" } },
    },
  };
  it("子 profile 覆盖父，继承其余字段", () => {
    expect(resolveSubmitIos(easJson, "production-testnet")).toEqual({
      ascAppId: "222",
      ascApiKeyId: "K",
    });
  });
  it("profile 不存在即抛", () => {
    expect(() => resolveSubmitIos(easJson, "nope")).toThrow("submit.nope");
  });
});

describe("checkAscAppId", () => {
  it("纯数字放行", () => expect(checkAscAppId({ ascAppId: "6835120216" })).toEqual([]));
  it("占位拦下", () => expect(checkAscAppId({ ascAppId: "PENDING-SIGLA-2410" })).toHaveLength(1));
  it("缺失拦下", () => expect(checkAscAppId({})).toHaveLength(1));
});

describe("buildEnv", () => {
  it("带上网络、ASC Key 与团队类型，shell 已有 npm_config_cache 不覆盖", () => {
    const env = buildEnv({
      network: "testnet",
      ios: {
        ascApiKeyPath: "./credentials/k.p8",
        ascApiKeyId: "K",
        ascApiKeyIssuerId: "I",
        appleTeamId: "T",
      },
      baseEnv: { npm_config_cache: "/c" },
    });
    expect(env).toMatchObject({
      EXPO_PUBLIC_HL_NETWORK: "testnet",
      EXPO_ASC_KEY_ID: "K",
      EXPO_ASC_ISSUER_ID: "I",
      EXPO_APPLE_TEAM_ID: "T",
      EXPO_APPLE_TEAM_TYPE: "INDIVIDUAL",
      npm_config_cache: "/c",
    });
    expect(env.EXPO_ASC_API_KEY_PATH).toMatch(/apps\/mobile\/credentials\/k\.p8$/);
  });
});

describe("buildEnv · Sentry（SIG-57）", () => {
  const input = {
    network: "testnet",
    ios: {
      ascApiKeyPath: "./credentials/k.p8",
      ascApiKeyId: "K",
      ascApiKeyIssuerId: "I",
      appleTeamId: "T",
    },
  };

  it("有 token：注入 token / org / project 三项，不关上传", () => {
    const env = buildEnv({ ...input, baseEnv: {}, sentryAuthToken: "tok" });
    expect(env).toMatchObject({
      SENTRY_AUTH_TOKEN: "tok",
      SENTRY_ORG: "sigla",
      SENTRY_PROJECT: "sigla-mobile",
    });
    expect(env.SENTRY_DISABLE_AUTO_UPLOAD).toBeUndefined();
  });

  it("shell 里已有 SENTRY_ORG 时不覆盖", () => {
    const env = buildEnv({ ...input, baseEnv: { SENTRY_ORG: "other" }, sentryAuthToken: "tok" });
    expect(env.SENTRY_ORG).toBe("other");
  });

  it("无 token：三项都不含、不抛，并关掉 build phase 的自动上传（否则 Release 构建会因无凭证判红）", () => {
    const env = buildEnv({ ...input, baseEnv: {} });
    expect(env).not.toHaveProperty("SENTRY_AUTH_TOKEN");
    expect(env).not.toHaveProperty("SENTRY_ORG");
    expect(env).not.toHaveProperty("SENTRY_PROJECT");
    expect(env.SENTRY_DISABLE_AUTO_UPLOAD).toBe("true");
  });
});

describe("readSentryAuthToken", () => {
  it("环境变量优先于文件", () => {
    expect(
      readSentryAuthToken({ SENTRY_AUTH_TOKEN: " from-env " }, () => {
        throw new Error("不该读文件");
      }),
    ).toBe("from-env");
  });
  it("无环境变量读文件并 trim", () => {
    expect(readSentryAuthToken({}, () => "from-file\n")).toBe("from-file");
  });
  it("文件不存在或为空 = undefined，不抛", () => {
    expect(
      readSentryAuthToken({}, () => {
        throw new Error("ENOENT");
      }),
    ).toBeUndefined();
    expect(readSentryAuthToken({}, () => "  \n")).toBeUndefined();
  });
});

describe("summarizeLog", () => {
  it("成功取 build 号", () => {
    expect(summarizeLog("Incremented buildNumber from 7 to 8.\n...\nBuild successful")).toEqual({
      ok: true,
      buildNumber: "8",
    });
  });
  it("新 App 首次初始化也取得到号", () => {
    expect(summarizeLog("Initialized buildNumber with 1.\nBuild successful").buildNumber).toBe("1");
  });
  it("缺凭证指向首次凭证文档", () => {
    const s = summarizeLog(
      "Credentials are not set up. Run this command again in interactive mode.\nError: build command failed.",
    );
    expect(s.ok).toBe(false);
    expect(s.hint).toContain("first-credentials.md");
  });
});

// mainnet 出包 fail-closed（SIG-60）：读真 eas.json，production profile 不许带 SENTRY_ALLOW_FAILURE。
describe("sentryBuildProblems", () => {
  const easJson = readEasJson();

  it("mainnet + token：真 eas.json 的 production profile 放行", () => {
    expect(
      sentryBuildProblems({
        network: "mainnet",
        easJson,
        profile: NETWORK_PROFILE.mainnet,
        baseEnv: {},
        sentryAuthToken: "tok",
      }),
    ).toEqual([]);
  });

  it("mainnet 缺 token：拦下", () => {
    expect(
      sentryBuildProblems({
        network: "mainnet",
        easJson,
        profile: NETWORK_PROFILE.mainnet,
        baseEnv: {},
      }),
    ).toEqual([expect.stringContaining("SENTRY_AUTH_TOKEN")]);
  });

  it("mainnet profile 缺 DSN 或开着 SENTRY_ALLOW_FAILURE：拦下", () => {
    const broken = {
      build: { production: { env: { EXPO_PUBLIC_SENTRY_DSN: "", SENTRY_ALLOW_FAILURE: "true" } } },
    };
    const problems = sentryBuildProblems({
      network: "mainnet",
      easJson: broken,
      profile: "production",
      baseEnv: {},
      sentryAuthToken: "tok",
    });
    expect(problems).toEqual([
      expect.stringContaining("EXPO_PUBLIC_SENTRY_DSN"),
      expect.stringContaining("SENTRY_ALLOW_FAILURE"),
    ]);
  });

  it("testnet 缺 token：放行（只警告），profile 继承链上的 SENTRY_ALLOW_FAILURE 照旧", () => {
    expect(
      sentryBuildProblems({
        network: "testnet",
        easJson,
        profile: NETWORK_PROFILE.testnet,
        baseEnv: {},
      }),
    ).toEqual([]);
    expect(resolveBuildEnv(easJson, NETWORK_PROFILE.testnet).SENTRY_ALLOW_FAILURE).toBe("true");
  });
});

describe("readAppVersion（ADR-0319 §6：发布版本表按原生营销版本登记）", () => {
  it("取 app.json 的 expo.version；缺了即抛", () => {
    expect(readAppVersion(JSON.stringify({ expo: { version: "1.2.0" } }))).toBe("1.2.0");
    expect(() => readAppVersion(JSON.stringify({ expo: {} }))).toThrow();
  });
});

describe("versionProblems（ADR-0368：--version 显式升版）", () => {
  it("x.y.z 合法", () => {
    expect(versionProblems("1.2.3")).toEqual([]);
    expect(versionProblems("0.0.1")).toEqual([]);
  });

  it("预发布后缀 / 少段 / 前导零都红", () => {
    expect(versionProblems("1.0.1-beta")).toHaveLength(1);
    expect(versionProblems("1.0")).toHaveLength(1);
    expect(versionProblems("01.0.1")).toHaveLength(1);
  });
});
