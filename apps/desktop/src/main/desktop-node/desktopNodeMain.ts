import { execFile, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, hostname } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  app,
  ipcMain,
  MessageChannelMain,
  powerMonitor,
  powerSaveBlocker,
  utilityProcess,
  type BrowserWindow,
  type UtilityProcess,
} from "electron";

import {
  DESKTOP_NODE_CHANNELS,
  type DesktopApproverPairingResult,
  type DesktopNodeClaimResult,
  type DesktopNodeConnection,
  type DesktopNodeStatus,
} from "@sigla/desktop-bridge";

import type {
  ActivitySource,
  AuditRecord,
  BackgroundCommandEntry,
  ConfirmVerdict,
  ExecutorSandboxConfig,
  ExecutorToMain,
  MainToExecutor,
  NodeCredentials,
} from "../../shared/executorChannel";
import type { HardenedConfirm } from "../hardened-confirm/hardenedConfirm";
import { isAppUrl } from "../navigation";
import type { SecurityIncidentLog } from "../securityIncidents";
import { userDataFile, userDataPath } from "../userDataFiles";
import { confirmAndAddApprover } from "./approverConfirm";
import { createDesktopAuditLog, type DesktopAuditLog } from "./auditLog";
import {
  executorEnv,
  nativeHostManifest,
  relayPaths,
  sandboxProfileInput,
  SIGLA_EXTENSION_IDS,
} from "./executorLaunch";
import { createNodeStore, type DesktopNodeState } from "./nodeStore";

/**
 * 桌面节点的 main 侧装配（规格 `docs/bot/desktop-node.md` §1 / §2 / §4，ADR-0262 / 0265 / 0275）：
 *
 * - 本机权威（`nodeStore`）只有这里写；执行器（utilityProcess）只经 MessagePort 请求；
 * - 执行器只在「已接入且开关打开」或「正在接入」时运行：关开关 = 结束执行器（§2「本机关开关」）；
 * - 动作确认：先判锁屏（锁着 → `locked`，执行器按路由推手机或回 `user_away`），再交加固确认窗；电脑上的放宽结论只认它；
 * - 待上报事故交给执行器补报，回执后清掉；本机审计日志 main 独占写（JSON Lines，不含输出）。
 */

export interface DesktopNodeMain {
  status(): DesktopNodeStatus;
  /** 托盘：有没有动作在用这台电脑、来源（bot 名）。 */
  activity(): DesktopNodeActivity;
  /** 加固确认窗里「信任这台电脑」放行后的落地（只由 hardenedConfirm 调）。 */
  trustGranted(origin: "renderer" | "tray" | "action"): void;
  /** 渲染层 / 托盘请求打开信任：只弹加固确认窗，自己不写（ADR-0275 §5）。 */
  requestTrust(origin: "renderer" | "tray"): void;
  /** 关信任（收紧方向，任何来源）：立即生效，之后的下一条动作回到确认。 */
  closeTrust(origin: "renderer" | "tray" | "remote"): void;
  /** 删一部审批手机（收紧方向，任何来源）：立即生效并上报镜像。 */
  removeApprover(approverId: string, origin: "renderer" | "remote"): void;
  /** 托盘停止：停当前调用与排队中的确认（开关不变、不碰后台命令）。 */
  stop(): void;
  /** 在跑的后台命令（托盘列表，SIGLA-2256）。 */
  background(): readonly BackgroundCommandEntry[];
  /** 托盘停一条后台命令（`commandId`）或全部（null）：收紧，不确认。 */
  stopBackground(commandId: string | null): void;
  setEnabled(enabled: boolean): void;
  /** 本机审计日志最近的行（新的在前，最多 500 条）；只有这台电脑上的用户能看。 */
  auditLog(): readonly AuditRecord[];
  /** 导出 JSON Lines（全量保留期内的行）。 */
  exportAuditLog(): string;
  /** 清空本机审计日志（移除 / 登出时都保留，只有用户主动清才清）。 */
  clearAuditLog(): void;
  /** main 侧的安全信号（如 `confirm_input_rejected`）：交给执行器按零内容遥测上报。 */
  signal(signal: {
    readonly category: "incident" | "block" | "health";
    readonly code: string;
    readonly reason?: string;
  }): void;
  onStatus(listener: (status: DesktopNodeStatus) => void): void;
  attachWindow(window: BrowserWindow): void;
}

