// 接缝 C（SIGLA-2242 Testing Decisions）：执行器核心 + 本地假 DO。真 HTTP + 真 WS 讲节点线协议，main / relay 两个端口用
// 内存替身。只断言外部可观察行为：DO 收到的帧、main 收到的确认请求与收紧指令、relay 有没有被调用。
import { afterEach, describe, expect, it } from "vitest";

import { DESKTOP_COPY_CHUNK_BYTES } from "@sigla/execution-target/contract";
import {
  browserActAction,
  browserReadAction,
  browserScreenshotAction,
  browserTabsAction,
  bytesToBase64Url,
  commandListAction,
  commandOutputAction,
  commandStopAction,
  copyToComputerAction,
  DESKTOP_NODE_CLOSE,
  desktopActionHash,
  desktopApprovalMessage,
  desktopApproverPairingMac,
  listFilesAction,
  readFileAction,
  runAction,
  writeFileAction,
  type DesktopAction,
  type DesktopBrowserAction,
  type DesktopNodeDownFrame,
  type DesktopNodeUpFrame,
} from "@sigla/execution-target/server";
import { DESKTOP_APPROVAL_VECTOR } from "@sigla/execution-target/testing";

import type { CanaryVerdict } from "../sandbox/canary";
import type { SandboxRunResult } from "../sandbox/sandboxLauncher";
import type {
  ActivitySource,
  AddApproverVerdict,
  ConfirmRequestContent,
  ConfirmVerdict,
  ConnectionStatus,
  LocalApprover,
  LocalAuthorization,
  PendingIncident,
} from "../shared/executorChannel";
import { ExecutorCore } from "./executorCore";
import { NodeConnection } from "./nodeConnection";
import { claimNode, nodeSignerFrom, type NodeKeyStore } from "./nodeIdentity";
import type {
  BackgroundFinished,
  BackgroundPort,
  BackgroundRunning,
  BrowserSnapshot,
  CommandRunOutcome,
  CommandsPort,
  FilesPort,
  MainPort,
  RelayActResult,
  RelayPort,
  RelayReadResult,
  RelayScreenshotResult,
  RelayTabsResult,
} from "./ports";
import { FakeOwnerDo } from "./testing/fakeOwnerDo";

const SNAPSHOT: BrowserSnapshot = {
  tabId: "7",
  url: "https://example.com/post/1?utm=x",
  title: "A post",
  capturedAt: "2026-11-11T00:00:00.000Z",
  text: "Visible text",
};

const UNTRUSTED: LocalAuthorization = { enabled: true, trusted: false, approvers: [] };

class FakeMain implements MainPort {
  readonly confirms: { requestId: string; content: ConfirmRequestContent; expiresAt: number }[] =
    [];
  readonly cancelled: string[] = [];
  readonly events: string[] = [];
  readonly reported: string[] = [];
  readonly audits: Record<string, unknown>[] = [];
  private readonly waiting = new Map<string, (verdict: ConfirmVerdict) => void>();

  confirm(requestId: string, content: ConfirmRequestContent, expiresAt: number) {
    this.confirms.push({ requestId, content, expiresAt });
    return new Promise<ConfirmVerdict>((resolve) => this.waiting.set(requestId, resolve));
  }
  /** 模拟加固确认窗 / main 给出结论（只有这里能放行）。 */
  decide(verdict: ConfirmVerdict, requestId = this.confirms.at(-1)?.requestId ?? ""): void {
    this.waiting.get(requestId)?.(verdict);
    this.waiting.delete(requestId);
  }
  /** main 的 stopAll：排队中与显示中的一律 stopped。 */
  stopAll(): void {
    for (const [id, resolve] of this.waiting) {
      resolve("stopped");
      this.waiting.delete(id);
    }
  }
  cancelConfirm(requestId: string): void {
    this.cancelled.push(requestId);
    this.decide("cancelled", requestId);
  }
  trustOff(): void {
    this.events.push("trust_off");
  }
  readonly approverConfirms: { approver: LocalApprover; expiresAt: number }[] = [];
  /** main 对「添加审批手机」窗的结论（默认：硬件点击了添加）。 */
  approverVerdict: AddApproverVerdict = "added";
  confirmAddApprover(_requestId: string, approver: LocalApprover, expiresAt: number) {
    this.approverConfirms.push({ approver, expiresAt });
    return Promise.resolve(this.approverVerdict);
  }
  approverRemove(approverId: string): void {
    this.events.push(`approver_remove:${approverId}`);
  }
  activity(actionId: string, source: ActivitySource | null, active: boolean): void {
    this.events.push(`activity:${active ? "on" : "off"}:${source?.routine ?? source?.bot ?? ""}`);
    void actionId;
  }
  audit(record: Record<string, unknown>): void {
    this.audits.push(record);
  }
  incidentsReported(ats: readonly string[]): void {
    this.reported.push(...ats);
  }
  readonly backgroundUpdates: (readonly BackgroundRunning[])[] = [];
  background(running: readonly BackgroundRunning[]): void {
    this.backgroundUpdates.push(running);
  }
}

/**
 * 后台命令端口的内存替身（SIGLA-2256）：落盘 / 进程在 `backgroundCommands` 的测试里验；这里只记核心怎么调它、怎么交终态。
 * 归属与 `commandId` 的存在性按替身里的表判（同真实现：不属于本 bot → null）。
 */
class FakeBackground implements BackgroundPort {
  readonly starts: { command: string; cwd: string; botId: string }[] = [];
  readonly stops: { commandId: string; by: string; botId: string | null }[] = [];
  readonly stopAlls: string[] = [];
  readonly delivered: string[] = [];
  readonly owners = new Map<string, string>();
  pending: BackgroundFinished[] = [];
  live: BackgroundRunning[] = [];
  private finished: ((finished: BackgroundFinished) => void) | null = null;
  private runningChange: ((running: readonly BackgroundRunning[]) => void) | null = null;
  private sequence = 0;

  start(request: { command: string; cwd: string; botId: string }) {
    this.starts.push(request);
    if (this.live.length >= 3)
      return Promise.resolve({ ok: false as const, error: "background_limit" as const });
    this.sequence += 1;
    const commandId = `cmd-${String(this.sequence)}`;
    this.owners.set(commandId, request.botId);
    this.live = [
      ...this.live,
      {
        commandId,
        botId: request.botId,
        summary: request.command,
        startedAt: "2026-11-11T00:00:00.000Z",
        pgid: 100,
        marker: "/m",
      },
    ];
    this.runningChange?.(this.live);
    return Promise.resolve({ ok: true as const, commandId, startedAt: "2026-11-11T00:00:00.000Z" });
  }
  output(botId: string, commandId: string, cursor: number | null) {
    if (this.owners.get(commandId) !== botId) return null;
    return {
      commandId,
      state: "running" as const,
      exitCode: null,
      killedReason: null,
      output: cursor === null ? "tail…" : "from-cursor",
      nextCursor: 42,
      skippedBytes: 0,
    };
  }
  stop(commandId: string, by: "bot" | "desktop" | "remote", botId: string | null) {
    this.stops.push({ commandId, by, botId });
    if (!this.owners.has(commandId) || (botId !== null && this.owners.get(commandId) !== botId))
      return Promise.resolve(null);
    this.end({
      commandId,
      state: "killed",
      exitCode: null,
      killedReason: "stopped",
      endedAt: "2026-11-11T00:01:00.000Z",
    });
    return Promise.resolve({
      commandId,
      state: "killed" as const,
      exitCode: null,
      killedReason: "stopped" as const,
    });
  }
  list(botId: string) {
    return [...this.owners]
      .filter(([, owner]) => owner === botId)
      .map(([commandId]) => ({
        commandId,
        command: "claude -p hi",
        cwd: "/Users/a",
        state: "running" as const,
        exitCode: null,
        killedReason: null,
        startedAt: "2026-11-11T00:00:00.000Z",
        endedAt: null,
      }));
  }
  stopAll(reason: "disabled" | "removed" | "desktop_unavailable" | "capability_disabled") {
    this.stopAlls.push(reason);
    for (const item of this.live)
      this.end({
        commandId: item.commandId,
        state: "killed",
        exitCode: null,
        killedReason: reason,
        endedAt: "2026-11-11T00:02:00.000Z",
      });
    return Promise.resolve();
  }
  running() {
    return this.live;
  }
  undelivered() {
    return this.pending;
  }
  markDelivered(commandId: string) {
    this.delivered.push(commandId);
    this.pending = this.pending.filter((item) => item.commandId !== commandId);
  }
  onFinished(listener: (finished: BackgroundFinished) => void) {
    this.finished = listener;
  }
  onRunningChange(listener: (running: readonly BackgroundRunning[]) => void) {
    this.runningChange = listener;
  }
  /** 模拟一条命令进入终态（同真实现：先记待补交，再通知）；归属与摘要按启动时的补上。 */
  end(input: Omit<BackgroundFinished, "botId" | "summary" | "startedAt">): void {
    const finished: BackgroundFinished = {
      ...input,
      botId: this.owners.get(input.commandId) ?? "bot-1",
      summary: this.live.find((item) => item.commandId === input.commandId)?.summary ?? "",
      startedAt: "2026-11-11T00:00:00.000Z",
    };
    this.live = this.live.filter((item) => item.commandId !== finished.commandId);
    this.pending = [...this.pending, finished];
    this.runningChange?.(this.live);
    this.finished?.(finished);
  }
}

class FakeRelay implements RelayPort {
  isConnected = true;
  readonly reads: { tabId?: string; url?: string; runId: string | null }[] = [];
  readonly closedRuns: string[] = [];
  readonly acts: {
    tabId: string;
    action: DesktopBrowserAction;
    financeSites: readonly string[];
  }[] = [];
  /** tabId → 当前顶层 URL（H1 与确认窗要它）。 */
  readonly tabUrls = new Map<string, string>([["7", SNAPSHOT.url]]);
  refInfos = new Map<string, { readonly role: string; readonly name: string }>([
    ["1", { role: "button", name: "Send" }],
  ]);
  tabsResult: RelayTabsResult = {
    ok: true,
    tabs: [{ tabId: "7", url: SNAPSHOT.url, title: SNAPSHOT.title, active: true }],
  };
  screenshotResult: RelayScreenshotResult = {
    ok: true,
    screenshot: {
      tabId: "7",
      url: SNAPSHOT.url,
      title: SNAPSHOT.title,
      capturedAt: SNAPSHOT.capturedAt,
      mediaType: "image/jpeg",
      data: "AAAA",
    },
  };
  actResult: RelayActResult = {
    ok: true,
    page: { tabId: "7", url: SNAPSHOT.url, title: SNAPSHOT.title },
  };
  /** 不为 null 时读页挂起，直到测试 `release()`。 */
  private hold: ((result: RelayReadResult) => void) | null = null;
  holdReads = false;
  result: RelayReadResult = { ok: true, snapshot: SNAPSHOT };

  connected(): boolean {
    return this.isConnected;
  }
  tabUrl(tabId: string): Promise<string | null> {
    return Promise.resolve(this.tabUrls.get(tabId) ?? null);
  }
  refInfo(
    tabId: string,
    ref: string,
  ): Promise<
    | { readonly ok: true; readonly role: string; readonly name: string }
    | { readonly ok: false; readonly error: "element_not_found" | "internal" }
  > {
    void tabId;
    const info = this.refInfos.get(ref);
    return Promise.resolve(
      info === undefined
        ? { ok: false as const, error: "element_not_found" as const }
        : { ok: true as const, ...info },
    );
  }
  tabs(): Promise<RelayTabsResult> {
    return Promise.resolve(this.tabsResult);
  }
  screenshot(tabId: string): Promise<RelayScreenshotResult> {
    void tabId;
    return Promise.resolve(this.screenshotResult);
  }
  act(request: {
    readonly tabId: string;
    readonly action: DesktopBrowserAction;
    readonly financeSites: readonly string[];
  }): Promise<RelayActResult> {
    this.acts.push(request);
    return Promise.resolve(this.actResult);
  }
  read(request: { tabId?: string; url?: string; runId: string | null }): Promise<RelayReadResult> {
    this.reads.push(request);
    if (!this.holdReads) return Promise.resolve(this.result);
    return new Promise((resolve) => {
      this.hold = resolve;
    });
  }
  release(): void {
    this.hold?.(this.result);
    this.hold = null;
  }
  closeRunTabs(runId: string): Promise<void> {
    this.closedRuns.push(runId);
    return Promise.resolve();
  }
}

