// 桌面 main 进程 × 真 `@sentry/electron/main` 接线（ADR-0317 §3 机检第二层，SIG-58）：假 transport 初始化真 SDK，
// 上报带金丝雀的错误（含 agentKeyVault / preload IPC 路径上的私钥金丝雀），断言出境 envelope 不含金丝雀。
// vitest 跑在 node：`electron` 模块换成最小替身（SDK 只在集成 setup 时挂生命周期事件 / 读 App 元数据），
// `app.whenReady()` 永不 resolve——ready 之后才跑的上下文采集（GPU / 屏幕）不在本测范围。
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { flushElectronMainSentry, reportMainError } from "@sigla/observability/electron";
import {
  CANARIES,
  createRecordingTransport,
  findErrorEvent,
  leakedCanaries,
} from "@sigla/observability/testing";

import { createAgentKeyVault } from "./agentKeyVault";
import { initDesktopMainSentry } from "./sentry";

vi.mock("electron", () => {
  const noop = () => undefined;
  const emitter = { on: noop, once: noop, off: noop, removeListener: noop, emit: () => false };
  return {
    app: {
      ...emitter,
      isPackaged: true,
      name: "Sigla Testnet",
      getName: () => "Sigla Testnet",
      getVersion: () => "1.0.0",
      getLocale: () => "en-US",
      getPath: () => "/tmp/sigla-sentry-test",
      getAppPath: () => "/tmp/sigla-sentry-test/app",
      isReady: () => false,
      whenReady: () => new Promise(() => undefined),
      getGPUInfo: () => Promise.resolve({ gpuDevice: [] }),
      getAppMetrics: () => [],
    },
    session: { defaultSession: { ...emitter } },
    ipcMain: { ...emitter, handle: noop },
    protocol: { registerSchemesAsPrivileged: noop, handle: noop },
    screen: emitter,
    powerMonitor: emitter,
    autoUpdater: emitter,
    dialog: { showErrorBox: noop },
    net: { request: noop },
    webContents: { getAllWebContents: () => [] },
    crashReporter: { start: noop, getLastCrashReport: () => null },
    utilityProcess: { fork: noop },
    BrowserWindow: { getAllWindows: () => [] },
  };
});

const DSN = "https://publickey@o0.ingest.us.sentry.io/1";
const recording = createRecordingTransport();
const hadElectronVersion = "electron" in process.versions;

beforeAll(() => {
  // SDK 启动时按 `process.versions.electron` 判 Electron ≥ 35。
  if (!hadElectronVersion)
    Object.defineProperty(process.versions, "electron", { value: "44.7.2", configurable: true });
});

afterAll(() => {
  if (!hadElectronVersion) Reflect.deleteProperty(process.versions, "electron");
  vi.restoreAllMocks();
});

describe("initDesktopMainSentry", () => {
  it("DSN 为空串（打包期没给）：不初始化，打一条 telemetry_disabled", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    expect(
      initDesktopMainSentry({
        dsn: "",
        network: "testnet",
        isPackaged: true,
        release: "sigla-desktop@1.0.0+local",
        transport: recording.transport,
      }),
    ).toBe(false);
    expect(info).toHaveBeenCalledWith(
      JSON.stringify({ event: "telemetry_disabled", runtime: "desktop" }),
    );
    expect(recording.envelopes).toEqual([]);
  });

  it("真 SDK + 假 transport：main 进程错误与 agentKeyVault 私钥错误出境都不含金丝雀", async () => {
    expect(
      initDesktopMainSentry({
        dsn: DSN,
        network: "testnet",
        isPackaged: true,
        release: "sigla-desktop@1.0.0+local",
        transport: recording.transport,
      }),
    ).toBe(true);

    // 1) main 装配期 / IPC handler 里接住的错误：消息里混自由文本遮蔽负责的那几类金丝雀（与 web 接线测试同一组；
    //    订单载荷 / 聊天正文靠白名单丢整块字段，不靠消息正则，见 packages/observability scrub.test.ts）。
    reportMainError(
      new Error(
        `main failed ${CANARIES.masterAddress} ${CANARIES.signature} ${CANARIES.email} ` +
          `${CANARIES.bearer} ${CANARIES.queryUrl}`,
      ),
    );

    // 2) agentKeyVault（preload `agentKeyVault.set` → IPC → main）：加密层抛出的错误带上了明文私钥。
    const vault = createAgentKeyVault({
      cipher: {
        isAvailable: () => true,
        encrypt: (plaintext: string) => {
          throw new Error(`vault encrypt failed for ${plaintext}`);
        },
        decrypt: () => "",
      },
      file: { read: () => null, write: () => undefined },
      guard: {
        locked: () => false,
        reportCipherFailure: () => undefined,
        keyStored: () => undefined,
      },
    });
    const vaultError = await vault
      .set(
        "sigla.deviceAgent.testnet.3b58a1d9-0000-4000-8000-000000000000",
        CANARIES.agentPrivateKey,
      )
      .then(
        () => null,
        (error: unknown) => error,
      );
    expect(String(vaultError)).toContain(CANARIES.agentPrivateKey);
    reportMainError(vaultError);

    await flushElectronMainSentry(2000);

    const mainEvent = findErrorEvent(recording.envelopes, "main failed") as
      { environment?: string; release?: string; tags?: Record<string, string> } | undefined;
    expect(mainEvent).toBeDefined();
    expect(mainEvent?.environment).toBe("testnet");
    expect(mainEvent?.release).toBe("sigla-desktop@1.0.0+local");
    expect(mainEvent?.tags).toEqual({ runtime: "desktop" });
    expect(findErrorEvent(recording.envelopes, "vault encrypt failed")).toBeDefined();
    expect(leakedCanaries(recording.envelopes.join("\n"))).toEqual([]);
  });
});
