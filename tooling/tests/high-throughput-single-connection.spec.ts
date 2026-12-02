import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import {
  applyEnvironmentStreamEvent,
  ENVIRONMENT_STREAM_PATH,
  environmentStreamEventSchema,
  type EnvironmentProjectionState,
} from "../../contexts/environment/src/contract.ts";
import { startCoreFaultProxy, type CoreFaultProxy } from "./core-fault-fixture.ts";
import { cleanUp, evidenceDir, layoutRpc, startCore } from "./core-fixture.ts";
import {
  startLocalEnvironment,
  type LocalEnvironment,
  type LocalOwnerFetch,
} from "./local-environment.ts";

// SIGO-264：高吞吐多客户端并发单连接与稳态零全量目录读取验收：
// 1. 启动隔离 core（含真实 probe.py 探针 + 双刷屏终端 512 KiB/s）+ 协议计数代理 + 真实 Companion；
// 2. 6 个并发客户端同时订阅 /api/environment/stream，期间并发执行多路读写操作（布局读写、控制观测、终端输入）；
// 3. 严格断言：每个已选择的本机 core 仅维持 1 条共享控制连接（activeControlConnections === 1）与
//    1 条逻辑事件订阅（activeEventChannels === 1），稳态期间周期性全量 terminal.list 计数增量为 0；
// 4. 在高吞吐刷屏下测量 30 次顺序按键输入到真实探针的端到端延迟（p50 / p95）与真实 Companion 进程 RSS 内存，
//    并核对 /api/core/log 连接日志包含阶段诊断且不含凭据、终端内容或输入数据。

const hex = (text: string) => Buffer.from(text).toString("hex");

function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[index]!.toFixed(2));
}

function readRssKiB(pid: number): number {
  try {
    const output = execFileSync("ps", ["-o", "rss=", "-p", String(pid)], {
      encoding: "utf8",
      timeout: 5_000,
    }).trim();
    const kib = Number(output);
    return Number.isFinite(kib) ? kib : 0;
  } catch {
    return 0;
  }
}

async function openEnvironmentStream(
  owner: LocalOwnerFetch,
  signal: AbortSignal,
): Promise<{
  state(): EnvironmentProjectionState | undefined;
  eventsCount(): number;
  closed: Promise<void>;
}> {
  const response = await owner(ENVIRONMENT_STREAM_PATH, {}, signal);
  expect(response.status).toBe(200);
  if (!response.body) throw new Error("Missing environment stream body.");

  let state: EnvironmentProjectionState | undefined;
  let eventsCount = 0;
  let resolveSnapshot!: () => void;
  const firstSnapshot = new Promise<void>((resolve) => {
    resolveSnapshot = resolve;
  });

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  const closed = (async () => {
    let buffer = "";
    try {
      while (!signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += value;
        for (let nl = buffer.indexOf("\n"); nl !== -1; nl = buffer.indexOf("\n")) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line) continue;
          const event = environmentStreamEventSchema.parse(JSON.parse(line));
          eventsCount += 1;
          state = applyEnvironmentStreamEvent(state, event).state;
          if (event.kind === "snapshot") resolveSnapshot();
        }
      }
    } catch {
      // 测试收尾主动中止订阅流。
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  })();

  await firstSnapshot;
  return {
    state: () => state,
    eventsCount: () => eventsCount,
    closed,
  };
}

