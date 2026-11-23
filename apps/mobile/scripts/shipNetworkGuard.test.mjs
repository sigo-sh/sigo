import { describe, expect, it } from "vitest";

import {
  checkIpaFreshness,
  checkLogNetwork,
  checkOriginTable,
  NETWORK_ORIGINS,
  parseArgs,
  parseBuilderEnv,
} from "./shipNetworkGuard.mjs";

/**
 * 真实日志形状的截断样本：本地构建把 eas.json 全文打进 `[READ_EAS_JSON]`，
 * 而 `production-testnet` extends `production` ⇒ 两网的值都在日志里；
 * 权威真值只在 `[START_BUILD]` 之后打印的 `builderEnvironment.env`。
 */
const LOG_WITH_EAS_JSON_DUMP = `[READ_EAS_JSON] {
  "cli": { "appVersionSource": "remote", "requireCommit": true },
  "build": {
    "production": {
      "channel": "production",
      "env": { "EXPO_PUBLIC_HL_NETWORK": "mainnet" }
    },
    "production-testnet": {
      "extends": "production",
      "channel": "production-testnet",
      "env": { "EXPO_PUBLIC_HL_NETWORK": "testnet" }
    }
  }
}
[SETUP_WORKINGDIR] Preparing workingdir /tmp/eas-build-local-nodejs/382a3f8b
[START_BUILD] Starting build
  "job": {
    "type": "managed",
    "platform": "ios",
    "builderEnvironment": {
      "env": {
        "EXPO_PUBLIC_HL_NETWORK": "testnet",
        "EXPO_PUBLIC_FILL_NOTIFICATIONS_IOS": "true",
        "EXPO_PUBLIC_FILL_NOTIFICATIONS_ANDROID": "true"
      }
    },
    "cache": { "disabled": false }
  },
Build successful
`;

describe("shipNetworkGuard 日志解析（submit 前网络闸）", () => {
  it("样本确实复现了「裸 grep 二义」这个坑", () => {
    // 这条断言守的是 fixture 本身：若哪天 eas build 不再回显 eas.json，样本就该换新的，
    // 否则闸的测试会变成「测了一个不存在的场景」。
    const values = new Set(
      [...LOG_WITH_EAS_JSON_DUMP.matchAll(/"EXPO_PUBLIC_HL_NETWORK": "([a-z]+)"/g)].map(
        ([, value]) => value,
      ),
    );
    expect([...values].sort()).toEqual(["mainnet", "testnet"]);
  });

  it("只认 builderEnvironment.env，不被 eas.json 全文干扰", () => {
    const parsed = parseBuilderEnv(LOG_WITH_EAS_JSON_DUMP);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error("unreachable");
    expect(parsed.env.EXPO_PUBLIC_HL_NETWORK).toBe("testnet");
    expect(parsed.env.EXPO_PUBLIC_FILL_NOTIFICATIONS_IOS).toBe("true");
  });

  it("期望网络与 job env 一致 ⇒ 无问题", () => {
    expect(checkLogNetwork(LOG_WITH_EAS_JSON_DUMP, "testnet")).toEqual([]);
  });

  it("期望网络与 job env 不一致 ⇒ 报出实际值", () => {
    const problems = checkLogNetwork(LOG_WITH_EAS_JSON_DUMP, "mainnet");
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/"testnet"/);
    expect(problems[0]).toMatch(/"mainnet"/);
  });

  it("job env 漏了 EXPO_PUBLIC_HL_NETWORK ⇒ 报 fail-fast", () => {
    const log = LOG_WITH_EAS_JSON_DUMP.replace(
      '        "EXPO_PUBLIC_HL_NETWORK": "testnet",\n',
      "",
    );
    const problems = checkLogNetwork(log, "testnet");
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/没有 EXPO_PUBLIC_HL_NETWORK/);
  });

  it("没有 builderEnvironment 块 ⇒ fail-closed", () => {
    const problems = checkLogNetwork('[READ_EAS_JSON] { "build": {} }\n', "testnet");
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/找不到 "builderEnvironment"/);
  });

  it("多个 builderEnvironment 块 ⇒ fail-closed", () => {
    const log = `${LOG_WITH_EAS_JSON_DUMP}${LOG_WITH_EAS_JSON_DUMP}`;
    const problems = checkLogNetwork(log, "testnet");
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/2 个 "builderEnvironment" 块/);
  });
});

describe("shipNetworkGuard origin 常量表", () => {
  it("该网的两个 origin 都在 ⇒ 通过（另一网的也在不影响判定）", () => {
    const found = [
      "https://api.sigla.pro",
      "https://api.testnet.sigla.pro",
      "https://bot.sigla.pro",
      "https://bot.testnet.sigla.pro",
    ];
    expect(checkOriginTable(found, "testnet")).toEqual([]);
    expect(checkOriginTable(found, "mainnet")).toEqual([]);
  });

  it("缺该网 origin ⇒ 点名缺哪一个", () => {
    const problems = checkOriginTable(["https://api.testnet.sigla.pro"], "testnet");
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/https:\/\/bot\.testnet\.sigla\.pro/);
  });

  it("两网的期望集合互不重叠", () => {
    const overlap = NETWORK_ORIGINS.testnet.filter((origin) =>
      NETWORK_ORIGINS.mainnet.includes(origin),
    );
    expect(overlap).toEqual([]);
  });
});

describe("shipNetworkGuard ipa 新鲜度", () => {
  it("ipa 晚于日志 ⇒ 通过", () => {
    expect(checkIpaFreshness({ ipaBirthtimeMs: 2000, logBirthtimeMs: 1000 })).toEqual([]);
  });

  it("ipa 明显早于日志 ⇒ 判定为上一次的产物", () => {
    const problems = checkIpaFreshness({ ipaBirthtimeMs: 1000, logBirthtimeMs: 60_000 });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/早于本次构建日志/);
  });
});

describe("shipNetworkGuard 参数解析", () => {
  it("收 --log / --ipa / --network", () => {
    expect(
      parseArgs(["--log", "/tmp/b.log", "--ipa", "build-1.ipa", "--network", "testnet"]),
    ).toEqual({ log: "/tmp/b.log", ipa: "build-1.ipa", network: "testnet" });
  });

  it("缺省 --ipa 时留 null（CLI 取最新 build-*.ipa）", () => {
    expect(parseArgs(["--log", "/tmp/b.log", "--network", "testnet"])).toEqual({
      log: "/tmp/b.log",
      ipa: null,
      network: "testnet",
    });
  });
});
