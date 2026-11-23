import { createRequire } from "node:module";

import { desktopSandboxProfile } from "@sigla/execution-target/server";

import { createBackgroundStore, type BackgroundStore } from "../sandbox/backgroundCommands";
import { runCanary, type CanaryVerdict } from "../sandbox/canary";
import { createCommandRun } from "../sandbox/commandRunner";
import { createSandboxRun, sandboxEnv } from "../sandbox/sandboxLauncher";
import type {
  AddApproverVerdict,
  ConfirmVerdict,
  ExecutorToMain,
  MainToExecutor,
} from "../shared/executorChannel";
import { ExecutorCore } from "./executorCore";
import { NodeConnection } from "./nodeConnection";
import { claimNode, nodePublicKeyFrom, nodeSignerFrom, type NodeKeyStore } from "./nodeIdentity";
import type { CommandsPort, FilesPort, MainPort } from "./ports";
import { RelayServer } from "./relayServer";

/**
 * 执行器进程入口（utilityProcess，ADR-0265 §1，规格 §1）：main 以净化过的 env、不继承 fd 拉起本进程，再经
 * `MessagePort` 送来 `init`。本进程持节点私钥（自己的 Keychain 条目）、出站只连所有者 DO、在本用户专属 socket 上等 relay。
 *
 * 只做装配：协议逻辑在 `ExecutorCore` / `NodeConnection`（接缝 C 测的就是它们）。
 */

type ElectronMessagePort = {
  postMessage(message: unknown): void;
  on(event: "message", listener: (event: { data: unknown }) => void): void;
  start(): void;
};

type ParentPort = {
  once(event: "message", listener: (event: { ports: ElectronMessagePort[] }) => void): void;
};

const parentPort = (process as unknown as { parentPort: ParentPort }).parentPort;

parentPort.once("message", ({ ports }) => {
  const port = ports[0];
  if (port === undefined) process.exit(1);
  const post = (message: ExecutorToMain) => port.postMessage(message);
  let runtime: Runtime | null = null;
  port.on("message", ({ data }) => {
    const message = data as MainToExecutor;
    if (message.type === "init") {
      runtime = new Runtime(message, post);
      void runtime.start();
      return;
    }
    runtime?.handle(message);
  });
  port.start();
});

type NativeKeychain = {
  get(service: string, account: string): string | null;
  set(service: string, account: string, value: string): void;
  delete(service: string, account: string): void;
};

const KEY_ACCOUNT = "node-key";
/** 连 DO 前等金丝雀的上限。 */
const CANARY_WAIT_MS = 5_000;
/** 刚接入时等执行器装配好连接的上限。 */
const PAIRING_CORE_WAIT_MS = 5_000;

class Runtime {
  private readonly keyStore: NodeKeyStore;
  private readonly relay: RelayServer;
  private readonly confirmWaiters = new Map<string, (verdict: ConfirmVerdict) => void>();
  private readonly approverWaiters = new Map<string, (verdict: AddApproverVerdict) => void>();
  private core: ExecutorCore | null = null;
  private connection: NodeConnection | null = null;
  private authorization: Extract<MainToExecutor, { type: "init" }>["authorization"];
  private readonly init: Extract<MainToExecutor, { type: "init" }>;
  private readonly post: (message: ExecutorToMain) => void;
  /** 文件三件的沙箱（没有 = `files` 不可用）与本次启动的金丝雀结论。 */
  private readonly files: FilesPort | null;
  /** 前台命令的沙箱（没有 = `shell` 不可用）。 */
  private readonly commands: CommandsPort | null;
  /** 后台命令（SIGLA-2256）：落盘日志 + 生命周期；启动时先补记上次没收尾的。 */
  private readonly background: BackgroundStore | null;
  private readonly canary: Promise<CanaryVerdict>;