/** 托盘要的「正在用这台电脑的来源」（bot 名，Routine 来源另带 Routine 名）；没有在跑的动作 = 不活跃。 */
export type DesktopNodeActivity = {
  readonly active: boolean;
  readonly source: ActivitySource | null;
};

/**
 * Sigla 扩展的商店页（接入第 2 步「Get the extension」）。
 * TODO(SIGLA-2249)：上架后换成商店分配的正式 ID；现在是 unpacked 开发版 ID（manifest `key` 钉住），商店页尚不存在。
 */
const EXTENSION_STORE_URL = `https://chromewebstore.google.com/detail/${SIGLA_EXTENSION_IDS[0]}`;
const CHROME_BUNDLE_ID = "com.google.Chrome";

/** 本机有没有 Google Chrome（系统级或用户级「应用程序」）。 */
function chromeInstalled(): boolean {
  return [
    "/Applications/Google Chrome.app",
    join(homedir(), "Applications", "Google Chrome.app"),
  ].some((path) => existsSync(path));
}

/** 开发期允许连本机 bot（`wrangler dev`）；打包版只认 https。 */
function botOriginAllowed(origin: string): boolean {
  try {
    const url = new URL(origin);
    if (url.origin !== origin) return false;
    if (url.protocol === "https:") return true;
    return (
      !app.isPackaged &&
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1"].includes(url.hostname)
    );
  } catch {
    return false;
  }
}

function executorEntry(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "executor.js");
}

function nativeFile(name: string): string {
  return app.isPackaged
    ? join(process.resourcesPath, "app.asar.unpacked", "native", name)
    : join(app.getAppPath(), "native", "build", name);
}

/** relay 目录（0700）、清残留 socket、启动链接、Chrome 的 Native Messaging 清单。 */
function installRelay(): string {
  const paths = relayPaths(app.getPath("userData"));
  mkdirSync(paths.dir, { recursive: true, mode: 0o700 });
  chmodSync(paths.dir, 0o700);
  rmSync(paths.socket, { force: true });
  rmSync(paths.launcher, { force: true });
  symlinkSync(nativeFile("sigla-relay"), paths.launcher);
  const manifest = nativeHostManifest({
    appId: __SIGLA_APP_ID__,
    launcher: paths.launcher,
    extensionIds: SIGLA_EXTENSION_IDS,
  });
  const target = join(homedir(), manifest.path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, manifest.contents, { mode: 0o644 });
  return paths.socket;
}

/**
 * 文件三件的沙箱装配（规格 §5.2，SIGLA-2254）：原生件齐了才给；每次启动重写金丝雀探针（随机内容，0600）。
 * 路径一律 realpath（Seatbelt 按真实路径判，`/tmp` 之类的软链写进 profile 会失配）。
 */
function sandboxConfig(): ExecutorSandboxConfig | null {
  const spawnPath = nativeFile("sigla-sandbox-spawn");
  const helperPath = nativeFile("sigla-files");
  const procsPath = nativeFile("sigla-procs");
  if (!existsSync(spawnPath) || !existsSync(helperPath) || !existsSync(procsPath)) return null;
  try {
    const userData = realpathSync(app.getPath("userData"));
    const probePath = join(userData, "canary-probe");
    writeFileSync(probePath, randomBytes(16).toString("hex"), { mode: 0o600 });
    const home = realpathSync(homedir());
    const helper = realpathSync(helperPath);
    // 后台命令的日志与 meta（SIGLA-2256）：userData 内（H2 保护，沙箱里的命令读不到），0700。
    const backgroundDir = join(userData, "executor", "background");
    mkdirSync(backgroundDir, { recursive: true, mode: 0o700 });
    chmodSync(backgroundDir, 0o700);
    return {
      spawnPath,
      helperPath: helper,
      procsPath,
      probePath,
      backgroundDir,
      siglaMain: realpathSync(process.execPath),
      home,
      profile: sandboxProfileInput({
        home,
        appData: realpathSync(app.getPath("appData")),
        userData,
        execPath: realpathSync(process.execPath),
        helperPath: helper,
      }),
    };
  } catch (error) {
    console.error("[desktop-node] sandbox config failed", error);
    return null;
  }
}