/** 沙箱启动器替身：按 op 脚本化回 helper 的结果，记下每次调用。 */
class FakeFiles {
  readonly calls: { op: string; request: Record<string, unknown> }[] = [];
  responses: Record<string, SandboxRunResult> = {
    resolve: { kind: "ok", result: { path: "/Users/a/notes.md", exists: true, type: "file" } },
    read: {
      kind: "ok",
      result: {
        path: "/Users/a/notes.md",
        firstLine: 1,
        lines: ["hi"],
        totalLines: 1,
        sizeBytes: 3,
      },
    },
    write: { kind: "ok", result: { path: "/Users/a/notes.md", sizeBytes: 5, overwrote: true } },
    list: { kind: "ok", result: { dir: "/Users/a", entries: [], truncated: null } },
  };
  readonly port: FilesPort = {
    run: (op, request) => {
      this.calls.push({ op, request });
      return Promise.resolve(this.responses[op] ?? { kind: "error", error: "internal", extra: {} });
    },
    protectedPaths: {
      appBundles: ["/Applications/Sigla.app"],
      userDataDirs: ["/Users/a/Library/Application Support/Sigla"],
      socketDirs: [],
      chromeDataRoot: "/Users/a/Library/Application Support/Google/Chrome",
      extensionIds: ["pcflfndmpelhmmoddkcdideaikohebgb"],
    },
    home: "/Users/a",
  };
  ops(): string[] {
    return this.calls.map((call) => call.op);
  }
}

/** 命令沙箱替身：可挂起，观察串行队列与停止信号。 */
class FakeCommands {
  readonly calls: {
    request: { command: string; cwd: string; timeoutSec: number };
    signal: AbortSignal;
  }[] = [];
  result: CommandRunOutcome = {
    kind: "ok",
    exitCode: 0,
    output: "done\n",
    durationMs: 12,
    truncated: false,
    leftoverProcesses: 0,
  };
  private hold: ((outcome: CommandRunOutcome) => void) | null = null;
  holdRuns = false;
  readonly port: CommandsPort = {
    run: (request, signal) => {
      this.calls.push({ request, signal });
      if (!this.holdRuns) return Promise.resolve(this.result);
      return new Promise<CommandRunOutcome>((resolve) => {
        this.hold = resolve;
      });
    },
  };
  release(outcome: CommandRunOutcome = this.result): void {
    this.hold?.(outcome);
    this.hold = null;
  }
}

class MemoryKeyStore implements NodeKeyStore {
  value: string | null = null;
  get() {
    return this.value;
  }
  set(value: string) {
    this.value = value;
  }
  delete() {
    this.value = null;
  }
}

type Harness = {
  readonly fakeDo: FakeOwnerDo;
  readonly main: FakeMain;
  readonly relay: FakeRelay;
  readonly core: ExecutorCore;
  readonly connection: NodeConnection;
  readonly statuses: ConnectionStatus[];
  readonly files: FakeFiles;
  readonly commands: FakeCommands;
  readonly background: FakeBackground;
};

const running: Harness[] = [];

afterEach(async () => {
  for (const harness of running.splice(0)) {
    harness.connection.stop();
    await harness.fakeDo.stop();
  }
});

async function startExecutor(
  options: {
    readonly authorization?: LocalAuthorization;
    readonly pendingIncidents?: readonly PendingIncident[];
    readonly now?: () => number;
    readonly schedule?: (run: () => void, delayMs: number) => () => void;
    /** 金丝雀结论（缺省 = 没有沙箱启动器，`files` 不可用）。 */
    readonly canary?: CanaryVerdict;
  } = {},
): Promise<Harness> {
  const fakeDo = await FakeOwnerDo.start();
  const store = new MemoryKeyStore();
  const claimed = await claimNode({
    code: "good-code",
    botOrigin: fakeDo.origin,
    appVersion: "1.0.0",
    store,
  });
  if (!claimed.ok) throw new Error("claim failed");
  const signer = await nodeSignerFrom(store);
  if (signer === null) throw new Error("no key");
  const main = new FakeMain();
  const relay = new FakeRelay();
  const files = new FakeFiles();
  const commands = new FakeCommands();
  const background = new FakeBackground();
  const statuses: ConnectionStatus[] = [];
  let connection: NodeConnection | null = null;
  const core = new ExecutorCore({
    nodeId: claimed.credentials.nodeId,
    appVersion: "1.0.0",
    authorization: options.authorization ?? UNTRUSTED,
    pendingIncidents: options.pendingIncidents ?? [],
    main,
    relay,
    ...(options.canary === undefined
      ? {}
      : { files: files.port, commands: commands.port, background }),
    link: { send: (frame) => connection?.send(frame) ?? false },
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.schedule === undefined ? {} : { schedule: options.schedule }),
    newPairingKey: () => DESKTOP_APPROVAL_VECTOR.k,
  });
  connection = new NodeConnection({
    credentials: claimed.credentials,
    appVersion: "1.0.0",
    signer,
    onOpen: () => core.onOpen(),
    onFrame: (frame) => core.handle(frame),
    onStatus: (status) => statuses.push(status),
    initialBackoffMs: 20,
    maxBackoffMs: 50,
  });
  connection.start();
  await fakeDo.waitConnections(1);
  await fakeDo.waitUp(isType("hello"));
  if (options.canary !== undefined) core.setCanary(options.canary);
  const harness = { fakeDo, main, relay, core, connection, statuses, files, commands, background };
  running.push(harness);
  return harness;
}

function isType<K extends DesktopNodeUpFrame["type"]>(type: K) {
  return (frame: DesktopNodeUpFrame): frame is Extract<DesktopNodeUpFrame, { type: K }> =>
    frame.type === type;
}

let sequence = 0;

async function dispatchFrame(
  harness: Harness,
  input: { readonly tabId?: string; readonly url?: string } = { tabId: "7" },
  tamper?: (action: Record<string, unknown>) => Record<string, unknown>,
): Promise<Extract<DesktopNodeDownFrame, { type: "dispatch" }>> {
  sequence += 1;
  const toolCallId = `tc-${String(sequence)}`;
  const action = browserReadAction({ ...input, nodeId: harness.fakeDo.nodeId, toolCallId });
  const wire = { ...action, actionHash: await desktopActionHash(action) };
  return {
    type: "dispatch",
    actionId: `a-${String(sequence)}`,
    toolCallId,
    runId: "run-1",
    deadline: new Date(Date.now() + 330_000).toISOString(),
    context: { botName: "Scout", tainted: true },
    action: tamper === undefined ? wire : tamper(wire),
  };
}

/** 任意浏览器动作的下发帧（读 / 标签 / 截图 / 动作四件共用）。 */
async function dispatchActionFrame(
  harness: Harness,
  action: DesktopAction,
  policy?: { readonly financeSites: readonly string[] },
): Promise<Extract<DesktopNodeDownFrame, { type: "dispatch" }>> {
  sequence += 1;
  return {
    type: "dispatch",
    actionId: `a-${String(sequence)}`,
    toolCallId: action.toolCallId,
    runId: "run-1",
    deadline: new Date(Date.now() + 330_000).toISOString(),
    context: { botName: "Scout", tainted: true },
    ...(policy === undefined ? {} : { policy: { financeSites: [...policy.financeSites] } }),
    action: { ...action, actionHash: await desktopActionHash(action) },
  };
}

function statusesOf(fakeDo: FakeOwnerDo, actionId: string): string[] {
  return fakeDo.up.flatMap((frame) =>
    frame.type === "confirmation_status" && frame.actionId === actionId
      ? [`${frame.state}${frame.by === undefined ? "" : `:${frame.by}`}`]
      : [],
  );
}