test("高吞吐多客户端并发：单共享控制连接、单事件订阅、稳态零全量 terminal.list，记录输入延迟与内存及脱敏连接日志", async () => {
  test.setTimeout(90_000);
  const root = mkdtempSync("/tmp/sigo-throughput-");
  const evidence = evidenceDir("SIGO-264");
  const realCore = Boolean(process.env.SIGO_TEST_HC);
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let proxy: CoreFaultProxy | undefined;
  let env: LocalEnvironment | undefined;
  const streamAbort = new AbortController();

  try {
    core = await startCore(join(root, "core"), "ht-probe", join(root, "upstream.sock"), {
      floods: realCore
        ? [
            { name: "flood-a", history: 2_000, rate: 262_144 },
            { name: "flood-b", history: 2_000, rate: 262_144 },
          ]
        : [],
    });
    proxy = await startCoreFaultProxy(core.socketPath, join(root, "proxy.sock"));
    env = await startLocalEnvironment({ root, coreSocket: proxy.socketPath });
    const owners = await Promise.all(Array.from({ length: 6 }, () => env!.owner()));
    const primaryOwner = owners[0]!;

    // 1. 并发打开 6 个独立会话订阅 /api/environment/stream，验证全部收到首帧快照。
    const clients = await Promise.all(
      owners.map((owner) => openEnvironmentStream(owner, streamAbort.signal)),
    );
    const snapshot = clients[0]!.state();
    expect(snapshot).toBeDefined();
    const coreId = snapshot!.directory.cores[0]!.coreId;

    // 2. 在持续高吞吐输出下，记录稳态基线计数并做多客户端并发读写（布局读/写 + 终端观测与输入）。
    await new Promise((resolve) => setTimeout(resolve, 400));
    const beforeSteady = proxy.stats();
    expect(beforeSteady.activeControlConnections).toBe(1);
    expect(beforeSteady.activeEventChannels).toBe(1);
    const listBefore = beforeSteady.methodCounts["terminal.list"] ?? 0;

    const layoutReads = await Promise.all(
      Array.from({ length: 12 }, (_, idx) =>
        owners[idx % owners.length]!("/api/layout", { coreId }),
      ),
    );
    for (const res of layoutReads) expect(res.status).toBe(200);

    // 外部直接改一次文档，验证并发订阅与共享连接持续正常工作。
    const doc = (await layoutRpc(core.socketPath, "doc.get")).result as {
      version: number;
      value: { spaces: unknown[] } | null;
    };
    await layoutRpc(core.socketPath, "doc.set", {
      version: doc.version,
      value: { spaces: [...(doc.value?.spaces ?? [])] },
    });

    // 3. 接管探针并在高吞吐刷屏并发下测量 30 次顺序单键输入→探针确认延迟。
    const observeAbort = new AbortController();
    const observeResponse = await primaryOwner(
      "/api/observe",
      {
        reference: { environmentId: snapshot!.directory.environmentId, coreId, address: "t7" },
        output: false,
      },
      observeAbort.signal,
    );
    expect(observeResponse.status).toBe(200);
    const observeReader = observeResponse.body!.pipeThrough(new TextDecoderStream()).getReader();
    let observeBuf = "";
    let controlEvent: { streamId: string; generation: string } | undefined;
    while (!controlEvent) {
      const { done, value } = await observeReader.read();
      if (done) break;
      observeBuf += value;
      for (let nl = observeBuf.indexOf("\n"); nl !== -1; nl = observeBuf.indexOf("\n")) {
        const line = observeBuf.slice(0, nl).trim();
        observeBuf = observeBuf.slice(nl + 1);
        if (!line) continue;
        const parsed = JSON.parse(line) as {
          kind?: string;
          streamId?: string;
          generation?: string;
        };
        if (parsed.kind === "control" && parsed.streamId && parsed.generation) {
          controlEvent = { streamId: parsed.streamId, generation: parsed.generation };
          break;
        }
      }
    }
    expect(controlEvent).toBeDefined();

    const takeRes = await primaryOwner("/api/terminal/control", {
      streamId: controlEvent!.streamId,
      generation: controlEvent!.generation,
      grid: { cols: 80, rows: 24 },
    });
    expect(takeRes.status).toBe(200);
    const receipt = (await takeRes.json()) as {
      streamId: string;
      receipt: string;
      generation: string;
    };

    const latenciesMs: number[] = [];
    const alphabet = "abcdefghijklmnopqrstuvwxyz0123";
    const initialProbe = await core.probe();
    let expectedHex = initialProbe.keys;
    for (const ch of alphabet) {
      expectedHex += hex(ch);
      const started = performance.now();
      const inputRes = await primaryOwner("/api/terminal/input", {
        streamId: controlEvent!.streamId,
        receipt: receipt.receipt,
        generation: receipt.generation,
        command: { kind: "data", data: Buffer.from(ch).toString("base64") },
      });
      expect(inputRes.status).toBe(200);
      await expect
        .poll(async () => (await core!.probe()).keys, { timeout: 5_000, intervals: [5, 10, 20] })
        .toBe(expectedHex);
      latenciesMs.push(performance.now() - started);
    }

    // 4. 补足满 4 秒稳态观测窗口，复核单连接、单订阅、零周期性全量 terminal.list。
    await new Promise((resolve) => setTimeout(resolve, 4_000));
    const afterSteady = proxy.stats();
    expect(afterSteady.activeControlConnections).toBe(1);
    expect(afterSteady.activeEventChannels).toBe(1);
    expect(afterSteady.methodCounts["terminal.list"] ?? 0).toBe(listBefore);

    // 采集真实 Companion 进程 RSS 内存与脱敏连接日志样本。
    const companionRssKiB = readRssKiB(env.companion.pid!);
    const logRes = await primaryOwner("/api/core/log", {});
    expect(logRes.status).toBe(200);
    const logBody = (await logRes.json()) as { entries: unknown[] };
    const logText = JSON.stringify(logBody);
    // 断言脱敏：连接日志绝不含输入字符、终端输出或凭据。
    expect(logText).not.toContain("abcdefghijklmnopqrstuvwxyz");
    expect(logText).not.toContain("KEYS[");
    expect(logText).not.toContain("sigo_local_session");

    const metrics = {
      mode: realCore ? "real-isolated-hc" : "protocol-fixture",
      concurrentClients: clients.length,
      floodBytes: realCore
        ? {
            floodA: core.floodBytes?.("flood-a") ?? 0,
            floodB: core.floodBytes?.("flood-b") ?? 0,
          }
        : null,
      activeControlConnections: afterSteady.activeControlConnections,
      activeEventChannels: afterSteady.activeEventChannels,
      terminalListDeltaDuringSteady: (afterSteady.methodCounts["terminal.list"] ?? 0) - listBefore,
      methodCounts: afterSteady.methodCounts,
      inputSamples: latenciesMs.length,
      inputEchoLatencyMs: {
        p50: percentile(latenciesMs, 50),
        p95: percentile(latenciesMs, 95),
        max: Number(Math.max(...latenciesMs).toFixed(2)),
      },
      companionRssMiB: Number((companionRssKiB / 1024).toFixed(2)),
      probePidUnchanged: (await core.probe()).pid === initialProbe.pid,
      coreLogSample: logBody.entries.slice(0, 8),
    };
    writeFileSync(join(evidence, "high-throughput-metrics.json"), JSON.stringify(metrics, null, 2));

    observeAbort.abort();
    await observeReader.cancel().catch(() => undefined);
    observeReader.releaseLock();
  } finally {
    streamAbort.abort();
    await cleanUp(
      () => env?.dispose(),
      () => proxy?.stop(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