/** macOS 的「电脑名称」（系统设置 › 共享）；取不到用主机名。 */
function computerName(): string {
  const result = spawnSync("/usr/sbin/scutil", ["--get", "ComputerName"], { encoding: "utf8" });
  const name = result.status === 0 ? result.stdout.trim() : "";
  return name === "" ? hostname().replace(/\.local$/, "") : name;
}

function screenLocked(): boolean {
  return powerMonitor.getSystemIdleState(1) === "locked";
}

/** 关开关时给执行器发完收紧帧的时间。 */
const STOP_GRACE_MS = 1_000;
/** 有后台命令在跑时再多等多久（SIGTERM → 5 s → SIGKILL + 残留扫描），让执行器自己收尾并把终态交给 DO。 */
const BACKGROUND_STOP_GRACE_MS = 8_000;

/**
 * 执行器没来得及收尾的后台命令（崩溃 / 退出 / 关开关超时，ADR-0277 §4）：main 兜底整组 SIGKILL，再按标记文件扫逃逸进程。
 * 终态由执行器下次启动时补记（`app_quit` 或已请求的回收原因）。
 */
function reapBackground(commands: readonly BackgroundCommandEntry[], procsPath: string): void {
  for (const command of commands) {
    try {
      process.kill(-command.pgid, "SIGKILL");
    } catch {
      // 组已经空了。
    }
    try {
      const stat = statSync(command.marker);
      execFile(
        procsPath,
        ["kill", `${String(stat.dev)}:${String(stat.ino)}`],
        { timeout: 5_000 },
        () => undefined,
      );
    } catch {
      // 标记文件没了：没有可扫的。
    }
  }
}

