import { describe, expect, it } from "vitest";

import {
  appBundleOf,
  executorEnv,
  nativeHostManifest,
  relayHostName,
  relayPaths,
  sandboxProfileInput,
} from "./executorLaunch";

describe("执行器启动（SIGLA-2248，ADR-0265 §1）", () => {
  it("净化 env：不带 ELECTRON_* / NODE_OPTIONS / Sigla 自己的变量", () => {
    expect(
      executorEnv({
        HOME: "/Users/a",
        PATH: "/usr/bin",
        NODE_OPTIONS: "--inspect",
        ELECTRON_RUN_AS_NODE: "1",
        ELECTRON_ENABLE_LOGGING: "1",
        SIGLA_DESKTOP_RENDERER_URL: "http://evil",
        AWS_SECRET_ACCESS_KEY: "x",
      }),
    ).toEqual({ HOME: "/Users/a", PATH: "/usr/bin" });
  });

  it("relay：每个网络一个宿主名；socket 与启动链接在 userData/relay 下", () => {
    expect(relayHostName("pro.sigla.desktop.testnet")).toBe("pro.sigla.desktop.testnet.relay");
    expect(relayPaths("/U/Sigla Testnet")).toEqual({
      dir: "/U/Sigla Testnet/relay",
      socket: "/U/Sigla Testnet/relay/relay.sock",
      launcher: "/U/Sigla Testnet/relay/sigla-relay",
    });
  });

  it("Native Messaging 清单：指向启动链接、只放行 Sigla 扩展", () => {
    const manifest = nativeHostManifest({
      appId: "pro.sigla.desktop.testnet",
      launcher: "/U/relay/sigla-relay",
      extensionIds: ["abc"],
    });
    expect(manifest.path).toBe(
      "Library/Application Support/Google/Chrome/NativeMessagingHosts/pro.sigla.desktop.testnet.relay.json",
    );
    expect(JSON.parse(manifest.contents)).toEqual({
      name: "pro.sigla.desktop.testnet.relay",
      description: "Sigla relay",
      path: "/U/relay/sigla-relay",
      type: "stdio",
      allowed_origins: ["chrome-extension://abc/"],
    });
  });
});

describe("H2 黑名单的输入（SIGLA-2254，规格 §5.2）", () => {
  const AS = "/Users/a/Library/Application Support";
  const input = sandboxProfileInput({
    home: "/Users/a",
    appData: AS,
    userData: `${AS}/Sigla Testnet`,
    execPath: "/Applications/Sigla Testnet.app/Contents/MacOS/Sigla Testnet",
    helperPath:
      "/Applications/Sigla Testnet.app/Contents/Resources/app.asar.unpacked/native/sigla-files",
  });

  it("两个网络的 App 与 userData 都在（testnet 包也碰不到 mainnet 的数据）", () => {
    expect(input.appBundles).toEqual(
      expect.arrayContaining([
        "/Applications/Sigla Testnet.app",
        "/Applications/Sigla.app",
        "/Users/a/Applications/Sigla.app",
      ]),
    );
    expect(input.userDataDirs).toEqual(
      expect.arrayContaining([`${AS}/Sigla`, `${AS}/Sigla Testnet`]),
    );
    expect(input.appleEventTargets).toEqual(["pro.sigla.desktop", "pro.sigla.desktop.testnet"]);
  });

  it("relay socket 目录、两份 Native Messaging 清单、扩展 id；唯一放行 exec 的是文件 helper", () => {
    expect(input.socketDirs).toEqual([`${AS}/Sigla Testnet/relay`]);
    expect(input.nativeMessagingManifests).toEqual([
      `${AS}/Google/Chrome/NativeMessagingHosts/pro.sigla.desktop.relay.json`,
      `${AS}/Google/Chrome/NativeMessagingHosts/pro.sigla.desktop.testnet.relay.json`,
    ]);
    expect(input.extensionIds).toEqual(["pcflfndmpelhmmoddkcdideaikohebgb"]);
    expect(input.allowedExecutables).toHaveLength(1);
  });

  it("从可执行文件找正在跑的 .app；不在 .app 里 → null", () => {
    expect(appBundleOf("/x/Electron.app/Contents/MacOS/Electron")).toBe("/x/Electron.app");
    expect(appBundleOf("/usr/bin/node")).toBeNull();
  });
});
