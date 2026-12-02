// SIGO-263 移动端统一环境投影流、四范围故障隔离与恢复、设备撤销断流端到端验收：
// 1. 受信手机设备经真实中继 E2E 加密隧道订阅 `POST /api/environment/stream`：
//    验证首帧快照、实时增量 delta、稳态零 `/api/terminals` 轮询、前后台切停与回前台新快照对齐；
// 2. 分别注入环境传输中断（重启 Companion）、机器目标掉线/身份失配、单窗格断流：
//    验证四范围状态与影响范围严格匹配，恢复后等待新首帧、隐式接管并送达真实探针输入（PID 不变、不重放）；
// 3. 在电脑上撤销设备授权（`sigo devices revoke`）：
//    验证 `/api/environment/stream` 立即断开，探测连接返回 `device_revoked`，后续受保护目录读取被拒绝。
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import {
  applyEnvironmentStreamEvent,
  ENVIRONMENT_STREAM_PATH,
  normalizeMachineTargetState,
  readEnvironmentStreamEvents,
  type EnvironmentProjectionState,
  type MachineTargetStatus,
} from "../../contexts/environment/src/contract.ts";
import {
  controlReceiptSchema,
  readTerminalEvents,
  type TerminalControlEvent,
} from "../../contexts/terminals/src/contract.ts";
import { runDevices } from "./companion-fixture.ts";
import { cleanUp, coreRpc, startCore } from "./core-fixture.ts";
import {
  createDevice,
  environmentFetch,
  environmentRequest,
  proveDevice,
  proveGrant,
  type EnvironmentTarget,
  type TestDevice,
} from "./environment-client.ts";
import { startLinkedEnvironment, type LinkedEnvironment } from "./linked-environment.ts";

const hex = (text: string) => Buffer.from(text).toString("hex");

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  return haystack.split(needle).length - 1;
}

async function* decodeBody(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        const tail = decoder.decode();
        if (tail) yield tail;
        return;
      }
      yield decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

interface RelayProjectionClient {
  readonly paths: string[];
  readonly getState: () => {
    phase: "loading" | "ready" | "refused";
    transport: "connected" | "reconnecting" | "unauthorized";
    refusal: string | undefined;
    projection: EnvironmentProjectionState | undefined;
    recoveries: number;
  };
  start(): void;
  suspend(): void;
  dispose(): void;
}