export function installDesktopNode({
  appOrigin,
  hardenedConfirm,
  incidents,
}: {
  appOrigin: string;
  hardenedConfirm: () => HardenedConfirm;
  incidents: SecurityIncidentLog;
}): DesktopNodeMain {
  const store = createNodeStore(userDataFile("desktop-node.json"));
  const log: DesktopAuditLog = createDesktopAuditLog({
    file: userDataPath("desktop-audit.log"),
  });
  const listeners: ((status: DesktopNodeStatus) => void)[] = [];
  const activities = new Map<string, { readonly source: ActivitySource | null }>();
  /** Sigla 扩展此刻连没连上执行器（执行器报来的；执行器不在 = 没连）。 */
  let extensionConnected = false;
  /** 「添加审批手机」：手机已扫码、加固确认窗正等你点 Add 的请求（requestId → 手机名；二维码弹窗的「已扫码」态取最新一条）。 */
  const approverConfirming = new Map<string, string>();
  /** 本机有没有 Chrome：同步查盘，只在启动与窗口回到前台时刷新（不随每次状态推送查）。 */
  let chromePresent = chromeInstalled();
  const claims = new Map<string, (result: DesktopNodeClaimResult) => void>();
  const pairings = new Map<string, (result: DesktopApproverPairingResult) => void>();
  let pairingSequence = 0;
  let executor: {
    process: UtilityProcess;
    post: (message: MainToExecutor) => void;
    close: () => void;
  } | null = null;
  let connection: DesktopNodeConnection = "idle";
  let window: BrowserWindow | null = null;
  let claimSequence = 0;
  /** 在跑的后台命令（执行器报来的；托盘、阻止睡眠、兜底回收都按它）。 */
  let backgroundCommands: readonly BackgroundCommandEntry[] = [];
  /** 有后台命令在跑时持有的 `powerSaveBlocker`（阻止空闲睡眠，合盖照常睡，ADR-0277 §4）。 */
  let sleepBlocker: number | null = null;

  const setBackground = (commands: readonly BackgroundCommandEntry[]) => {
    backgroundCommands = commands;
    if (commands.length > 0 && sleepBlocker === null)
      sleepBlocker = powerSaveBlocker.start("prevent-app-suspension");
    if (commands.length === 0 && sleepBlocker !== null) {
      powerSaveBlocker.stop(sleepBlocker);
      sleepBlocker = null;
    }
  };
  const thisComputer = computerName();

  const status = (): DesktopNodeStatus => {
    const state = store.get();
    return {
      name: state.credentials?.name ?? null,
      computerName: thisComputer,
      enabled: state.authorization.enabled,
      trusted: state.authorization.trusted,
      connection: executor === null ? "idle" : connection,
      approvers: state.authorization.approvers.map(({ approverId, deviceName }) => ({
        approverId,
        deviceName,
      })),
      // 扩展连着就一定有 Chrome（装在别处的也算）；没连上才看本机有没有装。
      chrome: extensionConnected
        ? "extension_connected"
        : chromePresent
          ? "extension_missing"
          : "unavailable",
      approverConfirming: [...approverConfirming.values()].at(-1) ?? null,
    };
  };

  const changed = () => {
    const current = status();
    for (const listener of listeners) listener(current);
    if (window !== null && !window.isDestroyed())
      window.webContents.send(DESKTOP_NODE_CHANNELS.changed, current);
  };

  const pushAuthorization = (state: DesktopNodeState) => {
    executor?.post({ type: "authorization", authorization: state.authorization });
    changed();
  };

  const audit = (record: AuditRecord) => {
    log.append(record);
  };

  const confirm = async (
    message: Extract<ExecutorToMain, { type: "confirm" }>,
  ): Promise<ConfirmVerdict> => {
    // 锁屏不弹窗：执行器据此直接推审批手机（没有审批手机回 `user_away`，规格 §4.2）。
    if (screenLocked()) return "locked";
    return hardenedConfirm().confirmAction({
      requestId: message.requestId,
      action: message.content,
      expiresAt: message.expiresAt,
    });
  };

  const handle = (message: ExecutorToMain) => {
    switch (message.type) {
      case "claimed":
        // 执行器是在接入前（开关还关着）起的：接入后立刻把「已打开」推给它，否则镜像一直报关、DO 不把它当候选。
        pushAuthorization(store.enrolled(message.credentials));
        claims.get(message.requestId)?.({ ok: true });
        claims.delete(message.requestId);
        audit({
          at: new Date().toISOString(),
          event: "enrolled",
          outcome: "enrolled",
          name: message.credentials.name,
        });
        changed();
        return;
      case "claim_failed":
        claims.get(message.requestId)?.({ ok: false, status: message.status });
        claims.delete(message.requestId);
        // 认领失败：这个执行器是为认领新起的（不带身份）。收掉它；原来已接入的话用旧身份重新连上。
        stopExecutor();
        ensureRunning();
        return;
      case "confirm":
        void confirm(message).then((verdict) =>
          executor?.post({ type: "confirm_result", requestId: message.requestId, verdict }),
        );
        return;
      case "confirm_cancel":
        hardenedConfirm().cancel(message.requestId);
        return;
      case "approver_pairing":
        pairings.get(message.requestId)?.(
          message.pairing === null ? { ok: false } : { ok: true, ...message.pairing },
        );
        pairings.delete(message.requestId);
        return;
      case "approver_confirm":
        // 🔒 只有加固确认窗的硬件点击能写入审批公钥（ADR-0275 §5）。渲染层只拿到「已扫码」的展示态。
        approverConfirming.set(message.requestId, message.approver.deviceName);
        changed();
        void confirmAndAddApprover({
          requestId: message.requestId,
          approver: message.approver,
          expiresAt: message.expiresAt,
          store,
          hardenedConfirm: hardenedConfirm(),
          onAdded: (state) => {
            audit({
              at: new Date().toISOString(),
              event: "approver",
              outcome: "added",
              target: message.approver.deviceName,
            });
            pushAuthorization(state);
          },
        })
          .then((verdict) =>
            executor?.post({
              type: "approver_confirm_result",
              requestId: message.requestId,
              verdict,
            }),
          )
          .catch((error: unknown) => console.error("[desktop-node] add approver failed", error))
          .finally(() => {
            approverConfirming.delete(message.requestId);
            changed();
          });
        return;
      case "trust_off":
        api.closeTrust("remote");
        return;
      case "approver_remove":
        api.removeApprover(message.approverId, "remote");
        return;
      case "connection":
        connection = message.status;
        audit({ at: new Date().toISOString(), event: "connection", outcome: message.status });
        if (message.status === "removed") {
          // 移除 / 父会话结束：删节点密钥、本机授权全清（审计日志保留）。
          executor?.post({ type: "forget" });
          store.forget();
        } else if (message.status === "disabled_remotely") {
          store.setEnabled(false);
          stopExecutor();
        }
        changed();
        return;
      case "activity":
        if (message.active) activities.set(message.actionId, { source: message.source });
        else activities.delete(message.actionId);
        changed();
        return;
      case "extension":
        extensionConnected = message.connected;
        changed();
        return;
      case "audit":
        audit(message.record);
        return;
      case "background":
        setBackground(message.commands);
        changed();
        return;
      case "incidents_reported":
        incidents.clearReported(message.ats);
        return;
      case "forgotten":
        stopExecutor();
        changed();
        return;
    }
  };

  function startExecutor(credentials: NodeCredentials | null): void {
    if (executor !== null || process.platform !== "darwin") return;
    let relaySocket: string;
    try {
      relaySocket = installRelay();
    } catch (error) {
      console.error("[desktop-node] relay install failed", error);
      relaySocket = relayPaths(app.getPath("userData")).socket;
    }
    const child = utilityProcess.fork(executorEntry(), [], {
      serviceName: "Sigla Executor",
      env: executorEnv(process.env),
      // 不继承 main 的 fd（ADR-0265 §1）：打包版丢弃输出；开发期新开管道转到 main 的控制台方便排查。
      stdio: app.isPackaged ? "ignore" : "pipe",
    });
    child.stdout?.on("data", (chunk: Buffer) =>
      process.stdout.write(`[executor] ${chunk.toString()}`),
    );
    child.stderr?.on("data", (chunk: Buffer) =>
      process.stderr.write(`[executor] ${chunk.toString()}`),
    );
    const { port1, port2 } = new MessageChannelMain();
    port1.on("message", ({ data }) => handle(data as ExecutorToMain));
    port1.start();
    child.postMessage(null, [port2]);
    const post = (message: MainToExecutor) => port1.postMessage(message);
    executor = { process: child, post, close: () => port1.close() };
    connection = "connecting";
    const state = store.get();
    post({
      type: "init",
      appVersion: app.getVersion(),
      keychainAddon: nativeFile("keychain.node"),
      keychainService: `${app.getName()} Node Key`,
      relaySocket,
      credentials,
      authorization: state.authorization,
      pendingIncidents: incidents.pending(),
      sandbox: sandboxConfig(),
    });
    child.on("exit", () => {
      if (executor?.process === child) stopExecutor();
    });
    changed();
  }

  /** 结束执行器（主动关 / 自己退出同一条路）：挂着的确认一律收紧，在等的接入回失败。 */
  function stopExecutor(): void {
    const current = executor;
    if (current === null) return;
    executor = null;
    current.close();
    current.process.kill();
    hardenedConfirm().stopAll();
    activities.clear();
    extensionConnected = false;
    // 执行器已经没了：它没收尾的后台命令由 main 兜底回收，不留没人管的孤儿。
    reapBackground(backgroundCommands, nativeFile("sigla-procs"));
    setBackground([]);
    for (const [id, resolve] of claims) {
      resolve({ ok: false, status: 0 });
      claims.delete(id);
    }
    for (const [id, resolve] of pairings) {
      resolve({ ok: false });
      pairings.delete(id);
    }
    changed();
  }

  const ensureRunning = () => {
    const state = store.get();
    if (state.credentials !== null && state.authorization.enabled) startExecutor(state.credentials);
  };

  const fromMainFrame = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => {
    const frame = event.senderFrame;
    if (window === null || event.sender !== window.webContents) return false;
    return !!frame && frame.parent === null && isAppUrl(frame.url, appOrigin);
  };

  ipcMain.handle(DESKTOP_NODE_CHANNELS.status, (event) => {
    if (!fromMainFrame(event)) throw new Error("desktop node status: sender not allowed");
    return status();
  });
  ipcMain.handle(
    DESKTOP_NODE_CHANNELS.claim,
    (event, input: { code?: unknown; botOrigin?: unknown }): Promise<DesktopNodeClaimResult> => {
      if (!fromMainFrame(event)) return Promise.resolve({ ok: false, status: 403 });
      const code = typeof input?.code === "string" ? input.code : "";
      const botOrigin = typeof input?.botOrigin === "string" ? input.botOrigin : "";
      if (code === "" || code.length > 256 || !botOriginAllowed(botOrigin))
        return Promise.resolve({ ok: false, status: 400 });
      if (process.platform !== "darwin") return Promise.resolve({ ok: false, status: 501 });
      // 重新接入：换掉旧执行器（新的认领成功后旧节点的私钥被覆盖）。
      stopExecutor();
      startExecutor(null);
      const requestId = `claim-${String(++claimSequence)}`;
      return new Promise((resolve) => {
        claims.set(requestId, resolve);
        executor?.post({ type: "claim", requestId, code, botOrigin });
      });
    },
  );
  ipcMain.on(DESKTOP_NODE_CHANNELS.setEnabled, (event, enabled: unknown) => {
    if (fromMainFrame(event) && typeof enabled === "boolean") api.setEnabled(enabled);
  });
  // 打开信任只请求弹窗（ADR-0275 §5）：渲染层没有直接写信任的通道。
  ipcMain.on(DESKTOP_NODE_CHANNELS.requestTrust, (event) => {
    if (fromMainFrame(event)) api.requestTrust("renderer");
  });
  ipcMain.on(DESKTOP_NODE_CHANNELS.closeTrust, (event) => {
    if (fromMainFrame(event)) api.closeTrust("renderer");
  });
  // 添加审批手机第 1 步：只回二维码；写入只在扫码回传 + 加固确认窗硬件点击之后（ADR-0275 §5）。
  ipcMain.handle(
    DESKTOP_NODE_CHANNELS.startApproverPairing,
    (event): Promise<DesktopApproverPairingResult> => {
      if (!fromMainFrame(event) || executor === null || !store.get().authorization.enabled)
        return Promise.resolve({ ok: false });
      const requestId = `pairing-${String(++pairingSequence)}`;
      return new Promise((resolve) => {
        pairings.set(requestId, resolve);
        executor?.post({ type: "approver_pairing_start", requestId });
      });
    },
  );
  ipcMain.on(DESKTOP_NODE_CHANNELS.removeApprover, (event, approverId: unknown) => {
    if (fromMainFrame(event) && typeof approverId === "string" && approverId.length <= 128)
      api.removeApprover(approverId, "renderer");
  });
  ipcMain.on(DESKTOP_NODE_CHANNELS.openExtensionInstall, (event) => {
    // 🔴 要用 Chrome 打开（默认浏览器可能是 Safari，装不了 Chrome 扩展）；URL 是常量，不接渲染层参数。
    if (fromMainFrame(event))
      execFile("/usr/bin/open", ["-b", CHROME_BUNDLE_ID, EXTENSION_STORE_URL], () => undefined);
  });
  ipcMain.handle(DESKTOP_NODE_CHANNELS.auditLogList, (event) => {
    if (!fromMainFrame(event)) throw new Error("desktop audit log: sender not allowed");
    return api.auditLog();
  });
  ipcMain.handle(DESKTOP_NODE_CHANNELS.auditLogExport, (event) => {
    if (!fromMainFrame(event)) throw new Error("desktop audit log: sender not allowed");
    return api.exportAuditLog();
  });
  ipcMain.handle(DESKTOP_NODE_CHANNELS.auditLogClear, (event) => {
    if (!fromMainFrame(event)) throw new Error("desktop audit log: sender not allowed");
    api.clearAuditLog();
  });

  powerMonitor.on("suspend", () => executor?.post({ type: "suspend" }));
  powerMonitor.on("resume", () => executor?.post({ type: "resume" }));
  app.on("before-quit", () => stopExecutor());

  const api: DesktopNodeMain = {
    status,
    activity() {
      const sources = [...activities.values()];
      return { active: sources.length > 0, source: sources.at(-1)?.source ?? null };
    },
    trustGranted(origin) {
      const state = store.setTrusted(true);
      audit({
        at: new Date().toISOString(),
        event: "trust",
        outcome: "on",
        side: origin === "action" ? "desktop" : origin,
      });
      pushAuthorization(state);
    },
    requestTrust(origin) {
      // 关着开关时没有可执行的动作，打开信任没有意义；仍然让确认窗决定（不做静默写）。
      if (!store.get().authorization.enabled) return;
      hardenedConfirm().requestTrust(origin);
    },
    closeTrust(origin) {
      const before = store.get().authorization.trusted;
      const state = store.setTrusted(false);
      if (before) {
        audit({ at: new Date().toISOString(), event: "trust", outcome: "off", side: origin });
      }
      pushAuthorization(state);
    },
    removeApprover(approverId, origin) {
      const before = store.get().authorization.approvers;
      const removed = before.find((item) => item.approverId === approverId);
      const state = store.removeApprover(approverId);
      if (removed !== undefined)
        audit({
          at: new Date().toISOString(),
          event: "approver",
          outcome: "removed",
          target: removed.deviceName,
          side: origin,
        });
      pushAuthorization(state);
    },
    stop() {
      hardenedConfirm().stopAll();
      executor?.post({ type: "stop" });
    },
    background() {
      return backgroundCommands;
    },
    stopBackground(commandId) {
      executor?.post({ type: "background_stop", commandId });
    },
    setEnabled(enabled) {
      const state = store.setEnabled(enabled);
      if (!state.authorization.enabled) {
        // 本机关开关（§4.3）：先收紧——排队与显示中的确认回 stopped、执行中的回 desktop_stopped、镜像报关，
        // 给执行器一点时间把这些帧发出去，再结束它。
        hardenedConfirm().stopAll();
        executor?.post({ type: "authorization", authorization: state.authorization });
        executor?.post({ type: "stop" });
        const current = executor;
        const deadline = Date.now() + BACKGROUND_STOP_GRACE_MS;
        // 后台命令在回收（`disabled`）：等执行器收尾、把终态交给 DO，最多 8 s；再晚的由 stopExecutor 兜底。
        const finish = () => {
          if (executor !== current) return;
          if (backgroundCommands.length > 0 && Date.now() < deadline) {
            setTimeout(finish, 250);
            return;
          }
          stopExecutor();
        };
        setTimeout(finish, STOP_GRACE_MS);
      } else {
        ensureRunning();
        pushAuthorization(state);
      }
      changed();
    },
    onStatus(listener) {
      listeners.push(listener);
    },
    auditLog() {
      return log.list();
    },
    exportAuditLog() {
      return log.exportJsonLines();
    },
    clearAuditLog() {
      log.clear();
    },
    signal(signal) {
      executor?.post({ type: "signal", signal });
    },
    attachWindow(next) {
      window = next;
      // Chrome 装没装没有系统事件可订：窗口回到前台时重推一次状态（接入第 2 步「Get Chrome」装完回来即刷新）。
      next.on("focus", () => {
        chromePresent = chromeInstalled();
        changed();
      });
      next.on("closed", () => {
        if (window === next) window = null;
      });
    },
  };

  ensureRunning();
  return api;
}
