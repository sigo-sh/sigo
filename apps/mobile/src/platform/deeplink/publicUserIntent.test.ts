import { afterEach, describe, expect, it } from "vitest";

import { platformRuntime } from "../../boot/platformRuntime";
import { mobileConnectReturnUrl } from "./connectionsReturnIntent";
import { redirectSystemPath } from "./publicUserIntent";

afterEach(() => {
  platformRuntime.network.switchNetwork("testnet");
});

const ADDRESS = "0x3b58a1d9000000000000000000000000000000a1";

describe("系统深链：主页与交易员页对称解析", () => {
  it("合法交易员链接进 /traders/<小写地址>，mainnet / testnet 都认", () => {
    for (const origin of ["https://sigla.pro", "https://testnet.sigla.pro"]) {
      expect(
        redirectSystemPath({
          path: `${origin}/traders/${ADDRESS.toUpperCase().replace("0X", "0x")}`,
          initial: true,
        }),
      ).toBe(`/traders/${ADDRESS}`);
    }
  });

  it.each([
    `https://sigla.pro/traders/0x9893`,
    `https://sigla.pro/traders/${ADDRESS}/extra`,
    `https://evil.example/traders/${ADDRESS}`,
    `http://testnet.sigla.pro/traders/${ADDRESS}`,
    `https://secret@sigla.pro/traders/${ADDRESS}`,
    `https://sigla.pro/traders/${ADDRESS}?x=1`,
  ])("非法交易员链接 %s 进链接错误页", (path) => {
    expect(redirectSystemPath({ path, initial: false })).toBe("/traders/link-error");
  });

  it("既有主页解析、配对与自定义 scheme 不受影响", () => {
    expect(
      redirectSystemPath({ path: "https://testnet.sigla.pro/users/user-a", initial: true }),
    ).toBe("/users/user-a");
    const pairing = "https://testnet.sigla.pro/pair?pairingId=one-time-id";
    expect(redirectSystemPath({ path: pairing, initial: true })).toBe(pairing);
    expect(redirectSystemPath({ path: "sigla://market/BTC", initial: false })).toBe(
      "sigla://market/BTC",
    );
  });

  it.each([
    ["mainnet", "sigla", "sigla-testnet"],
    ["testnet", "sigla-testnet", "sigla"],
  ] as const)(
    "连接授权回跳（%s 包，ADR-0303 §3）：只认本网络 scheme——运行中忽略、冷启动进连接页，别的形状与另一网的回跳不认",
    (network, own, other) => {
      platformRuntime.network.switchNetwork(network);
      expect(mobileConnectReturnUrl()).toBe(`${own}://connections/done`);
      expect(redirectSystemPath({ path: `${own}://connections/done`, initial: false })).toBe("");
      expect(redirectSystemPath({ path: `${own}://connections/done/`, initial: false })).toBe("");
      expect(redirectSystemPath({ path: `${own}://connections/done`, initial: true })).toBe(
        "/bot-connections",
      );
      expect(redirectSystemPath({ path: `${own}://connections/other`, initial: false })).toBe(
        `${own}://connections/other`,
      );
      // 另一网 App 的回跳不是本 App 的连接回跳：不吞、不进连接页。
      expect(redirectSystemPath({ path: `${other}://connections/done`, initial: true })).toBe(
        `${other}://connections/done`,
      );
    },
  );
});

describe("系统深链：bot 线程 universal link（Telegram「Open in Sigla」，SIGLA-2469）", () => {
  const BOT = "6f0c1a2b-0000-4000-8000-000000000001";

  it("/bot/<bot_id>?m=&u= → Bot tab 的深链参数（与推送深链 sigla://bot?u=&bot=&m= 同义）", () => {
    for (const origin of ["https://sigla.pro", "https://testnet.sigla.pro"]) {
      expect(
        redirectSystemPath({ path: `${origin}/bot/${BOT}?m=msg_9&u=owner-1`, initial: true }),
      ).toBe(`/bot?bot=${BOT}&m=msg_9&u=owner-1`);
    }
  });

  it("只带 bot 也能进；多余参数丢掉；别的站点原样放行", () => {
    expect(redirectSystemPath({ path: `https://sigla.pro/bot/${BOT}?x=1`, initial: false })).toBe(
      `/bot?bot=${BOT}`,
    );
    expect(redirectSystemPath({ path: `https://evil.example/bot/${BOT}`, initial: false })).toBe(
      `https://evil.example/bot/${BOT}`,
    );
  });
});