  constructor(
    init: Extract<MainToExecutor, { type: "init" }>,
    post: (message: ExecutorToMain) => void,
  ) {
    this.init = init;
    this.post = post;
    this.authorization = init.authorization;
    const keychain = createRequire(import.meta.url)(init.keychainAddon) as NativeKeychain;
    this.keyStore = {
      get: () => keychain.get(init.keychainService, KEY_ACCOUNT),
      set: (value) => keychain.set(init.keychainService, KEY_ACCOUNT, value),
      delete: () => keychain.delete(init.keychainService, KEY_ACCOUNT),
    };
    this.relay = new RelayServer({
      socketPath: init.relaySocket,
      // 扩展连没连上交给 main（接入第 2 步与渲染层的 Chrome 状态）。
      onConnection: (connected) => post({ type: "extension", connected }),
    });
    const sandbox = init.sandbox;
    if (sandbox === null) {
      this.files = null;
      this.commands = null;
      this.background = null;
      this.canary = Promise.resolve({ state: "unavailable", reason: "launcher_missing" });
    } else {
      const profile = desktopSandboxProfile(sandbox.profile);
      const env = sandboxEnv(process.env);
      const run = createSandboxRun({
        spawnPath: sandbox.spawnPath,
        helperPath: sandbox.helperPath,
        profile,
        env,
      });
      this.files = { run, protectedPaths: sandbox.profile, home: sandbox.home };
      this.commands = {
        run: createCommandRun({
          spawnPath: sandbox.spawnPath,
          profile,
          env,
          procsPath: sandbox.procsPath,
        }),
      };
      this.background = createBackgroundStore({
        dir: sandbox.backgroundDir,
        spawnPath: sandbox.spawnPath,
        profile,
        env,
        procsPath: sandbox.procsPath,
      });
      // 金丝雀（规格 §5.2）：每次启动在同一份 profile 下跑一次；结论交给核心（核心建好前先算好）。
      this.canary = runCanary(run, {
        probePath: sandbox.probePath,
        siglaMain: sandbox.siglaMain,
      }).catch(() => ({ state: "unavailable", reason: "canary_crashed" }) as const);
    }
    // 本机审计（§9）：每次启动的金丝雀结论都留一条（含通过），不依赖连上 DO。
    void this.canary.then((verdict) =>
      post({
        type: "audit",
        record: {
          at: new Date().toISOString(),
          event: "security",
          category: "files",
          outcome:
            verdict.state === "ok"
              ? "canary_passed"
              : verdict.state === "breach"
                ? "canary_breach"
                : "canary_unavailable",
          ...(verdict.state === "ok" ? {} : { target: verdict.reason }),
        },
      }),
    );
  }

  async start(): Promise<void> {
    // relay 起不来（路径过长 / 被占）不挡连 DO：读页回 browser_unavailable。
    await this.relay.listen().catch((error: unknown) => {
      console.error("[executor] relay socket listen failed", error);
    });
    // 上次 Sigla 退出 / 执行器崩溃时还在跑的后台命令：扫标记文件杀残留、补记终态（`app_quit`），连上 DO 后补交（ADR-0277 §4）。
    await this.background?.recover().catch((error: unknown) => {
      console.error("[executor] background recovery failed", error);
    });
    // 先等金丝雀（通常 ~0.3 s，最多 5 s）：结论与本机审计先落定，再连 DO。
    await Promise.race([
      this.canary,
      new Promise((resolve) => setTimeout(resolve, CANARY_WAIT_MS)),
    ]);
    if (this.init.credentials !== null) await this.connect(this.init.credentials);
  }

  handle(message: Exclude<MainToExecutor, { type: "init" }>): void {
    switch (message.type) {
      case "claim":
        void this.claim(message);
        return;
      case "authorization":
        this.authorization = message.authorization;
        this.core?.setAuthorization(message.authorization);
        return;
      case "confirm_result":
        this.confirmWaiters.get(message.requestId)?.(message.verdict);
        this.confirmWaiters.delete(message.requestId);
        return;
      case "approver_pairing_start":
        void this.startApproverPairing(message.requestId);
        return;
      case "approver_confirm_result":
        this.approverWaiters.get(message.requestId)?.(message.verdict);
        this.approverWaiters.delete(message.requestId);
        return;
      case "stop":
        this.core?.stop();
        return;
      case "background_stop":
        this.core?.stopBackground(message.commandId);
        return;
      case "signal":
        this.core?.reportSignal(message.signal);
        return;
      case "suspend":
        this.connection?.suspend();
        return;
      case "resume":
        this.connection?.resume();
        return;
      case "forget":
        // 移除 / 父会话结束：后台命令全部回收（`removed`）；main 关执行器前来不及收尾的由它按 pgid 兜底。
        void this.core?.shutdownBackground("removed");
        this.connection?.stop();
        // 在等 main 结论的确认一并收紧，不留挂着的 Promise。
        for (const [requestId, resolve] of this.confirmWaiters) {
          resolve("stopped");
          this.confirmWaiters.delete(requestId);
        }
        for (const [requestId, resolve] of this.approverWaiters) {
          resolve("stopped");
          this.approverWaiters.delete(requestId);
        }
        this.keyStore.delete();
        this.post({ type: "forgotten" });
        return;
    }
  }