async function waitFor(check: () => boolean, timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("condition not met");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("执行器核心 × 假 DO：下发 → 确认 → 结果（SIGLA-2248 接缝 C）", () => {
  it("允许一次：等待 → 已允许（电脑）→ 读页 → result 带快照；确认窗看到 bot 名、URL 与污染提示", async () => {
    const harness = await startExecutor();
    const frame = await dispatchFrame(harness);
    harness.fakeDo.down(frame);

    await waitFor(() => harness.main.confirms.length === 1);
    expect(harness.main.confirms[0]?.content).toMatchObject({
      botName: "Scout",
      category: "browser",
      fields: [{ kind: "url", value: SNAPSHOT.url }],
      tainted: true,
    });
    // 放宽前不读页
    expect(harness.relay.reads).toEqual([]);
    harness.main.decide("allowed_once");

    const result = await harness.fakeDo.waitUp(isType("result"));
    expect(result).toEqual({
      type: "result",
      actionId: frame.actionId,
      status: "ok",
      output: SNAPSHOT,
    });
    expect(statusesOf(harness.fakeDo, frame.actionId)).toEqual(["pending", "allowed:desktop"]);
    expect(harness.relay.reads).toEqual([{ tabId: "7", runId: "run-1" }]);
    // 审计只记 host + path，不记 query 与正文
    expect(harness.main.audits.at(-1)).toMatchObject({
      category: "browser_read",
      target: "example.com/post/1",
      outcome: "ok",
      side: "desktop",
    });
    expect(JSON.stringify(harness.main.audits)).not.toContain("Visible text");
    expect(harness.main.events).toEqual(["activity:on:Scout", "activity:off:"]);
  });

  it("展示上下文（SIGLA-2266）：用户原话摘要进确认窗「你的请求」，Routine 名交托盘", async () => {
    const harness = await startExecutor();
    const frame = await dispatchFrame(harness);
    harness.fakeDo.down({
      ...frame,
      context: {
        botName: "Scout",
        tainted: false,
        userIntent: "Log today’s ETH funding",
        routineName: "Daily funding log",
      },
    });

    await waitFor(() => harness.main.confirms.length === 1);
    expect(harness.main.confirms[0]?.content).toMatchObject({
      botName: "Scout",
      userIntent: "Log today’s ETH funding",
      tainted: false,
    });
    harness.main.decide("denied");
    await waitFor(() => harness.main.events.length === 2);
    expect(harness.main.events).toEqual(["activity:on:Daily funding log", "activity:off:"]);
  });

  it.each([
    ["denied", "denied:desktop"],
    ["expired", "timeout"],
    // 锁屏且没有审批手机（规格 §4.2）。
    ["locked", "user_away"],
  ] as const)("确认结论 %s → 确认状态 %s，不读页、不另发 result", async (verdict, state) => {
    const harness = await startExecutor();
    const frame = await dispatchFrame(harness);
    harness.fakeDo.down(frame);
    await waitFor(() => harness.main.confirms.length === 1);
    harness.main.decide(verdict);

    await waitFor(() => statusesOf(harness.fakeDo, frame.actionId).length === 2);
    expect(statusesOf(harness.fakeDo, frame.actionId)).toEqual(["pending", state]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(harness.relay.reads).toEqual([]);
    expect(harness.fakeDo.up.some((up) => up.type === "result")).toBe(false);
  });

  it("确认窗有效期不超过 5 分钟与 DO 的截止时间", async () => {
    const harness = await startExecutor();
    const frame = await dispatchFrame(harness);
    const before = Date.now();
    harness.fakeDo.down(frame);
    await waitFor(() => harness.main.confirms.length === 1);
    const expiresAt = harness.main.confirms[0]?.expiresAt ?? 0;
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + 5 * 60_000);
    expect(expiresAt).toBeGreaterThanOrEqual(before + 5 * 60_000 - 1_000);
  });

  it("托盘停止：排队中的确认回 stopped；执行中的调用回 desktop_stopped，迟到的结果不再上交", async () => {
    const harness = await startExecutor();
    const queued = await dispatchFrame(harness);
    harness.fakeDo.down(queued);
    await waitFor(() => harness.main.confirms.length === 1);

    harness.main.stopAll();
    harness.core.stop();
    await waitFor(() => statusesOf(harness.fakeDo, queued.actionId).includes("stopped"));

    harness.relay.holdReads = true;
    const executing = await dispatchFrame(harness);
    harness.fakeDo.down(executing);
    await waitFor(() => harness.main.confirms.length === 2);
    harness.main.decide("allowed_once");
    await waitFor(() => harness.relay.reads.length === 1);
    harness.core.stop();
    const result = await harness.fakeDo.waitUp(isType("result"));
    expect(result).toMatchObject({
      actionId: executing.actionId,
      status: "error",
      output: { error: "desktop_stopped" },
    });
    harness.relay.release();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(harness.fakeDo.up.filter((up) => up.type === "result")).toHaveLength(1);
  });

  it("DO 取消 / 别端已决定：关掉这一个确认窗，不再上交", async () => {
    const harness = await startExecutor();
    const frame = await dispatchFrame(harness);
    harness.fakeDo.down(frame);
    await waitFor(() => harness.main.confirms.length === 1);
    harness.fakeDo.down({ type: "cancel", actionId: frame.actionId });
    await waitFor(() => harness.main.cancelled.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(statusesOf(harness.fakeDo, frame.actionId)).toEqual(["pending"]);
    expect(harness.fakeDo.up.some((up) => up.type === "result")).toBe(false);
  });

  it("已信任：不弹确认，状态 trusted 后直接读；`trust_off` 当场生效，下一条回到确认", async () => {
    const harness = await startExecutor({
      authorization: { enabled: true, trusted: true, approvers: [] },
    });
    const first = await dispatchFrame(harness);
    harness.fakeDo.down(first);
    await harness.fakeDo.waitUp(isType("result"));
    expect(statusesOf(harness.fakeDo, first.actionId)).toEqual(["trusted"]);
    expect(harness.main.confirms).toEqual([]);

    harness.fakeDo.down({ type: "trust_off" });
    const second = await dispatchFrame(harness);
    harness.fakeDo.down(second);
    await waitFor(() => harness.main.confirms.length === 1);
    expect(harness.main.events).toContain("trust_off");
    expect(statusesOf(harness.fakeDo, second.actionId)).toEqual(["pending"]);
  });

  it("已信任也跳不过 H1：命中资金类网站照拦，不弹确认、不派发", async () => {
    const harness = await startExecutor({
      authorization: { enabled: true, trusted: true, approvers: [] },
    });
    harness.relay.tabUrls.set("9", "https://app.hyperliquid.xyz/trade");
    const action = browserActAction({
      tabId: "9",
      action: { type: "click", ref: "1" },
      nodeId: harness.fakeDo.nodeId,
      toolCallId: "tc-h1-trusted",
    });
    const frame = await dispatchActionFrame(harness, action);
    harness.fakeDo.down(frame);
    const result = await harness.fakeDo.waitUp(isType("result"));
    expect(result).toMatchObject({
      status: "error",
      output: { error: "blocked_finance_site", reason: "finance", host: "hyperliquid.xyz" },
    });
    expect(harness.main.confirms).toEqual([]);
    expect(harness.relay.acts).toEqual([]);
  });

  it("`approver_remove` 转给 main，镜像里随即少一部", async () => {
    const harness = await startExecutor({
      authorization: {
        enabled: true,
        trusted: false,
        approvers: [{ approverId: "p1", deviceName: "iPhone", publicKey: "pk" }],
      },
    });
    harness.fakeDo.down({ type: "approver_remove", approverId: "p1" });
    await waitFor(() => harness.main.events.includes("approver_remove:p1"));
    expect(harness.core.mirror().approvers).toEqual([]);
  });

  it("结构化动作对不上（篡改参数 / 别的节点）：回 internal，不弹确认、不读页", async () => {
    const harness = await startExecutor();
    const tampered = await dispatchFrame(harness, { tabId: "7" }, (action) => ({
      ...action,
      params: { tabId: "8", url: null },
    }));
    harness.fakeDo.down(tampered);
    const otherNode = await dispatchFrame(harness, { tabId: "7" }, (action) => ({
      ...action,
      nodeId: "someone-else",
    }));
    harness.fakeDo.down(otherNode);
    await waitFor(() => harness.fakeDo.up.filter((up) => up.type === "result").length === 2);
    for (const up of harness.fakeDo.up.filter((frame) => frame.type === "result"))
      expect(up).toMatchObject({ status: "error", output: { error: "internal" } });
    expect(harness.main.confirms).toEqual([]);
    expect(harness.relay.reads).toEqual([]);
  });

  it("扩展没连上：直接回 browser_unavailable，不弹确认", async () => {
    const harness = await startExecutor();
    harness.relay.isConnected = false;
    const frame = await dispatchFrame(harness);
    harness.fakeDo.down(frame);
    const result = await harness.fakeDo.waitUp(isType("result"));
    expect(result).toMatchObject({ status: "error", output: { error: "browser_unavailable" } });
    expect(harness.main.confirms).toEqual([]);
  });

  it("本机开关已关：回 desktop_stopped", async () => {
    const harness = await startExecutor({
      authorization: { enabled: false, trusted: false, approvers: [] },
    });
    const frame = await dispatchFrame(harness);
    harness.fakeDo.down(frame);
    const result = await harness.fakeDo.waitUp(isType("result"));
    expect(result).toMatchObject({ status: "error", output: { error: "desktop_stopped" } });
  });

  it("Run 结束：relay 关掉为它新开的标签", async () => {
    const harness = await startExecutor();
    harness.fakeDo.down({ type: "run_finished", runId: "run-1" });
    await waitFor(() => harness.relay.closedRuns.includes("run-1"));
  });
});

describe("断线补交与重连（SIGLA-2248 接缝 C）", () => {
  it("执行中断线：结果攒着，重连的 hello 在 inflight 里补交一次，之后不再重复", async () => {
    const harness = await startExecutor();
    harness.relay.holdReads = true;
    const frame = await dispatchFrame(harness);
    harness.fakeDo.down(frame);
    await waitFor(() => harness.main.confirms.length === 1);
    harness.main.decide("allowed_once");
    await waitFor(() => harness.relay.reads.length === 1);

    harness.fakeDo.drop();
    await waitFor(() => harness.statuses.includes("offline"));
    harness.relay.release();
    await harness.fakeDo.waitConnections(2);

    const hellos = () => harness.fakeDo.up.filter(isType("hello"));
    await waitFor(() => hellos().length === 2);
    expect(hellos()[1]?.inflight).toEqual([
      { actionId: frame.actionId, status: "ok", output: SNAPSHOT },
    ]);
    expect(harness.fakeDo.up.some((up) => up.type === "result")).toBe(false);

    harness.fakeDo.drop();
    await harness.fakeDo.waitConnections(3);
    await waitFor(() => hellos().length === 3);
    expect(hellos()[2]?.inflight).toEqual([]);
  });

  it.each([
    [DESKTOP_NODE_CLOSE.nodeRemoved, "removed"],
    [DESKTOP_NODE_CLOSE.nodeDisabled, "disabled_remotely"],
    [DESKTOP_NODE_CLOSE.nodeReplaced, "replaced"],
    [DESKTOP_NODE_CLOSE.appOutdated, "outdated"],
  ] as const)("关闭码 %i：不重连，状态 %s", async (code, status) => {
    const harness = await startExecutor();
    harness.fakeDo.close(code);
    await waitFor(() => harness.statuses.includes(status));
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(harness.fakeDo.connections).toBe(1);
  });

  it("4003 急停 / 网络断开：退避重连", async () => {
    const harness = await startExecutor();
    harness.fakeDo.close(DESKTOP_NODE_CLOSE.accessRevoked);
    await harness.fakeDo.waitConnections(2);
    harness.fakeDo.drop();
    await harness.fakeDo.waitConnections(3);
  });

  it("换 ticket 回 NODE_REMOVED：不再重连；426 → outdated", async () => {
    const harness = await startExecutor();
    harness.fakeDo.ticketOverride = { status: 401, error: "NODE_REMOVED" };
    harness.fakeDo.drop();
    await waitFor(() => harness.statuses.includes("removed"));
    const requests = harness.fakeDo.ticketRequests;
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(harness.fakeDo.ticketRequests).toBe(requests);

    const other = await startExecutor();
    other.fakeDo.ticketOverride = { status: 426, error: "APP_OUTDATED" };
    other.fakeDo.drop();
    await waitFor(() => other.statuses.includes("outdated"));
  });

  it("suspend 断开且不重连，resume 立即重连", async () => {
    const harness = await startExecutor();
    harness.connection.suspend();
    await waitFor(() => !harness.fakeDo.connected);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(harness.fakeDo.connections).toBe(1);
    harness.connection.resume();
    await harness.fakeDo.waitConnections(2);
  });

  it("换 ticket 的签名用一次即废：重放同一 nonce 被拒", async () => {
    const harness = await startExecutor();
    // 正常重连每次都换新 nonce，能连上（假 DO 真验签与 nonce 一次性）
    harness.fakeDo.drop();
    await harness.fakeDo.waitConnections(2);
    expect(harness.fakeDo.ticketRequests).toBe(2);
  });
});

describe("浏览器四件：H1 先于确认、动作 / 标签 / 截图（SIGLA-2250）", () => {
  it("H1 命中资金类网站：执行器先判、不弹确认、不调扩展，回 blocked_finance_site + reason/host", async () => {
    const harness = await startExecutor();
    harness.relay.tabUrls.set("9", "https://app.hyperliquid.xyz/trade");
    const action = browserActAction({
      tabId: "9",
      action: { type: "click", ref: "1" },
      nodeId: harness.fakeDo.nodeId,
      toolCallId: "tc-h1",
    });
    const frame = await dispatchActionFrame(harness, action);
    harness.fakeDo.down(frame);

    const result = await harness.fakeDo.waitUp(isType("result"));
    expect(result).toEqual({
      type: "result",
      actionId: frame.actionId,
      status: "error",
      output: { error: "blocked_finance_site", reason: "finance", host: "hyperliquid.xyz" },
    });
    // 不弹窗、不读页、不派发、不上报 accepted / 确认状态
    expect(harness.main.confirms).toEqual([]);
    expect(harness.relay.acts).toEqual([]);
    expect(harness.fakeDo.up.filter(isType("accepted"))).toEqual([]);
    expect(harness.fakeDo.up.filter(isType("confirmation_status"))).toEqual([]);
    // 审计记拦截（host + path）
    expect(harness.main.audits.at(-1)).toMatchObject({
      category: "browser_act",
      target: "app.hyperliquid.xyz/trade",
      outcome: "blocked_finance_site",
    });
    // 拦截也进零内容遥测（SIGLA-2260）：只有类别 / 码 / reason，不带 host。
    const telemetry = await harness.fakeDo.waitUp(
      (frame): frame is TelemetryUp =>
        frame.type === "telemetry" &&
        frame.signals.some((signal) => signal.code === "blocked_finance_site"),
    );
    expect(telemetry.signals).toEqual([
      { category: "block", code: "blocked_finance_site", reason: "finance" },
    ]);
    expect(JSON.stringify(telemetry)).not.toContain("hyperliquid");
  });

  it("H1：KV 追加项只加不减；底线照拦", async () => {
    const harness = await startExecutor();
    harness.relay.tabUrls.set("9", "https://trade.my-exchange.test/order");
    const click = browserActAction({
      tabId: "9",
      action: { type: "click", ref: "1" },
      nodeId: harness.fakeDo.nodeId,
      toolCallId: "tc-kv",
    });
    harness.fakeDo.down(
      await dispatchActionFrame(harness, click, { financeSites: ["my-exchange.test"] }),
    );
    const result = await harness.fakeDo.waitUp(isType("result"));
    expect(result).toMatchObject({
      status: "error",
      output: { error: "blocked_finance_site", reason: "finance", host: "my-exchange.test" },
    });
    expect(harness.main.confirms).toEqual([]);
  });

  it("H1：navigate 目标是浏览器内部页 → blocked（browser_internal）", async () => {
    const harness = await startExecutor();
    const navigate = browserActAction({
      tabId: "7",
      action: { type: "navigate", url: "chrome://settings" },
      nodeId: harness.fakeDo.nodeId,
      toolCallId: "tc-nav",
    });
    harness.fakeDo.down(await dispatchActionFrame(harness, navigate));
    const result = await harness.fakeDo.waitUp(isType("result"));
    expect(result).toMatchObject({
      status: "error",
      output: { error: "blocked_finance_site", reason: "browser_internal", host: "chrome://" },
    });
    expect(harness.main.confirms).toEqual([]);
  });

  it("click：确认窗看到 URL + 元素描述；放行后 relay 收到动作与 KV 名单；结果是页面", async () => {
    const harness = await startExecutor();
    const click = browserActAction({
      tabId: "7",
      action: { type: "click", ref: "1" },
      nodeId: harness.fakeDo.nodeId,
      toolCallId: "tc-click",
    });
    const frame = await dispatchActionFrame(harness, click, { financeSites: ["extra.test"] });
    harness.fakeDo.down(frame);
    await waitFor(() => harness.main.confirms.length === 1);
    expect(harness.main.confirms[0]?.content.fields).toEqual([
      { kind: "url", value: SNAPSHOT.url },
      { kind: "element", value: 'button "Send"' },
    ]);
    expect(harness.relay.acts).toEqual([]);
    harness.main.decide("allowed_once");

    const result = await harness.fakeDo.waitUp(isType("result"));
    expect(result).toEqual({
      type: "result",
      actionId: frame.actionId,
      status: "ok",
      output: harness.relay.actResult.ok ? harness.relay.actResult.page : null,
    });
    expect(harness.relay.acts).toEqual([
      { tabId: "7", action: { type: "click", ref: "1" }, financeSites: ["extra.test"] },
    ]);
    expect(statusesOf(harness.fakeDo, frame.actionId)).toEqual(["pending", "allowed:desktop"]);
  });

  it("type：确认窗多一行要输入的文字；ref 失效 → element_not_found，不弹确认", async () => {
    const harness = await startExecutor();
    const type = browserActAction({
      tabId: "7",
      action: { type: "type", ref: "1", text: "hello@example.com" },
      nodeId: harness.fakeDo.nodeId,
      toolCallId: "tc-type",
    });
    harness.fakeDo.down(await dispatchActionFrame(harness, type));
    await waitFor(() => harness.main.confirms.length === 1);
    expect(harness.main.confirms[0]?.content.fields.at(-1)).toEqual({
      kind: "text",
      value: "hello@example.com",
    });
    harness.main.decide("denied");
    await harness.fakeDo.waitUp(isType("confirmation_status"));

    harness.relay.refInfos.delete("1");
    const stale = browserActAction({
      tabId: "7",
      action: { type: "click", ref: "1" },
      nodeId: harness.fakeDo.nodeId,
      toolCallId: "tc-stale",
    });
    const frame = await dispatchActionFrame(harness, stale);
    harness.fakeDo.down(frame);
    const result = await harness.fakeDo.waitUp(isType("result"));
    expect(result).toMatchObject({
      status: "error",
      output: { error: "element_not_found" },
    });
    expect(harness.main.confirms).toHaveLength(1);
    expect(harness.relay.acts).toEqual([]);
  });

  it("tabs / screenshot：结果原样上交（DO 侧再包卡片）", async () => {
    const harness = await startExecutor({
      authorization: { enabled: true, trusted: true, approvers: [] },
    });
    const tabsAction = browserTabsAction({
      nodeId: harness.fakeDo.nodeId,
      toolCallId: "tc-tabs",
    });
    harness.fakeDo.down(await dispatchActionFrame(harness, tabsAction));
    const tabsResult = await harness.fakeDo.waitUp(isType("result"));
    expect(tabsResult).toMatchObject({
      status: "ok",
      output: harness.relay.tabsResult.ok ? { tabs: harness.relay.tabsResult.tabs } : null,
    });

    const shotAction = browserScreenshotAction({
      tabId: "7",
      nodeId: harness.fakeDo.nodeId,
      toolCallId: "tc-shot",
    });
    const shotFrame = await dispatchActionFrame(harness, shotAction);
    harness.fakeDo.down(shotFrame);
    const shotResult = await harness.fakeDo.waitUp(
      (frame): frame is Extract<DesktopNodeUpFrame, { type: "result" }> =>
        frame.type === "result" && frame.actionId === shotFrame.actionId,
    );
    expect(shotResult).toMatchObject({
      status: "ok",
      output: harness.relay.screenshotResult.ok ? harness.relay.screenshotResult.screenshot : null,
    });
    // 信任这台电脑：不弹确认
    expect(harness.main.confirms).toEqual([]);
  });
});

describe("待上报事故与接入（SIGLA-2248）", () => {
  it("`debug_launch_rejected` 连上后补报，main 收到已上报回执；重连不再重报", async () => {
    const harness = await startExecutor({
      pendingIncidents: [{ signal: "debug_launch_rejected", at: "2026-11-10T00:00:00.000Z" }],
    });
    const reported = await harness.fakeDo.waitUp(isType("pending_incidents"));
    expect(reported.incidents).toEqual([
      { code: "debug_launch_rejected", at: "2026-11-10T00:00:00.000Z" },
    ]);
    expect(harness.main.reported).toEqual(["2026-11-10T00:00:00.000Z"]);
    // hello 在前：DO 先认镜像再收事故
    expect(harness.fakeDo.up.findIndex(isType("hello"))).toBeLessThan(
      harness.fakeDo.up.findIndex(isType("pending_incidents")),
    );
    harness.fakeDo.drop();
    await harness.fakeDo.waitConnections(2);
    await waitFor(() => harness.fakeDo.up.filter(isType("hello")).length === 2);
    expect(harness.fakeDo.up.filter(isType("pending_incidents"))).toHaveLength(1);
  });

  it("接入码不对：认领失败，不写 Keychain", async () => {
    const fakeDo = await FakeOwnerDo.start();
    const store = new MemoryKeyStore();
    const result = await claimNode({
      code: "bad-code",
      botOrigin: fakeDo.origin,
      appVersion: "1.0.0",
      store,
    });
    expect(result).toEqual({ ok: false, status: 401 });
    expect(store.value).toBeNull();
    await fakeDo.stop();
  });

  it("本机授权变化：当场上报镜像", async () => {
    const harness = await startExecutor();
    harness.core.setAuthorization({ enabled: true, trusted: true, approvers: [] });
    const mirror = await harness.fakeDo.waitUp(isType("mirror"));
    expect(mirror.mirror).toMatchObject({ enabled: true, trusted: true });
  });
});

describe("审批手机：扫码钉住（SIGLA-2252，规格 §4.4）", () => {
  const PUB = DESKTOP_APPROVAL_VECTOR.approverPubKey;
  let pairingSequence = 0;

  async function pairFrame(harness: Harness, mac?: string) {
    pairingSequence += 1;
    return {
      type: "approver_pair" as const,
      pairingId: `pair-${String(pairingSequence)}`,
      approverPubKey: PUB,
      deviceName: "iPhone 16",
      mac:
        mac ??
        (await desktopApproverPairingMac({
          k: DESKTOP_APPROVAL_VECTOR.k,
          nodeId: harness.fakeDo.nodeId,
          approverPubKey: PUB,
        })),
    };
  }

  async function resultOf(harness: Harness, pairingId: string) {
    const frame = await harness.fakeDo.waitUp(
      (up): up is Extract<DesktopNodeUpFrame, { type: "approver_pair_result" }> =>
        up.type === "approver_pair_result" && up.pairingId === pairingId,
    );
    return frame.outcome;
  }

  it("二维码 = { nodeId, nodePubKey, k }，2 分钟过期", async () => {
    const harness = await startExecutor({ now: () => 1_000 });
    const pairing = harness.core.startApproverPairing("node-pub");
    expect(pairing.expiresAt).toBe(121_000);
    expect(JSON.parse(pairing.code)).toEqual({
      v: "sigla-approver/1",
      n: harness.fakeDo.nodeId,
      p: "node-pub",
      k: DESKTOP_APPROVAL_VECTOR.k,
      e: 121_000,
    });
  });

  it("mac 对 → 请 main 弹「添加」窗（期限 = 二维码期限），main 回 added 才算钉住", async () => {
    const harness = await startExecutor({ now: () => 1_000 });
    harness.core.startApproverPairing("node-pub");
    const frame = await pairFrame(harness);
    harness.fakeDo.down(frame);
    expect(await resultOf(harness, frame.pairingId)).toBe("added");
    expect(harness.main.approverConfirms).toEqual([
      {
        approver: {
          approverId: DESKTOP_APPROVAL_VECTOR.approverId,
          deviceName: "iPhone 16",
          publicKey: PUB,
        },
        expiresAt: 121_000,
      },
    ]);
  });

  it("mac 错 → 不弹窗、不写入，回 invalid；k 不作废，真手机还能重扫", async () => {
    const harness = await startExecutor();
    harness.core.startApproverPairing("node-pub");
    const forged = await pairFrame(harness, DESKTOP_APPROVAL_VECTOR.mac);
    harness.fakeDo.down(forged);
    expect(await resultOf(harness, forged.pairingId)).toBe("invalid");
    expect(harness.main.approverConfirms).toEqual([]);
    expect(harness.core.mirror().approvers).toEqual([]);

    const real = await pairFrame(harness);
    harness.fakeDo.down(real);
    expect(await resultOf(harness, real.pairingId)).toBe("added");
  });

  it("mac 对但 main 没收到硬件点击 → 回 denied，执行器不写入（镜像里没有）", async () => {
    const harness = await startExecutor();
    harness.main.approverVerdict = "denied";
    harness.core.startApproverPairing("node-pub");
    const frame = await pairFrame(harness);
    harness.fakeDo.down(frame);
    expect(await resultOf(harness, frame.pairingId)).toBe("denied");
    expect(harness.main.approverConfirms).toHaveLength(1);
    expect(harness.core.mirror().approvers).toEqual([]);
  });

  it("二维码过期 → expired，不弹窗；没开过二维码同样 expired", async () => {
    let clock = 1_000;
    const harness = await startExecutor({ now: () => clock });
    const never = await pairFrame(harness);
    harness.fakeDo.down(never);
    expect(await resultOf(harness, never.pairingId)).toBe("expired");

    harness.core.startApproverPairing("node-pub");
    clock += 120_000;
    const late = await pairFrame(harness);
    harness.fakeDo.down(late);
    expect(await resultOf(harness, late.pairingId)).toBe("expired");
    expect(harness.main.approverConfirms).toEqual([]);
  });

  it("同一张二维码只能用一次：第二次回传 expired", async () => {
    const harness = await startExecutor();
    harness.core.startApproverPairing("node-pub");
    const first = await pairFrame(harness);
    harness.fakeDo.down(first);
    expect(await resultOf(harness, first.pairingId)).toBe("added");
    const replay = await pairFrame(harness);
    harness.fakeDo.down(replay);
    expect(await resultOf(harness, replay.pairingId)).toBe("expired");
    expect(harness.main.approverConfirms).toHaveLength(1);
  });

  it("公钥不是 P-256 → invalid", async () => {
    const harness = await startExecutor();
    harness.core.startApproverPairing("node-pub");
    const frame = {
      ...(await pairFrame(harness)),
      approverPubKey: DESKTOP_APPROVAL_VECTOR.nodePubKey,
    };
    harness.fakeDo.down(frame);
    expect(await resultOf(harness, frame.pairingId)).toBe("invalid");
  });
});

/** 确认路由的手动时钟：`advance` 把到期的定时器按序跑掉（网络照走真时间）。 */
class ManualClock {
  t = Date.now();
  private readonly tasks: { at: number; run: () => void; live: boolean }[] = [];
  readonly now = () => this.t;
  readonly schedule = (run: () => void, delayMs: number) => {
    const task = { at: this.t + delayMs, run, live: true };
    this.tasks.push(task);
    return () => {
      task.live = false;
    };
  };
  advance(ms: number): void {
    this.t += ms;
    for (const task of [...this.tasks].sort((a, b) => a.at - b.at)) {
      if (!task.live || task.at > this.t) continue;
      task.live = false;
      task.run();
    }
  }
}

describe("手机批准：确认路由与五项校验（SIGLA-2253，规格 §4.2 / §4.4）", () => {
  const V = DESKTOP_APPROVAL_VECTOR;
  const PHONE: LocalApprover = {
    approverId: V.approverId,
    deviceName: "Pixel 9",
    publicKey: V.approverPubKey,
  };
  const WITH_PHONE: LocalAuthorization = { enabled: true, trusted: false, approvers: [PHONE] };

  async function startWithPhone(authorization: LocalAuthorization = WITH_PHONE) {
    const clock = new ManualClock();
    const harness = await startExecutor({
      authorization,
      now: clock.now,
      schedule: clock.schedule,
    });
    return { harness, clock };
  }

  /** 用测试向量的私钥签一次批准（同手机签名器的线格式：原始 r ‖ s 的 base64url）。 */
  async function sign(input: {
    requestId: string;
    nodeId: string;
    actionHash: string;
    decision: "allow_once" | "deny";
    ts: number;
  }): Promise<string> {
    const key = await crypto.subtle.importKey(
      "jwk",
      V.privateKeyJwk,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign"],
    );
    const signature = await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      desktopApprovalMessage(input),
    );
    return bytesToBase64Url(new Uint8Array(signature));
  }

  async function approvalRequest(harness: Harness, actionId: string) {
    return harness.fakeDo.waitUp(
      (up): up is Extract<DesktopNodeUpFrame, { type: "approval_request" }> =>
        up.type === "approval_request" && up.actionId === actionId,
    );
  }

  async function approval(
    harness: Harness,
    clock: ManualClock,
    frame: Extract<DesktopNodeDownFrame, { type: "dispatch" }>,
    requestId: string,
    overrides: {
      approverId?: string;
      signedHash?: string;
      sentHash?: string;
      ts?: number;
      decision?: "allow_once" | "deny";
      signedRequestId?: string;
    } = {},
  ): Promise<Extract<DesktopNodeDownFrame, { type: "approval" }>> {
    const actionHash = frame.action["actionHash"] as string;
    const ts = overrides.ts ?? clock.now();
    const decision = overrides.decision ?? "allow_once";
    return {
      type: "approval",
      actionId: frame.actionId,
      requestId,
      approverId: overrides.approverId ?? PHONE.approverId,
      actionHash: overrides.sentHash ?? overrides.signedHash ?? actionHash,
      decision,
      ts,
      signature: await sign({
        requestId: overrides.signedRequestId ?? requestId,
        nodeId: harness.fakeDo.nodeId,
        actionHash: overrides.signedHash ?? actionHash,
        decision,
        ts,
      }),
    };
  }

  function incidents(harness: Harness): string[] {
    return harness.fakeDo.up.flatMap((up) =>
      up.type === "telemetry"
        ? up.signals.flatMap((signal) =>
            signal.category === "incident" ? [`${signal.code}:${signal.reason ?? ""}`] : [],
          )
        : [],
    );
  }

  it("推手机的批准内容带用户原话摘要（SIGLA-2266，手机批准卡「你的请求」）", async () => {
    const { harness } = await startWithPhone();
    const frame = await dispatchFrame(harness);
    harness.fakeDo.down({
      ...frame,
      context: { botName: "Scout", tainted: true, userIntent: "Read my funding notes" },
    });
    await waitFor(() => harness.main.confirms.length === 1);
    harness.main.decide("locked");
    const request = await approvalRequest(harness, frame.actionId);
    expect(request.content.userIntent).toBe("Read my funding notes");
  });

  it("锁屏：不等 20 s，直接推手机；手机允许 → 已允许（手机，带 approverId）→ 执行，审计记 phone", async () => {
    const { harness, clock } = await startWithPhone();
    const frame = await dispatchFrame(harness);
    harness.fakeDo.down(frame);
    await waitFor(() => harness.main.confirms.length === 1);
    harness.main.decide("locked");

    const request = await approvalRequest(harness, frame.actionId);
    expect(request.content).toEqual({
      botName: "Scout",
      category: "browser",
      fields: [{ kind: "url", value: SNAPSHOT.url }],
      tainted: true,
      background: false,
    });
    expect(request.content).not.toHaveProperty("userIntent");
    expect(Date.parse(request.expiresAt)).toBe(harness.main.confirms[0]?.expiresAt);
    expect(harness.relay.reads).toEqual([]);

    harness.fakeDo.down(await approval(harness, clock, frame, request.requestId));
    await harness.fakeDo.waitUp(isType("result"));
    expect(statusesOf(harness.fakeDo, frame.actionId)).toEqual(["pending", "allowed:phone"]);
    expect(
      harness.fakeDo.up.find((up) => up.type === "confirmation_status" && up.state === "allowed"),
    ).toMatchObject({ approverId: PHONE.approverId });
    expect(harness.relay.reads).toHaveLength(1);
    expect(harness.main.audits.at(-1)).toMatchObject({ outcome: "ok", side: "phone" });
    expect(incidents(harness)).toEqual([]);
  });

  it("未锁：先弹电脑，20 s 没人点才推手机；手机先到 → 关掉电脑上的窗", async () => {
    const { harness, clock } = await startWithPhone();
    const frame = await dispatchFrame(harness);
    harness.fakeDo.down(frame);
    await waitFor(() => harness.main.confirms.length === 1);

    clock.advance(19_999);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(harness.fakeDo.up.some((up) => up.type === "approval_request")).toBe(false);
    clock.advance(1);
    const request = await approvalRequest(harness, frame.actionId);
    expect(request.requestId).toBe(harness.main.confirms[0]?.requestId);

    harness.fakeDo.down(await approval(harness, clock, frame, request.requestId));
    await harness.fakeDo.waitUp(isType("result"));
    expect(harness.main.cancelled).toEqual([request.requestId]);
    expect(statusesOf(harness.fakeDo, frame.actionId)).toEqual(["pending", "allowed:phone"]);
  });

  it("竞速：电脑先允许，之后到的手机拒绝不算（也不算事故）", async () => {
    const { harness, clock } = await startWithPhone();
    const frame = await dispatchFrame(harness);
    harness.fakeDo.down(frame);
    await waitFor(() => harness.main.confirms.length === 1);
    clock.advance(20_000);
    const request = await approvalRequest(harness, frame.actionId);
    harness.main.decide("allowed_once");
    await harness.fakeDo.waitUp(isType("result"));
    harness.fakeDo.down(
      await approval(harness, clock, frame, request.requestId, { decision: "deny" }),
    );
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(statusesOf(harness.fakeDo, frame.actionId)).toEqual(["pending", "allowed:desktop"]);
    expect(incidents(harness)).toEqual([]);
  });

  it("手机拒绝：已拒绝（手机），不执行", async () => {
    const { harness, clock } = await startWithPhone();
    const frame = await dispatchFrame(harness);
    harness.fakeDo.down(frame);
    await waitFor(() => harness.main.confirms.length === 1);
    harness.main.decide("locked");
    const request = await approvalRequest(harness, frame.actionId);
    harness.fakeDo.down(
      await approval(harness, clock, frame, request.requestId, { decision: "deny" }),
    );
    await waitFor(() => statusesOf(harness.fakeDo, frame.actionId).length === 2);
    expect(statusesOf(harness.fakeDo, frame.actionId)).toEqual(["pending", "denied:phone"]);
    expect(harness.relay.reads).toEqual([]);
  });

  it.each([
    ["公钥不在列表", "approver_unknown", { approverId: "someone-else" }],
    ["签名无效（签的是别的 requestId）", "signature_invalid", { signedRequestId: "forged" }],
    ["actionHash 不是即将执行的动作", "action_mismatch", { signedHash: "other-hash" }],
    ["ts 超出 ±120 s", "stale", { ts: -121_000 }],
  ] as const)(
    "五项校验：%s → 不执行、发事故（%s），继续等；之后合法批准照常生效",
    async (_name, reason, bad) => {
      const { harness, clock } = await startWithPhone();
      const frame = await dispatchFrame(harness);
      harness.fakeDo.down(frame);
      await waitFor(() => harness.main.confirms.length === 1);
      harness.main.decide("locked");
      const request = await approvalRequest(harness, frame.actionId);
      const overrides = "ts" in bad ? { ts: clock.now() + bad.ts } : bad;
      harness.fakeDo.down(await approval(harness, clock, frame, request.requestId, overrides));

      await waitFor(() => incidents(harness).length === 1);
      expect(incidents(harness)).toEqual([`approval_signature_invalid:${reason}`]);
      expect(harness.relay.reads).toEqual([]);
      expect(statusesOf(harness.fakeDo, frame.actionId)).toEqual(["pending"]);
      expect(harness.main.audits.at(-1)).toMatchObject({
        outcome: "approval_signature_invalid",
        side: "phone",
      });
      // 零内容：遥测里没有 URL / 节点名
      expect(
        JSON.stringify(harness.fakeDo.up.filter((up) => up.type === "telemetry")),
      ).not.toContain("example.com");

      harness.fakeDo.down(await approval(harness, clock, frame, request.requestId));
      await harness.fakeDo.waitUp(isType("result"));
      expect(statusesOf(harness.fakeDo, frame.actionId)).toEqual(["pending", "allowed:phone"]);
    },
  );

  it("五项校验：requestId 用过（拿上一次的批准重放到下一个动作）→ 不执行、发事故", async () => {
    const { harness, clock } = await startWithPhone();
    const first = await dispatchFrame(harness);
    harness.fakeDo.down(first);
    await waitFor(() => harness.main.confirms.length === 1);
    harness.main.decide("locked");
    const firstRequest = await approvalRequest(harness, first.actionId);
    harness.fakeDo.down(await approval(harness, clock, first, firstRequest.requestId));
    await harness.fakeDo.waitUp(isType("result"));

    const second = await dispatchFrame(harness);
    harness.fakeDo.down(second);
    await waitFor(() => harness.main.confirms.length === 2);
    harness.main.decide("locked");
    await approvalRequest(harness, second.actionId);
    // 同一个 requestId（签名本身合法），换到第二个动作上。
    harness.fakeDo.down(await approval(harness, clock, second, firstRequest.requestId));
    await waitFor(() => incidents(harness).length === 1);
    expect(incidents(harness)).toEqual(["approval_signature_invalid:request_reused"]);
    expect(harness.relay.reads).toHaveLength(1);
  });

  it("推了手机没人批：5 分钟到期 → 超时，关掉电脑上的窗", async () => {
    const { harness, clock } = await startWithPhone();
    const frame = await dispatchFrame(harness);
    harness.fakeDo.down(frame);
    await waitFor(() => harness.main.confirms.length === 1);
    clock.advance(20_000);
    await approvalRequest(harness, frame.actionId);
    clock.advance(5 * 60_000);
    await waitFor(() => statusesOf(harness.fakeDo, frame.actionId).length === 2);
    expect(statusesOf(harness.fakeDo, frame.actionId)).toEqual(["pending", "timeout"]);
    expect(harness.main.cancelled).toHaveLength(1);
  });

  it("锁屏等手机时托盘停止 → stopped，不执行", async () => {
    const { harness } = await startWithPhone();
    const frame = await dispatchFrame(harness);
    harness.fakeDo.down(frame);
    await waitFor(() => harness.main.confirms.length === 1);
    harness.main.decide("locked");
    await approvalRequest(harness, frame.actionId);
    harness.core.stop();
    await waitFor(() => statusesOf(harness.fakeDo, frame.actionId).includes("stopped"));
    expect(harness.relay.reads).toEqual([]);
  });

  it("加固确认窗不可用（读屏 / 远程控制）且有审批手机：当场推手机，不 fail-closed", async () => {
    const { harness, clock } = await startWithPhone();
    const frame = await dispatchFrame(harness);
    harness.fakeDo.down(frame);
    await waitFor(() => harness.main.confirms.length === 1);
    harness.main.decide("unavailable");
    const request = await approvalRequest(harness, frame.actionId);
    harness.fakeDo.down(await approval(harness, clock, frame, request.requestId));
    await harness.fakeDo.waitUp(isType("result"));
    expect(statusesOf(harness.fakeDo, frame.actionId)).toEqual(["pending", "allowed:phone"]);
  });

  it("没有审批手机：20 s 不转推，只在电脑上等", async () => {
    const { harness, clock } = await startWithPhone(UNTRUSTED);
    const frame = await dispatchFrame(harness);
    harness.fakeDo.down(frame);
    await waitFor(() => harness.main.confirms.length === 1);
    clock.advance(60_000);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(harness.fakeDo.up.some((up) => up.type === "approval_request")).toBe(false);
    expect(statusesOf(harness.fakeDo, frame.actionId)).toEqual(["pending"]);
  });

  describe("Routine 来源（SIGLA-2259，规格 §6 / ADR-0267 §2 / ADR-0274 §9）", () => {
    /** Routine 下发的动作：带了 `source: "routine"`（DO 按 Run 来源填）。 */
    const routineFrame = async (harness: Harness) => ({
      ...(await dispatchFrame(harness)),
      source: "routine" as const,
    });

    it("没审批手机：不弹电脑上的窗、直接回 user_away，不执行", async () => {
      const { harness } = await startWithPhone(UNTRUSTED);
      const frame = await routineFrame(harness);
      harness.fakeDo.down(frame);

      await waitFor(() => statusesOf(harness.fakeDo, frame.actionId).length === 2);
      expect(statusesOf(harness.fakeDo, frame.actionId)).toEqual(["pending", "user_away"]);
      // Routine 没人在电脑前：确认窗根本不该弹（也就没有 20 s 转推）
      expect(harness.main.confirms).toEqual([]);
      expect(harness.fakeDo.up.some((up) => up.type === "approval_request")).toBe(false);
      expect(harness.relay.reads).toEqual([]);
    });

    it("有审批手机：直接推手机（不弹电脑窗）；5 分钟没人批回 timeout", async () => {
      const { harness, clock } = await startWithPhone();
      const frame = await routineFrame(harness);
      harness.fakeDo.down(frame);

      const request = await approvalRequest(harness, frame.actionId);
      expect(request.requestId).not.toBe("");
      expect(harness.main.confirms).toEqual([]);

      clock.advance(5 * 60_000);
      await waitFor(() => statusesOf(harness.fakeDo, frame.actionId).length === 2);
      expect(statusesOf(harness.fakeDo, frame.actionId)).toEqual(["pending", "timeout"]);
      expect(harness.relay.reads).toEqual([]);
    });

    it("已信任：直接执行，不确认（状态 trusted）", async () => {
      const { harness } = await startWithPhone({
        enabled: true,
        trusted: true,
        approvers: [PHONE],
      });
      const frame = await routineFrame(harness);
      harness.fakeDo.down(frame);

      await harness.fakeDo.waitUp(isType("result"));
      expect(statusesOf(harness.fakeDo, frame.actionId)).toEqual(["trusted"]);
      expect(harness.main.confirms).toEqual([]);
      expect(harness.relay.reads).toHaveLength(1);
    });

    it("不能起后台命令：invalid_input，不弹确认、不起命令", async () => {
      const harness = await startExecutor({ canary: { state: "ok" } });
      sequence += 1;
      const action = runAction({
        command: "claude -p 'fix tests'",
        background: true,
        nodeId: harness.fakeDo.nodeId,
        toolCallId: `tc-routine-bg-${String(sequence)}`,
      });
      const frame = {
        ...(await dispatchActionFrame(harness, action)),
        source: "routine" as const,
      };
      harness.fakeDo.down(frame);

      expect(
        await harness.fakeDo.waitUp(
          (up): up is Extract<DesktopNodeUpFrame, { type: "result" }> =>
            up.type === "result" && up.actionId === frame.actionId,
        ),
      ).toMatchObject({ status: "error", output: { error: "invalid_input" } });
      expect(harness.main.confirms).toEqual([]);
      expect(harness.background.starts).toEqual([]);
    });
  });
});

describe("文件三件：金丝雀、H2 预判先于确认、确认参数区（SIGLA-2254，规格 §5.2 / §5.3）", () => {
  const OK: CanaryVerdict = { state: "ok" };

  async function fileFrame(
    harness: Harness,
    action: ReturnType<typeof writeFileAction>,
  ): Promise<Extract<DesktopNodeDownFrame, { type: "dispatch" }>> {
    return dispatchActionFrame(harness, action);
  }

  const base = (harness: Harness) => {
    sequence += 1;
    return { nodeId: harness.fakeDo.nodeId, toolCallId: `tc-f${String(sequence)}` };
  };

  it("预判按字面命中（~ 展开 + ..）：回 blocked_protected_path，不弹确认、不起沙箱", async () => {
    const harness = await startExecutor({ canary: OK });
    const frame = await fileFrame(
      harness,
      readFileAction({
        path: "~/x/../Library/Application Support/Sigla/agent-keys.json",
        ...base(harness),
      }),
    );
    harness.fakeDo.down(frame);
    const result = await harness.fakeDo.waitUp(isType("result"));
    expect(result).toMatchObject({ status: "error", output: { error: "blocked_protected_path" } });
    expect(harness.main.confirms).toHaveLength(0);
    expect(harness.files.calls).toHaveLength(0);
    expect(harness.main.audits.at(-1)).toMatchObject({
      category: "read_file",
      outcome: "blocked_protected_path",
    });
    // 受保护路径拦截也进遥测（SIGLA-2260）：不带路径。
    const telemetry = await harness.fakeDo.waitUp(
      (frame): frame is TelemetryUp =>
        frame.type === "telemetry" &&
        frame.signals.some((signal) => signal.code === "blocked_protected_path"),
    );
    expect(telemetry.signals).toEqual([
      { category: "block", code: "blocked_protected_path", reason: "file_path" },
    ]);
    expect(JSON.stringify(telemetry)).not.toContain("agent-keys");
  });

  it("预判经 realpath 命中（软链指进 userData）/ 沙箱 EPERM：都在确认之前拦下", async () => {
    const harness = await startExecutor({ canary: OK });
    harness.files.responses["resolve"] = {
      kind: "ok",
      result: {
        path: "/Users/a/Library/Application Support/Sigla/desktop-node.json",
        exists: true,
      },
    };
    harness.fakeDo.down(
      await fileFrame(harness, readFileAction({ path: "/tmp/link", ...base(harness) })),
    );
    expect(await harness.fakeDo.waitUp(isType("result"))).toMatchObject({
      output: { error: "blocked_protected_path" },
    });

    harness.files.responses["resolve"] = {
      kind: "error",
      error: "blocked_protected_path",
      extra: {},
    };
    harness.fakeDo.down(
      await fileFrame(harness, listFilesAction({ dir: "/Applications/Other", ...base(harness) })),
    );
    await harness.fakeDo.waitUp(
      (frame): frame is ResultUp =>
        frame.type === "result" && harness.fakeDo.up.filter(isType("result")).length === 2,
    );
    expect(harness.fakeDo.up.filter(isType("result")).at(-1)).toMatchObject({
      output: { error: "blocked_protected_path" },
    });
    expect(harness.main.confirms).toHaveLength(0);
    expect(harness.files.ops()).toEqual(["resolve", "resolve"]);
  });

  it("已信任也跳不过 H2 预判", async () => {
    const harness = await startExecutor({
      canary: OK,
      authorization: { ...UNTRUSTED, trusted: true },
    });
    harness.fakeDo.down(
      await fileFrame(
        harness,
        writeFileAction({ path: "/Applications/Sigla.app/x", content: "x", ...base(harness) }),
      ),
    );
    expect(await harness.fakeDo.waitUp(isType("result"))).toMatchObject({
      output: { error: "blocked_protected_path" },
    });
    expect(
      statusesOf(harness.fakeDo, harness.fakeDo.up.filter(isType("result"))[0]!.actionId),
    ).toEqual([]);
  });

  it("写：确认窗给路径（realpath）+ 是否覆盖 + 前 2,000 字符；允许后起沙箱写，审计只记路径不记内容", async () => {
    const harness = await startExecutor({ canary: OK });
    const content = `${"a".repeat(2_000)}TAIL-SECRET`;
    const frame = await fileFrame(
      harness,
      writeFileAction({ path: "~/notes.md", content, ...base(harness) }),
    );
    harness.fakeDo.down(frame);
    await waitForConfirm(harness.main);
    const shown = harness.main.confirms[0]!.content;
    expect(shown.category).toBe("files");
    expect(shown.fields).toEqual([
      { kind: "path", value: "/Users/a/notes.md" },
      { kind: "element", value: "Replace the existing file" },
      { kind: "content", value: "a".repeat(2_000) },
    ]);
    harness.main.decide("allowed_once");
    const result = await harness.fakeDo.waitUp(isType("result"));
    expect(result).toMatchObject({
      status: "ok",
      output: { path: "/Users/a/notes.md", sizeBytes: 5, overwrote: true },
    });
    // 执行的是确认窗上那个 realpath（不是模型给的 `~/…` 再解析一遍）
    expect(harness.files.calls.at(-1)).toEqual({
      op: "write",
      request: { path: "/Users/a/notes.md", content },
    });
    expect(harness.files.calls[0]).toEqual({
      op: "resolve",
      request: { path: "~/notes.md", forWrite: true },
    });
    const audit = harness.main.audits.at(-1)!;
    expect(audit).toMatchObject({
      category: "write_file",
      target: "/Users/a/notes.md",
      outcome: "ok",
    });
    expect(JSON.stringify(harness.main.audits)).not.toContain("TAIL-SECRET");
  });

  it("新文件：确认窗写「Create a new file」；路径不存在不提前回码（不经确认不暴露存在与否）", async () => {
    const harness = await startExecutor({ canary: OK });
    harness.files.responses["resolve"] = {
      kind: "ok",
      result: { path: "/Users/a/new.md", exists: false },
    };
    harness.fakeDo.down(
      await fileFrame(
        harness,
        writeFileAction({ path: "~/new.md", content: "x", ...base(harness) }),
      ),
    );
    await waitForConfirm(harness.main);
    expect(harness.main.confirms[0]!.content.fields[1]).toEqual({
      kind: "element",
      value: "Create a new file",
    });
    // 确认的是「新建」：执行时要求目标仍不存在（helper 用 RENAME_EXCL，不静默覆盖）
    harness.main.decide("allowed_once");
    await harness.fakeDo.waitUp(isType("result"));
    expect(harness.files.calls.at(-1)).toEqual({
      op: "write",
      request: { path: "/Users/a/new.md", content: "x", createOnly: true },
    });
    harness.files.responses["resolve"] = { kind: "error", error: "path_not_found", extra: {} };
    harness.fakeDo.down(
      await fileFrame(
        harness,
        readFileAction({ path: "~/gone.md", offset: 3, limit: 10, ...base(harness) }),
      ),
    );
    await waitForConfirm(harness.main, 2);
    expect(harness.main.confirms[1]!.content.fields).toEqual([
      { kind: "path", value: "~/gone.md" },
      { kind: "element", value: "Read lines 3–12" },
    ]);
  });

  it("沙箱里的错误原样上交（path_not_found / file_too_large 带大小）", async () => {
    const harness = await startExecutor({
      canary: OK,
      authorization: { ...UNTRUSTED, trusted: true },
    });
    harness.files.responses["read"] = {
      kind: "error",
      error: "file_too_large",
      extra: { sizeBytes: 11_000_000, limitBytes: 10_485_760 },
    };
    harness.fakeDo.down(
      await fileFrame(harness, readFileAction({ path: "/Users/a/big.log", ...base(harness) })),
    );
    expect(await harness.fakeDo.waitUp(isType("result"))).toMatchObject({
      status: "error",
      output: { error: "file_too_large", sizeBytes: 11_000_000, limitBytes: 10_485_760 },
    });
  });

  it("金丝雀 unavailable：files 回 capability_unavailable（不弹确认）、镜像 files=false、发健康信号；浏览器照常", async () => {
    const harness = await startExecutor({
      canary: { state: "unavailable", reason: "profile_rejected" },
      authorization: { ...UNTRUSTED, trusted: true },
    });
    const telemetry = await harness.fakeDo.waitUp(isType("telemetry"));
    expect(telemetry.signals).toEqual([
      {
        category: "health",
        code: "canary_unavailable",
        reason: "profile_rejected",
        capability: "files",
      },
    ]);
    const mirror =
      harness.fakeDo.up.filter(isType("mirror")).at(-1) ?? harness.fakeDo.up.find(isType("hello"));
    expect(mirror?.mirror.capabilities).toMatchObject({ browser: true, files: false });

    harness.fakeDo.down(await fileFrame(harness, listFilesAction({ dir: "~", ...base(harness) })));
    expect(await harness.fakeDo.waitUp(isType("result"))).toMatchObject({
      output: { error: "capability_unavailable", capability: "files" },
    });
    expect(harness.files.calls).toHaveLength(0);

    harness.fakeDo.down(await dispatchFrame(harness));
    await harness.fakeDo.waitUp(
      (frame): frame is ResultUp => frame.type === "result" && frame.status === "ok",
    );
    expect(harness.relay.reads).toHaveLength(1);
  });

  it("金丝雀 breach：同样停用 files，信号是事故 canary_breach", async () => {
    const harness = await startExecutor({ canary: { state: "breach", reason: "probe_read" } });
    const telemetry = await harness.fakeDo.waitUp(isType("telemetry"));
    expect(telemetry.signals).toEqual([
      { category: "incident", code: "canary_breach", reason: "probe_read", capability: "files" },
    ]);
    harness.fakeDo.down(
      await fileFrame(harness, readFileAction({ path: "/Users/a/x", ...base(harness) })),
    );
    expect(await harness.fakeDo.waitUp(isType("result"))).toMatchObject({
      output: { error: "capability_unavailable", capability: "files" },
    });
  });

  it("金丝雀过了之后沙箱起不来：回 capability_unavailable 并发健康信号 helper_spawn_failed", async () => {
    const harness = await startExecutor({
      canary: OK,
      authorization: { ...UNTRUSTED, trusted: true },
    });
    harness.files.responses["read"] = { kind: "unavailable", reason: "spawn_failed" };
    harness.fakeDo.down(
      await fileFrame(harness, readFileAction({ path: "/Users/a/x", ...base(harness) })),
    );
    expect(await harness.fakeDo.waitUp(isType("result"))).toMatchObject({
      output: { error: "capability_unavailable", capability: "files" },
    });
    const telemetry = await harness.fakeDo.waitUp(isType("telemetry"));
    expect(telemetry.signals).toEqual([
      {
        category: "health",
        code: "helper_spawn_failed",
        reason: "spawn_failed",
        capability: "files",
      },
    ]);
  });

  it("金丝雀通过：镜像 files=true，不发信号", async () => {
    const harness = await startExecutor({ canary: OK });
    harness.core.setAuthorization(UNTRUSTED);
    const mirror = await harness.fakeDo.waitUp(isType("mirror"));
    expect(mirror.mirror.capabilities).toMatchObject({ browser: true, files: true });
    expect(harness.fakeDo.up.some((frame) => frame.type === "telemetry")).toBe(false);
  });

  it("main 侧信号（confirm_input_rejected）→ 立即发一帧拦截遥测", async () => {
    const harness = await startExecutor({ canary: OK });
    harness.core.reportSignal({ category: "block", code: "confirm_input_rejected" });
    const telemetry = await harness.fakeDo.waitUp(isType("telemetry"));
    expect(telemetry.signals).toEqual([{ category: "block", code: "confirm_input_rejected" }]);
  });
});

describe("复制到云电脑（SIGLA-2257，规格 §3.1 / §5.3）", () => {
  const OK: CanaryVerdict = { state: "ok" };
  const base = (harness: Harness) => {
    sequence += 1;
    return { nodeId: harness.fakeDo.nodeId, toolCallId: `tc-copy${String(sequence)}` };
  };
  const bytes = new Uint8Array(DESKTOP_COPY_CHUNK_BYTES + 4).map((_, index) => index % 251);

  it("预判 + 确认窗：「复制到云电脑」；允许后经沙箱 read_bytes 整读，按 512 KiB 分片上行，result 回路径与大小", async () => {
    const harness = await startExecutor({ canary: OK });
    harness.files.responses["read_bytes"] = {
      kind: "ok",
      result: {
        path: "/Users/a/notes.md",
        sizeBytes: bytes.byteLength,
        data: Buffer.from(bytes).toString("base64"),
      },
    };
    const frame = await dispatchActionFrame(
      harness,
      copyToComputerAction({ path: "~/notes.md", ...base(harness) }),
    );
    harness.fakeDo.down(frame);
    await waitForConfirm(harness.main);
    expect(harness.main.confirms[0]!.content).toMatchObject({
      category: "files",
      fields: [
        { kind: "path", value: "/Users/a/notes.md" },
        { kind: "element", value: "Copy this file to the cloud computer" },
      ],
    });
    harness.main.decide("allowed_once");
    const result = await harness.fakeDo.waitUp(isType("result"));
    expect(result).toMatchObject({
      status: "ok",
      output: { path: "/Users/a/notes.md", sizeBytes: bytes.byteLength },
    });
    // 分片按序、首尾相接就是读出来的那一份
    const chunks = harness.fakeDo.up.filter(isType("copy_chunk"));
    expect(chunks.map((chunk) => chunk.index)).toEqual([0, 1]);
    const rebuilt = new Uint8Array(bytes.byteLength);
    let offset = 0;
    for (const chunk of chunks) {
      const part = new Uint8Array(Buffer.from(chunk.data, "base64"));
      rebuilt.set(part, offset);
      offset += part.byteLength;
    }
    expect(Buffer.from(rebuilt).equals(Buffer.from(bytes))).toBe(true);
    expect(harness.files.ops()).toEqual(["resolve", "read_bytes"]);
    expect(harness.files.calls.at(-1)).toEqual({
      op: "read_bytes",
      request: { path: "/Users/a/notes.md" },
    });
    expect(harness.main.audits.at(-1)).toMatchObject({
      category: "copy_to_computer",
      target: "/Users/a/notes.md",
      outcome: "ok",
      side: "desktop",
    });
  });

  it("H2 预判命中：blocked_protected_path，不弹确认、不起沙箱", async () => {
    const harness = await startExecutor({ canary: OK });
    const frame = await dispatchActionFrame(
      harness,
      copyToComputerAction({
        path: "/Applications/Sigla.app/Contents/Resources/app.asar",
        ...base(harness),
      }),
    );
    harness.fakeDo.down(frame);
    expect(await harness.fakeDo.waitUp(isType("result"))).toMatchObject({
      status: "error",
      output: { error: "blocked_protected_path" },
    });
    expect(harness.main.confirms).toHaveLength(0);
    expect(harness.files.calls).toHaveLength(0);
    expect(harness.main.audits.at(-1)).toMatchObject({
      category: "copy_to_computer",
      outcome: "blocked_protected_path",
    });
  });

  it("超限：沙箱回 file_too_large（带大小与上限）原样上交，不发分片", async () => {
    const harness = await startExecutor({
      canary: OK,
      authorization: { ...UNTRUSTED, trusted: true },
    });
    harness.files.responses["read_bytes"] = {
      kind: "error",
      error: "file_too_large",
      extra: { sizeBytes: 30_000_000, limitBytes: 26_214_400 },
    };
    harness.fakeDo.down(
      await dispatchActionFrame(
        harness,
        copyToComputerAction({ path: "/Users/a/raw.bin", ...base(harness) }),
      ),
    );
    expect(await harness.fakeDo.waitUp(isType("result"))).toMatchObject({
      status: "error",
      output: { error: "file_too_large", sizeBytes: 30_000_000, limitBytes: 26_214_400 },
    });
    expect(harness.fakeDo.up.some((frame) => frame.type === "copy_chunk")).toBe(false);
  });

  it("沙箱起不来：capability_unavailable + helper_spawn_failed 健康信号", async () => {
    const harness = await startExecutor({
      canary: OK,
      authorization: { ...UNTRUSTED, trusted: true },
    });
    harness.files.responses["read_bytes"] = { kind: "unavailable", reason: "spawn_failed" };
    harness.fakeDo.down(
      await dispatchActionFrame(
        harness,
        copyToComputerAction({ path: "/Users/a/notes.md", ...base(harness) }),
      ),
    );
    expect(await harness.fakeDo.waitUp(isType("result"))).toMatchObject({
      output: { error: "capability_unavailable", capability: "files" },
    });
    const telemetry = await harness.fakeDo.waitUp(isType("telemetry"));
    expect(telemetry.signals).toEqual([
      {
        category: "health",
        code: "helper_spawn_failed",
        reason: "spawn_failed",
        capability: "files",
      },
    ]);
  });
});

describe("前台命令（SIGLA-2255，规格 §5.4 / §7）", () => {
  const OK: CanaryVerdict = { state: "ok" };

  const runFrame = (
    harness: Harness,
    input: { command: string; cwd?: string; timeoutSec?: number },
  ) => {
    sequence += 1;
    return dispatchActionFrame(
      harness,
      runAction({
        ...input,
        nodeId: harness.fakeDo.nodeId,
        toolCallId: `tc-run-${String(sequence)}`,
      }),
    );
  };

  it("确认窗给完整命令 + cwd；允许后执行并回 { exitCode, output, durationMs, leftoverProcesses }", async () => {
    const harness = await startExecutor({ canary: OK });
    harness.files.responses["resolve"] = {
      kind: "ok",
      result: { path: "/Users/a/code", exists: true },
    };
    harness.fakeDo.down(await runFrame(harness, { command: "git status", cwd: "~/code" }));
    await waitForConfirm(harness.main);
    expect(harness.main.confirms[0]!.content).toMatchObject({
      category: "command",
      fields: [
        { kind: "command", value: "git status" },
        { kind: "cwd", value: "/Users/a/code" },
      ],
    });
    harness.main.decide("allowed_once");
    expect(await harness.fakeDo.waitUp(isType("result"))).toMatchObject({
      status: "ok",
      output: {
        exitCode: 0,
        output: "done\n",
        durationMs: 12,
        truncated: false,
        leftoverProcesses: 0,
      },
    });
    expect(harness.commands.calls[0]!.request).toEqual({
      command: "git status",
      cwd: "/Users/a/code",
      timeoutSec: 120,
    });
    // 审计记完整命令与 cwd，不记输出
    expect(harness.main.audits.at(-1)).toMatchObject({
      category: "run",
      target: "/Users/a/code",
      command: "git status",
      outcome: "ok",
    });
  });

  it("扩展没连上（Chrome 没开）不影响命令：不回落 browser_unavailable", async () => {
    const harness = await startExecutor({
      canary: OK,
      authorization: { ...UNTRUSTED, trusted: true },
    });
    harness.relay.isConnected = false;
    harness.fakeDo.down(await runFrame(harness, { command: "echo hi" }));
    expect(await harness.fakeDo.waitUp(isType("result"))).toMatchObject({
      status: "ok",
      output: { exitCode: 0, output: "done\n" },
    });
    expect(harness.commands.calls).toHaveLength(1);
  });

  it("串行队列：第一条没跑完，第二条不下发到沙箱", async () => {
    const harness = await startExecutor({
      canary: OK,
      authorization: { ...UNTRUSTED, trusted: true },
    });
    harness.commands.holdRuns = true;
    const first = await runFrame(harness, { command: "one" });
    const second = await runFrame(harness, { command: "two" });
    harness.fakeDo.down(first);
    await waitFor(() => harness.commands.calls.length === 1);
    harness.fakeDo.down(second);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(harness.commands.calls).toHaveLength(1);
    harness.commands.release();
    await waitFor(() => harness.commands.calls.length === 2);
    harness.commands.release();
    await waitFor(() => harness.fakeDo.up.filter(isType("result")).length === 2);
  });

  it("停止：abort 信号交给沙箱整组回收，回 desktop_stopped 附已产生的输出", async () => {
    const harness = await startExecutor({
      canary: OK,
      authorization: { ...UNTRUSTED, trusted: true },
    });
    harness.commands.holdRuns = true;
    const frame = await runFrame(harness, { command: "sleep 999" });
    harness.fakeDo.down(frame);
    await waitFor(() => harness.commands.calls.length === 1);
    harness.core.stop();
    expect(harness.commands.calls[0]!.signal.aborted).toBe(true);
    harness.commands.release({
      kind: "stopped",
      exitCode: 137,
      output: "partial\n",
      durationMs: 1_000,
      truncated: false,
      leftoverProcesses: 0,
    });
    expect(await harness.fakeDo.waitUp(isType("result"))).toMatchObject({
      status: "error",
      output: {
        error: "desktop_stopped",
        command: "sleep 999",
        result: { exitCode: 137, output: "partial\n" },
      },
    });
  });

  it("Run 取消（DO 下发 cancel）：同样 abort 并整组回收", async () => {
    const harness = await startExecutor({
      canary: OK,
      authorization: { ...UNTRUSTED, trusted: true },
    });
    harness.commands.holdRuns = true;
    const frame = await runFrame(harness, { command: "sleep 999" });
    harness.fakeDo.down(frame);
    await waitFor(() => harness.commands.calls.length === 1);
    harness.fakeDo.down({ type: "cancel", actionId: frame.actionId });
    await waitFor(() => harness.commands.calls[0]!.signal.aborted);
    harness.commands.release({
      kind: "stopped",
      exitCode: 137,
      output: "",
      durationMs: 10,
      truncated: false,
      leftoverProcesses: 0,
    });
    await waitFor(() => harness.fakeDo.up.some(isType("result")));
    expect(harness.fakeDo.up.filter(isType("result")).at(-1)).toMatchObject({
      output: { error: "desktop_stopped" },
    });
  });

  it("超时：回 command_timeout，带已产生的输出（命令 / cwd / result）", async () => {
    const harness = await startExecutor({
      canary: OK,
      authorization: { ...UNTRUSTED, trusted: true },
    });
    harness.files.responses["resolve"] = { kind: "ok", result: { path: "/Users/a", exists: true } };
    harness.commands.result = {
      kind: "timeout",
      exitCode: 143,
      output: "still going\n",
      durationMs: 600_000,
      truncated: false,
      leftoverProcesses: 0,
    };
    harness.fakeDo.down(await runFrame(harness, { command: "long", timeoutSec: 600 }));
    expect(await harness.fakeDo.waitUp(isType("result"))).toMatchObject({
      status: "error",
      output: {
        error: "command_timeout",
        command: "long",
        cwd: "/Users/a",
        result: { output: "still going\n", durationMs: 600_000 },
      },
    });
    expect(harness.commands.calls[0]!.request.timeoutSec).toBe(600);
  });

  it("金丝雀失败：shell 一并停用（capability_unavailable / 镜像 shell=false）", async () => {
    const harness = await startExecutor({
      canary: { state: "unavailable", reason: "profile_rejected" },
      authorization: { ...UNTRUSTED, trusted: true },
    });
    harness.core.setAuthorization(UNTRUSTED);
    const mirror = await harness.fakeDo.waitUp(isType("mirror"));
    expect(mirror.mirror.capabilities).toMatchObject({ browser: true, files: false, shell: false });
    harness.fakeDo.down(await runFrame(harness, { command: "ls" }));
    expect(await harness.fakeDo.waitUp(isType("result"))).toMatchObject({
      output: { error: "capability_unavailable", capability: "shell" },
    });
    expect(harness.commands.calls).toHaveLength(0);
  });

  it("cwd 命中 H2（~ 展开 + ..）：blocked_protected_path，不弹确认、不起进程", async () => {
    const harness = await startExecutor({ canary: OK });
    harness.fakeDo.down(
      await runFrame(harness, {
        command: "ls",
        cwd: "~/x/../Library/Application Support/Sigla",
      }),
    );
    expect(await harness.fakeDo.waitUp(isType("result"))).toMatchObject({
      output: { error: "blocked_protected_path" },
    });
    expect(harness.main.confirms).toHaveLength(0);
    expect(harness.commands.calls).toHaveLength(0);
  });

  it("cwd 不存在：path_not_found，不弹确认", async () => {
    const harness = await startExecutor({ canary: OK });
    harness.files.responses["resolve"] = { kind: "error", error: "path_not_found", extra: {} };
    harness.fakeDo.down(await runFrame(harness, { command: "ls", cwd: "~/gone" }));
    expect(await harness.fakeDo.waitUp(isType("result"))).toMatchObject({
      output: { error: "path_not_found" },
    });
    expect(harness.main.confirms).toHaveLength(0);
    expect(harness.commands.calls).toHaveLength(0);
  });
});

type ResultUp = Extract<DesktopNodeUpFrame, { type: "result" }>;
type TelemetryUp = Extract<DesktopNodeUpFrame, { type: "telemetry" }>;

async function waitForConfirm(main: FakeMain, count = 1): Promise<void> {
  for (let waited = 0; main.confirms.length < count; waited += 5) {
    if (waited > 2_000) throw new Error("confirm never shown");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe("后台命令（SIGLA-2256，规格 §5.4.1，ADR-0277）", () => {
  const OK: CanaryVerdict = { state: "ok" };
  const TRUSTED: LocalAuthorization = { ...UNTRUSTED, trusted: true };

  /** 下发帧带 `botId`（DO 按发起它的 bot 填，归属的依据）。 */
  const withBot = async (
    harness: Harness,
    action: DesktopAction,
    botId: string | null = "bot-1",
  ): Promise<Extract<DesktopNodeDownFrame, { type: "dispatch" }>> => {
    const frame = await dispatchActionFrame(harness, action);
    return botId === null ? frame : { ...frame, botId };
  };
  const backgroundRun = (harness: Harness, command = "claude -p 'fix tests'") => {
    sequence += 1;
    return runAction({
      command,
      background: true,
      nodeId: harness.fakeDo.nodeId,
      toolCallId: `tc-bg-${String(sequence)}`,
    });
  };
  const resultOf = async (harness: Harness, actionId: string) =>
    harness.fakeDo.waitUp(
      (frame): frame is Extract<DesktopNodeUpFrame, { type: "result" }> =>
        frame.type === "result" && frame.actionId === actionId,
    );

  it("启动：确认窗标「后台运行」、放行后立即回 { commandId, startedAt }，归属记在下发帧的 botId 上；不占前台串行队列", async () => {
    const harness = await startExecutor({ canary: OK });
    harness.files.responses["resolve"] = { kind: "ok", result: { path: "/Users/a", exists: true } };
    const frame = await withBot(harness, backgroundRun(harness));
    harness.fakeDo.down(frame);
    await waitForConfirm(harness.main);
    expect(harness.main.confirms[0]!.content).toMatchObject({
      category: "command",
      background: true,
      fields: [
        { kind: "command", value: "claude -p 'fix tests'" },
        { kind: "cwd", value: "/Users/a" },
      ],
    });
    harness.main.decide("allowed_once");
    expect(await resultOf(harness, frame.actionId)).toMatchObject({
      status: "ok",
      output: { commandId: "cmd-1", startedAt: "2026-11-11T00:00:00.000Z" },
    });
    expect(harness.background.starts).toEqual([
      { command: "claude -p 'fix tests'", cwd: "/Users/a", botId: "bot-1" },
    ]);
    expect(harness.commands.calls).toHaveLength(0);
    expect(harness.main.backgroundUpdates.at(-1)?.map((item) => item.commandId)).toEqual(["cmd-1"]);
    expect(harness.main.audits.at(-1)).toMatchObject({
      event: "background",
      commandId: "cmd-1",
      command: "claude -p 'fix tests'",
      outcome: "background_started",
      side: "desktop",
    });
  });

  it("上限：每台在跑满 3 条 → desktop_busy { reason: background_limit }，不弹确认", async () => {
    const harness = await startExecutor({ canary: OK });
    for (let index = 0; index < 3; index += 1)
      await harness.background.start({ command: `job ${String(index)}`, cwd: "/", botId: "bot-1" });
    const frame = await withBot(harness, backgroundRun(harness));
    harness.fakeDo.down(frame);
    expect(await resultOf(harness, frame.actionId)).toMatchObject({
      status: "error",
      output: { error: "desktop_busy", reason: "background_limit" },
    });
    expect(harness.main.confirms).toHaveLength(0);
  });

  it("读 / 停 / 列不确认；只认本 bot 起的，别的 bot 或没带 botId → command_not_found", async () => {
    const harness = await startExecutor({ canary: OK });
    await harness.background.start({ command: "claude -p a", cwd: "/", botId: "bot-1" });
    const node = harness.fakeDo.nodeId;
    const read = await withBot(
      harness,
      commandOutputAction({ commandId: "cmd-1", nodeId: node, toolCallId: "tc-o1" }),
    );
    harness.fakeDo.down(read);
    expect(await resultOf(harness, read.actionId)).toMatchObject({
      status: "ok",
      output: { commandId: "cmd-1", state: "running", output: "tail…", nextCursor: 42 },
    });
    const foreign = await withBot(
      harness,
      commandOutputAction({ commandId: "cmd-1", cursor: 0, nodeId: node, toolCallId: "tc-o2" }),
      "bot-2",
    );
    harness.fakeDo.down(foreign);
    expect(await resultOf(harness, foreign.actionId)).toMatchObject({
      status: "error",
      output: { error: "command_not_found" },
    });
    const anonymous = await withBot(
      harness,
      commandListAction({ nodeId: node, toolCallId: "tc-l0" }),
      null,
    );
    harness.fakeDo.down(anonymous);
    expect(await resultOf(harness, anonymous.actionId)).toMatchObject({
      status: "error",
      output: { error: "command_not_found" },
    });
    const list = await withBot(
      harness,
      commandListAction({ nodeId: node, toolCallId: "tc-l1" }),
      "bot-2",
    );
    harness.fakeDo.down(list);
    expect(await resultOf(harness, list.actionId)).toMatchObject({
      status: "ok",
      output: { commands: [] },
    });
    const stopForeign = await withBot(
      harness,
      commandStopAction({ commandId: "cmd-1", nodeId: node, toolCallId: "tc-s0" }),
      "bot-2",
    );
    harness.fakeDo.down(stopForeign);
    expect(await resultOf(harness, stopForeign.actionId)).toMatchObject({
      status: "error",
      output: { error: "command_not_found" },
    });
    const stop = await withBot(
      harness,
      commandStopAction({ commandId: "cmd-1", nodeId: node, toolCallId: "tc-s1" }),
    );
    harness.fakeDo.down(stop);
    expect(await resultOf(harness, stop.actionId)).toMatchObject({
      status: "ok",
      output: { commandId: "cmd-1", state: "killed", killedReason: "stopped" },
    });
    expect(harness.main.confirms).toHaveLength(0);
    expect(harness.background.stops.at(-1)).toEqual({
      commandId: "cmd-1",
      by: "bot",
      botId: "bot-1",
    });
  });

  it("终态交 DO：command_finished 带 killedReason；离线时攒着、重连 hello 后补交，DO 回执后不再补交（只交一次）", async () => {
    const harness = await startExecutor({ canary: OK });
    await harness.background.start({ command: "sleep 9", cwd: "/", botId: "bot-1" });
    harness.background.end({
      commandId: "cmd-1",
      state: "exited",
      exitCode: 0,
      killedReason: null,
      endedAt: "2026-11-11T01:00:00.000Z",
    });
    expect(
      await harness.fakeDo.waitUp(
        (frame): frame is Extract<DesktopNodeUpFrame, { type: "command_finished" }> =>
          frame.type === "command_finished" && frame.commandId === "cmd-1",
      ),
    ).toEqual({
      type: "command_finished",
      commandId: "cmd-1",
      state: "exited",
      exitCode: 0,
      endedAt: "2026-11-11T01:00:00.000Z",
      command: {
        commandId: "cmd-1",
        botId: "bot-1",
        summary: "sleep 9",
        startedAt: "2026-11-11T00:00:00.000Z",
      },
    });
    // 断线期间又结束一条：重连后随 hello 补交（cmd-1 没回执，也一起补）。
    await harness.background.start({ command: "sleep 10", cwd: "/", botId: "bot-1" });
    harness.fakeDo.drop();
    harness.background.end({
      commandId: "cmd-2",
      state: "killed",
      exitCode: null,
      killedReason: "max_duration",
      endedAt: "2026-11-11T07:00:00.000Z",
    });
    const before = harness.fakeDo.up.length;
    await harness.fakeDo.waitConnections(1);
    await waitFor(() =>
      harness.fakeDo.up
        .slice(before)
        .some((frame) => frame.type === "command_finished" && frame.commandId === "cmd-2"),
    );
    expect(
      harness.fakeDo.up
        .slice(before)
        .filter((frame) => frame.type === "command_finished")
        .map((frame) =>
          frame.type === "command_finished"
            ? `${frame.commandId}:${frame.killedReason ?? frame.state}`
            : "",
        ),
    ).toEqual(["cmd-1:exited", "cmd-2:max_duration"]);
    // DO 回执两条：本机删掉待补交；再断线重连不再发。
    harness.fakeDo.down({ type: "command_finished_ack", commandId: "cmd-1" });
    harness.fakeDo.down({ type: "command_finished_ack", commandId: "cmd-2" });
    await waitFor(() => harness.background.pending.length === 0);
    const afterAck = harness.fakeDo.up.length;
    harness.fakeDo.drop();
    await harness.fakeDo.waitConnections(1);
    await harness.fakeDo.waitUp(isType("hello"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(
      harness.fakeDo.up.slice(afterAck).filter((frame) => frame.type === "command_finished"),
    ).toEqual([]);
  });

  it("生命周期：关开关回收（disabled）、运维帧回收（desktop_unavailable / capability_disabled）、三端停一条（remote）；托盘停止 / 关信任 / Run 结束都不碰", async () => {
    const harness = await startExecutor({ canary: OK, authorization: TRUSTED });
    await harness.background.start({ command: "a", cwd: "/", botId: "bot-1" });
    harness.core.stop();
    harness.fakeDo.down({ type: "trust_off" });
    harness.fakeDo.down({ type: "run_finished", runId: "run-1" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(harness.background.stops).toEqual([]);
    expect(harness.background.stopAlls).toEqual([]);

    harness.fakeDo.down({ type: "command_stop", commandId: "cmd-1" });
    await waitFor(() => harness.background.stops.length === 1);
    expect(harness.background.stops[0]).toEqual({ commandId: "cmd-1", by: "remote", botId: null });

    harness.fakeDo.down({ type: "commands_stop_all", reason: "capability_disabled" });
    harness.fakeDo.down({ type: "commands_stop_all", reason: "desktop_unavailable" });
    await waitFor(() => harness.background.stopAlls.length === 2);
    harness.core.setAuthorization({ ...TRUSTED, enabled: false });
    await waitFor(() => harness.background.stopAlls.length === 3);
    expect(harness.background.stopAlls).toEqual([
      "capability_disabled",
      "desktop_unavailable",
      "disabled",
    ]);
  });

  it("托盘停一条 / 停全部：收紧、不看归属，审计记由电脑发起", async () => {
    const harness = await startExecutor({ canary: OK });
    await harness.background.start({ command: "a", cwd: "/", botId: "bot-1" });
    await harness.background.start({ command: "b", cwd: "/", botId: "bot-2" });
    harness.core.stopBackground(null);
    await waitFor(() => harness.background.stops.length === 2);
    expect(harness.background.stops.map((item) => `${item.commandId}:${item.by}`)).toEqual([
      "cmd-1:desktop",
      "cmd-2:desktop",
    ]);
    expect(harness.main.audits.at(-1)).toMatchObject({
      event: "background",
      outcome: "background_stop_requested",
      side: "desktop",
    });
  });

  it("金丝雀没过：读 / 列回 capability_unavailable { shell }；启动也不弹确认", async () => {
    const harness = await startExecutor({
      canary: { state: "unavailable", reason: "launcher_missing" },
    });
    const node = harness.fakeDo.nodeId;
    const list = await withBot(harness, commandListAction({ nodeId: node, toolCallId: "tc-cl" }));
    harness.fakeDo.down(list);
    expect(await resultOf(harness, list.actionId)).toMatchObject({
      status: "error",
      output: { error: "capability_unavailable", capability: "shell" },
    });
    const start = await withBot(harness, backgroundRun(harness));
    harness.fakeDo.down(start);
    expect(await resultOf(harness, start.actionId)).toMatchObject({
      status: "error",
      output: { error: "capability_unavailable", capability: "shell" },
    });
    expect(harness.main.confirms).toHaveLength(0);
  });
});