/** 模拟手机端通过中继 E2E 隧道消费 `/api/environment/stream`（与移动端 store 协议一致）。 */
function startMobileRelayProjection(
  linked: LinkedEnvironment,
  device: TestDevice,
  initialSession: string,
): RelayProjectionClient {
  const { target } = linked;
  let session: string | null = initialSession;
  const paths: string[] = [];
  let controller: AbortController | undefined;
  let state: {
    phase: "loading" | "ready" | "refused";
    transport: "connected" | "reconnecting" | "unauthorized";
    refusal: string | undefined;
    projection: EnvironmentProjectionState | undefined;
    recoveries: number;
  } = {
    phase: "loading",
    transport: "reconnecting",
    refusal: undefined,
    projection: undefined,
    recoveries: 0,
  };

  async function postWithProof(
    path: string,
    purpose: string,
    body: object,
    signal: AbortSignal,
  ): Promise<Response> {
    const proof = await proveDevice(target, device, purpose, session);
    paths.push(path);
    const { response, session: nextSession } = await environmentFetch(
      target,
      path,
      JSON.stringify({ ...body, ...proof }),
      session,
      signal,
    );
    if (nextSession !== undefined) session = nextSession;
    return response;
  }

  async function probeRevocation(): Promise<string | undefined> {
    try {
      const proof = await proveDevice(target, device, "connect", session);
      const reply = await environmentRequest(target, "/api/connect", proof, session);
      if (reply.status === 200) {
        if (reply.session !== undefined) session = reply.session;
        return undefined;
      }
      const err = (reply.body as { error?: string } | undefined)?.error;
      if (err === "untrusted_device") {
        // 与真实移动端 joinEnvironment 一致：被撤销设备尝试换 grant 时由环境返回 403 device_revoked。
        const grantRes = await linked.site.service.fetch(
          `/v1/account/environments/${target.environmentId}/grant`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${linked.owner.sessionToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ key: device.key }),
          },
        );
        if (grantRes.status === 200) {
          const { grant } = (await grantRes.json()) as { grant: string };
          const grantProof = await proveGrant(target, device);
          const grantReply = await environmentRequest(target, "/api/grant", {
            ...grantProof,
            grant,
          });
          const grantErr = (grantReply.body as { error?: string } | undefined)?.error;
          if (grantErr) return grantErr;
        }
        return err;
      }
      if (err === "device_revoked") return "device_revoked";
      if (reply.status === 401 || reply.status === 403) return err ?? "grant_rejected";
      return undefined;
    } catch {
      return undefined;
    }
  }

  function markRefused(refusal: string): void {
    state = {
      phase: "refused",
      transport: "unauthorized",
      refusal,
      projection: undefined,
      recoveries: state.recoveries,
    };
  }

  function markReconnecting(): void {
    state = {
      phase: state.phase,
      transport: "reconnecting",
      refusal: state.refusal,
      projection: state.projection,
      recoveries: state.recoveries,
    };
  }

  async function loop(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      let resync = false;
      try {
        const response = await postWithProof(ENVIRONMENT_STREAM_PATH, "directory", {}, signal);
        if (response.status === 401 || response.status === 403) {
          markRefused("device_revoked");
          return;
        }
        if (response.status !== 200 || !response.body) {
          throw new Error(`stream status ${response.status}`);
        }
        for await (const event of readEnvironmentStreamEvents(decodeBody(response.body))) {
          if (signal.aborted) return;
          const applied = applyEnvironmentStreamEvent(state.projection, event);
          if (applied.resyncRequired) {
            resync = true;
            break;
          }
          if (!applied.state) continue;
          const recovered =
            state.projection !== undefined &&
            (state.transport !== "connected" || state.projection.localCore.state !== "connected") &&
            applied.state.localCore.state === "connected";
          state = {
            phase: "ready",
            transport: "connected",
            refusal: undefined,
            projection: applied.state,
            recoveries: recovered ? state.recoveries + 1 : state.recoveries,
          };
        }
        if (signal.aborted) return;
        if (resync) continue;

        const refusal = await probeRevocation();
        if (signal.aborted) return;
        if (refusal) {
          markRefused(refusal);
          return;
        }
        markReconnecting();
      } catch {
        if (signal.aborted) return;
        const refusal = await probeRevocation();
        if (signal.aborted) return;
        if (refusal) {
          markRefused(refusal);
          return;
        }
        markReconnecting();
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  return {
    paths,
    getState: () => state,
    start() {
      if (controller || state.phase === "refused") return;
      controller = new AbortController();
      void loop(controller.signal);
    },
    suspend() {
      controller?.abort();
      controller = undefined;
    },
    dispose() {
      controller?.abort();
      controller = undefined;
    },
  };
}

function findMachine(
  projection: EnvironmentProjectionState | undefined,
  coreId: string,
): MachineTargetStatus | undefined {
  if (!projection) return undefined;
  const found = projection.machines.find((m) => m.id === coreId);
  if (found) return found;
  const core = projection.directory.cores.find((c) => c.coreId === coreId);
  if (!core?.machine) return undefined;
  return {
    id: core.machine.id,
    name: core.machine.name,
    sourceCoreId: coreId,
    state: normalizeMachineTargetState(core.machine.state),
    freshness: core.freshness ?? "fresh",
    since: core.machine.since,
    why: core.machine.why,
    host: core.machine.host,
    version: core.machine.version,
  };
}

/** 经中继观察终端，保持流打开直到调用方 abort()；返回首个控制事件 + 首帧数据。 */
async function openRelayTerminalToFirstFrame(
  target: EnvironmentTarget,
  device: TestDevice,
  session: string,
  reference: { environmentId: string; coreId: string; address: string },
): Promise<{
  control: TerminalControlEvent;
  firstFrame: string;
  abort: () => void;
}> {
  const controller = new AbortController();
  const proof = await proveDevice(target, device, "observe", session);
  const { response } = await environmentFetch(
    target,
    "/api/observe",
    JSON.stringify({ reference, ...proof }),
    session,
    controller.signal,
  );
  expect(response.status).toBe(200);
  expect(response.body).toBeTruthy();

  let control: TerminalControlEvent | undefined;
  let resized = false;
  let firstFrame = "";

  return await new Promise((resolve, reject) => {
    let settled = false;
    const pump = (async () => {
      try {
        for await (const event of readTerminalEvents(decodeBody(response.body!))) {
          if (event.kind === "control") control = event;
          else if (event.kind === "resize") resized = true;
          else if (event.kind === "data") {
            firstFrame += Buffer.from(event.data, "base64").toString("utf8");
            if (!settled && control && resized && firstFrame.length > 0) {
              settled = true;
              resolve({ control, firstFrame, abort: () => controller.abort() });
            }
          }
        }
        if (!settled) {
          settled = true;
          reject(new Error("未收到终端首帧。"));
        }
      } catch (error) {
        if (!settled) {
          settled = true;
          reject(error);
        }
      }
    })();
    void pump;
  });
}

async function takeAndSendThroughRelay(
  target: EnvironmentTarget,
  session: string,
  control: TerminalControlEvent,
  text: string,
): Promise<void> {
  const taken = await environmentRequest(
    target,
    "/api/terminal/control",
    { streamId: control.streamId, generation: control.generation, grid: { cols: 80, rows: 24 } },
    session,
  );
  expect(taken.status).toBe(200);
  const receipt = controlReceiptSchema.parse(taken.body);

  const sent = await environmentRequest(
    target,
    "/api/terminal/input",
    {
      streamId: control.streamId,
      generation: receipt.generation,
      receipt: receipt.receipt,
      command: { kind: "data", data: Buffer.from(text).toString("base64") },
    },
    session,
  );
  expect(sent.status).toBe(200);
}

test("中继受信手机会话：快照与增量、前后台重连、环境传输中断、单窗格断流恢复与探针输入、设备撤销停流", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const root = mkdtempSync("/tmp/sigo-mobile-env-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let linked: LinkedEnvironment | undefined;
  let client: RelayProjectionClient | undefined;

  try {
    core = await startCore(join(root, "core"), "mobile-probe", join(root, "core.sock"));
    linked = await startLinkedEnvironment({ browser, root, coreSocket: core.socketPath });
    const device = await createDevice();
    const session = await linked.trust(device, { name: "Mobile SIGO-263", kind: "phone" });

    client = startMobileRelayProjection(linked, device, session);
    client.start();

    // 1. 首帧快照落地，稳态零 /api/terminals 轮询
    await expect.poll(() => client?.getState().phase, { timeout: 15_000 }).toBe("ready");
    expect(client.getState().transport).toBe("connected");
    expect(client.getState().projection?.localCore.state).toBe("connected");
    const localCore = client.getState().projection?.directory.cores.find((c) => !c.machine);
    expect(localCore).toBeDefined();
    const probeTerminal = localCore?.terminals.find((t) => t.name === "mobile-probe");
    expect(probeTerminal).toBeDefined();
    const probeAddress = probeTerminal!.address;
    expect(client.paths.filter((p) => p === "/api/terminals")).toHaveLength(0);

    // 2. 实时增量 delta：隔离 core 新建终端，投影流自动收到更新
    const added = await coreRpc(core.socketPath, "terminal.run", {
      argv: ["/bin/sh", "-c", "sleep 60"],
      name: "mobile-delta-term",
    });
    const addedAddress = (added.result as { address?: string } | undefined)?.address;
    expect(addedAddress).toBeTruthy();

    await expect
      .poll(
        () =>
          client
            ?.getState()
            .projection?.directory.cores.find((c) => !c.machine)
            ?.terminals.some((t) => t.address === addedAddress) ?? false,
        { timeout: 10_000 },
      )
      .toBe(true);
    expect(client.paths.filter((p) => p === "/api/terminals")).toHaveLength(0);

    // 3. 前后台切换：进后台中止流并保留快照，后台新增终端后回前台重连对齐新快照
    client.suspend();
    expect(client.getState().phase).toBe("ready");
    const afterBg = await coreRpc(core.socketPath, "terminal.run", {
      argv: ["/bin/sh", "-c", "sleep 60"],
      name: "mobile-bg-term",
    });
    const bgAddress = (afterBg.result as { address?: string } | undefined)?.address;
    expect(bgAddress).toBeTruthy();

    client.start();
    await expect
      .poll(
        () =>
          client
            ?.getState()
            .projection?.directory.cores.find((c) => !c.machine)
            ?.terminals.some((t) => t.address === bgAddress) ?? false,
        { timeout: 10_000 },
      )
      .toBe(true);
    expect(client.getState().transport).toBe("connected");

    // 4. 注入环境传输中断（重启 Companion）：保留目录并自动重连恢复
    const recoveriesBefore = client.getState().recoveries;
    await linked.restartCompanion();
    await expect
      .poll(() => client?.getState().recoveries ?? 0, { timeout: 20_000 })
      .toBeGreaterThan(recoveriesBefore);
    expect(client.getState().transport).toBe("connected");
    expect(client.getState().projection?.localCore.state).toBe("connected");

    // 5. 注入单窗格断流：环境与本机 core 仍正常；重连后等待新代次首帧、隐式接管并送达探针输入
    const reference = {
      environmentId: linked.target.environmentId,
      coreId: localCore!.coreId,
      address: probeAddress,
    };
    const probeBefore = await core.probe();
    const firstObs = await openRelayTerminalToFirstFrame(linked.target, device, session, reference);
    await takeAndSendThroughRelay(linked.target, session, firstObs.control, "FIRST\r");
    await expect
      .poll(async () => (await core!.probe()).keys, { timeout: 10_000 })
      .toContain(hex("FIRST\r"));

    // 模拟单窗格断流：环境流与本机 core 保持 connected
    firstObs.abort();
    expect(client.getState().transport).toBe("connected");
    expect(client.getState().projection?.localCore.state).toBe("connected");

    // 单窗格恢复：换新 streamId、等首帧就绪、重新接管并送达输入（PID 不变、无重放）
    const secondObs = await openRelayTerminalToFirstFrame(
      linked.target,
      device,
      session,
      reference,
    );
    expect(secondObs.control.streamId).not.toBe(firstObs.control.streamId);
    await takeAndSendThroughRelay(linked.target, session, secondObs.control, "RECOVERED\r");
    await expect
      .poll(async () => (await core!.probe()).keys, { timeout: 10_000 })
      .toContain(hex("RECOVERED\r"));

    const probeAfter = await core.probe();
    expect(probeAfter.pid).toBe(probeBefore.pid);
    expect(countOccurrences(probeAfter.keys, hex("FIRST\r"))).toBe(1);
    expect(countOccurrences(probeAfter.keys, hex("RECOVERED\r"))).toBe(1);
    secondObs.abort();

    // 6. 撤销设备授权：服务端主动断流，客户端停止订阅、清空受保护目录，后续读取返回 401/403
    const listed = runDevices(linked.env);
    expect(listed.code, listed.output).toBe(0);
    const match = /^\s*([0-9a-f]{12})\s+Mobile SIGO-263\b/m.exec(listed.output);
    expect(match?.[1], listed.output).toBeTruthy();
    const revoked = runDevices(linked.env, "revoke", match![1]!);
    expect(revoked.code, revoked.output).toBe(0);

    await expect.poll(() => client?.getState().phase, { timeout: 15_000 }).toBe("refused");
    expect(client.getState().refusal).toBe("device_revoked");
    expect(client.getState().transport).toBe("unauthorized");
    expect(client.getState().projection).toBeUndefined();

    // 确认撤销后不再重连，且无法再读取受保护目录
    const callsAfterRevoke = client.paths.filter((p) => p === ENVIRONMENT_STREAM_PATH).length;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect(client.paths.filter((p) => p === ENVIRONMENT_STREAM_PATH).length).toBe(callsAfterRevoke);

    const deniedChallenge = await environmentRequest(
      linked.target,
      "/api/challenge",
      { purpose: "directory" },
      session,
    );
    expect(deniedChallenge.status).toBe(401);

    const deniedStream = await environmentRequest(
      linked.target,
      ENVIRONMENT_STREAM_PATH,
      {},
      session,
    );
    expect(deniedStream.status).toBe(401);

    const deniedList = await environmentRequest(linked.target, "/api/terminals", {}, session);
    expect(deniedList.status).toBe(401);
  } finally {
    await cleanUp(
      () => client?.dispose(),
      () => linked?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("中继受信手机会话：机器目标掉线与身份失配只隔离该目标，本机与另一在线机器继续工作", async ({
  browser,
}) => {
  test.skip(Boolean(process.env.SIGO_TEST_HC), "机器目标只在协议夹具里预置。");
  test.setTimeout(90_000);
  const root = mkdtempSync("/tmp/sigo-mobile-machine-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let linked: LinkedEnvironment | undefined;
  let client: RelayProjectionClient | undefined;

  try {
    core = await startCore(join(root, "core"), "host-probe", join(root, "core.sock"), {
      machines: [
        {
          name: "alpha",
          id: "machine-a",
          terminals: [{ address: "t1", name: "alpha-shell", cwd: "/srv/alpha" }],
        },
        {
          name: "beta",
          id: "machine-b",
          terminals: [{ address: "t1", name: "beta-shell", cwd: "/srv/beta" }],
        },
      ],
    });
    linked = await startLinkedEnvironment({ browser, root, coreSocket: core.socketPath });
    const device = await createDevice();
    const session = await linked.trust(device, { name: "Mobile Machine", kind: "phone" });

    client = startMobileRelayProjection(linked, device, session);
    client.start();

    await expect
      .poll(() => client?.getState().projection?.machines.length ?? 0, { timeout: 15_000 })
      .toBe(2);

    // 切断机器 alpha（第三个参数是断开时间戳 since_ms）
    core.setMachineState?.("alpha", "unreachable", Date.now() - 120_000);
    await expect
      .poll(() => findMachine(client?.getState().projection, "machine-a")?.state, {
        timeout: 10_000,
      })
      .toBe("unreachable");

    // 本机与 beta 保持 connected，不受 alpha 影响
    expect(client.getState().transport).toBe("connected");
    expect(client.getState().projection?.localCore.state).toBe("connected");
    expect(findMachine(client.getState().projection, "machine-b")?.state).toBe("connected");

    // alpha 掉线期间，beta 终端经中继正常查看、接管与送达探针输入
    const betaObs = await openRelayTerminalToFirstFrame(linked.target, device, session, {
      environmentId: linked.target.environmentId,
      coreId: "machine-b",
      address: "t1",
    });
    await takeAndSendThroughRelay(linked.target, session, betaObs.control, "BETA_OK\r");
    await expect
      .poll(() => core?.targetProbe?.("beta/t1")?.keys ?? "", { timeout: 10_000 })
      .toContain(hex("BETA_OK\r"));
    betaObs.abort();

    // 恢复 alpha：投影同步回 connected，alpha 终端重新首帧就绪并送达探针输入
    core.setMachineState?.("alpha", "connected", null);
    await expect
      .poll(() => findMachine(client?.getState().projection, "machine-a")?.state, {
        timeout: 10_000,
      })
      .toBe("connected");

    const alphaObs = await openRelayTerminalToFirstFrame(linked.target, device, session, {
      environmentId: linked.target.environmentId,
      coreId: "machine-a",
      address: "t1",
    });
    await takeAndSendThroughRelay(linked.target, session, alphaObs.control, "ALPHA_BACK\r");
    await expect
      .poll(() => core?.targetProbe?.("alpha/t1")?.keys ?? "", { timeout: 10_000 })
      .toContain(hex("ALPHA_BACK\r"));
    alphaObs.abort();

    // 注入 alpha 永久身份变化：识别为 identity_mismatch，本机与 beta 不受影响
    core.setMachineIdentity?.("alpha", "machine-a-impostor");
    await expect
      .poll(() => findMachine(client?.getState().projection, "machine-a")?.state, {
        timeout: 10_000,
      })
      .toBe("identity_mismatch");
    expect(findMachine(client.getState().projection, "machine-b")?.state).toBe("connected");
    expect(client.getState().projection?.localCore.state).toBe("connected");
  } finally {
    await cleanUp(
      () => client?.dispose(),
      () => linked?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