  /**
   * 二维码：要有身份（节点公钥）。刚接入时执行器还在装配连接，最多等几秒；没连上 DO 也照样出码——
   * 手机那头的回传会被 DO 以「电脑离线」挡下，结果页照实说。
   */
  private async startApproverPairing(requestId: string): Promise<void> {
    for (let waited = 0; this.core === null && waited < PAIRING_CORE_WAIT_MS; waited += 100)
      await new Promise((resolve) => setTimeout(resolve, 100));
    const nodePubKey = await nodePublicKeyFrom(this.keyStore).catch(() => null);
    const pairing =
      this.core !== null && nodePubKey !== null ? this.core.startApproverPairing(nodePubKey) : null;
    this.post({ type: "approver_pairing", requestId, pairing });
  }

  private async claim(message: Extract<MainToExecutor, { type: "claim" }>): Promise<void> {
    const result = await claimNode({
      code: message.code,
      botOrigin: message.botOrigin,
      appVersion: this.init.appVersion,
      store: this.keyStore,
    }).catch(() => ({ ok: false as const, status: 0 }));
    if (!result.ok) {
      this.post({ type: "claim_failed", requestId: message.requestId, status: result.status });
      return;
    }
    this.post({ type: "claimed", requestId: message.requestId, credentials: result.credentials });
    this.connection?.stop();
    await this.connect(result.credentials);
  }

  private async connect(
    credentials: NonNullable<Extract<MainToExecutor, { type: "init" }>["credentials"]>,
  ): Promise<void> {
    const signer = await nodeSignerFrom(this.keyStore).catch(() => null);
    if (signer === null) {
      // 私钥没了（Keychain 被清 / 换了机器）：这台电脑要重新接入。
      this.post({ type: "connection", status: "removed" });
      return;
    }
    const main: MainPort = {
      confirm: (requestId, content, expiresAt) =>
        new Promise((resolve) => {
          this.confirmWaiters.set(requestId, resolve);
          this.post({ type: "confirm", requestId, content, expiresAt });
        }),
      cancelConfirm: (requestId) => this.post({ type: "confirm_cancel", requestId }),
      confirmAddApprover: (requestId, approver, expiresAt) =>
        new Promise((resolve) => {
          this.approverWaiters.set(requestId, resolve);
          this.post({ type: "approver_confirm", requestId, approver, expiresAt });
        }),
      trustOff: () => this.post({ type: "trust_off" }),
      approverRemove: (approverId) => this.post({ type: "approver_remove", approverId }),
      activity: (actionId, source, active) =>
        this.post({ type: "activity", actionId, source, active }),
      audit: (record) => this.post({ type: "audit", record }),
      incidentsReported: (ats) => this.post({ type: "incidents_reported", ats }),
      background: (running) => this.post({ type: "background", commands: running }),
    };
    let connection: NodeConnection | null = null;
    const core = new ExecutorCore({
      nodeId: credentials.nodeId,
      appVersion: this.init.appVersion,
      authorization: this.authorization,
      pendingIncidents: this.init.pendingIncidents,
      main,
      relay: this.relay,
      files: this.files,
      commands: this.commands,
      background: this.background,
      link: { send: (frame) => connection?.send(frame) ?? false },
      osVersion: process.getSystemVersion(),
    });
    connection = new NodeConnection({
      credentials,
      appVersion: this.init.appVersion,
      signer,
      onOpen: () => core.onOpen(),
      onFrame: (frame) => core.handle(frame),
      onStatus: (status) => {
        // 远程关开关（4006）：后台命令全部回收（`disabled`）；移除走 `forget`。
        if (status === "disabled_remotely") void core.shutdownBackground("disabled");
        this.post({ type: "connection", status });
      },
    });
    this.core = core;
    this.connection = connection;
    void this.canary.then((verdict) => core.setCanary(verdict));
    connection.start();
  }
}
