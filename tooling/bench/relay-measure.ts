import { expectOk, readJson, type EnvironmentReply } from "@sigo/access/client";
import { controlReceiptSchema } from "@sigo/terminals/contract";

import { findProbe, type Connection } from "./relay-connection.ts";
import { ProbeStream, recordBytes, recordCount, type OutputPhase } from "./relay-probe-stream.ts";

const echoCount = 200;
const timeoutMs = 15_000;

type OpenClient = (signal: AbortSignal, first: boolean) => Promise<Connection>;

function statistics(samples: readonly number[]) {
  const sorted = samples.toSorted((a, b) => a - b);
  const percentile = (rank: number) => sorted[Math.ceil(rank * sorted.length) - 1] ?? null;
  return {
    count: sorted.length,
    p50: percentile(0.5),
    p95: percentile(0.95),
    p99: percentile(0.99),
    max: percentile(1),
    samples,
  };
}

async function* textChunks(reply: EnvironmentReply) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for await (const chunk of reply.chunks()) yield decoder.decode(chunk, { stream: true });
  yield decoder.decode();
}

async function openTerminal(open: OpenClient, name: string, first: boolean, signal: AbortSignal) {
  const startedAt = performance.now();
  const close = new AbortController();
  const active = AbortSignal.any([signal, close.signal]);
  // 首帧限时，首帧后保留同一条流继续测量输入和输出。
  const timeout = setTimeout(() => close.abort(new Error("首帧等待超时。")), 2 * timeoutMs);
  let stream: ProbeStream | undefined;
  try {
    const connection = await open(active, first);
    const reference = await findProbe(connection, name, active);
    const proof = await connection.proof("observe", active);
    const reply = await expectOk(
      await connection.post("/api/observe", { ...proof, reference }, active),
    );
    stream = new ProbeStream(textChunks(reply));
    const firstFrame = await stream.wait(() => stream?.firstFrameAt, active);
    const opened = stream;
    return {
      stream,
      connection,
      firstFrameMs: firstFrame - startedAt,
      async stop() {
        close.abort();
        await opened.done;
      },
    };
  } catch (error) {
    close.abort();
    await stream?.done;
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function takeControl(connection: Connection, stream: ProbeStream, signal: AbortSignal) {
  const { streamId, generation } = await stream.wait(() => stream.control, signal);
  const receipt = controlReceiptSchema.parse(
    await readJson(
      await expectOk(
        await connection.post(
          "/api/terminal/control",
          { streamId, generation, grid: { cols: 80, rows: 24 } },
          signal,
        ),
      ),
    ),
  );
  return async (key: string, inputSignal: AbortSignal) => {
    const command = { kind: "data", data: Buffer.from(key, "ascii").toString("base64") };
    const reply = await expectOk(
      await connection.post("/api/terminal/input", { streamId, ...receipt, command }, inputSignal),
    );
    await reply.discard();
  };
}

type SendKey = Awaited<ReturnType<typeof takeControl>>;

async function sampleEchoes(
  stream: ProbeStream,
  send: SendKey,
  signal: AbortSignal,
  loaded: boolean,
  samples: number[],
) {
  const first = loaded ? echoCount + 1 : 1;
  for (let seq = first; seq < first + echoCount; seq++) {
    if (loaded && stream.output.L.endedAt !== undefined) break;
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
    const sentAt = performance.now();
    try {
      const [echo] = await Promise.all([
        stream.wait(
          () =>
            stream.echoes.get(seq) ??
            (loaded && stream.output.L.endedAt !== undefined ? null : undefined),
          deadline,
        ),
        send("e", deadline),
      ]);
      if (!echo) break;
      if (echo.at < sentAt) throw new Error("收到旧回显，请用新的探针终端。");
      if (echo.loaded !== loaded) {
        if (loaded) break;
        throw new Error("空闲阶段收到探针标记为负载中的回显。");
      }
      samples.push(echo.at - sentAt);
    } catch (error) {
      signal.throwIfAborted();
      throw new Error(`第 ${seq} 个按键未取得有效回显。`, { cause: error });
    }
  }
}

async function measureOutput(
  stream: ProbeStream,
  send: SendKey,
  phase: OutputPhase,
  signal: AbortSignal,
) {
  const output = stream.output[phase];
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(180_000)]);
  let startedAt: number | undefined;
  let failure: string | undefined;
  let echoFailure: string | undefined;
  const samples: number[] = [];
  try {
    // 先等探针确认阶段，再单独启动输出。瞬间积压丢弃行时，仍能观测后续重绘与缺块。
    const prepare = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
    await Promise.all([
      send(phase.toLowerCase(), prepare),
      stream.wait(() => output.beganAt, prepare),
    ]);
    startedAt = performance.now();
    await send("g", deadline);
    if (phase === "L") {
      try {
        await sampleEchoes(stream, send, deadline, true, samples);
      } catch (error) {
        echoFailure = error instanceof Error ? error.message : "回显测量中断。";
      }
    }
    await stream.wait(() => output.endedAt, deadline);
    if (phase === "L" && samples.length === 0) echoFailure ??= "未取得输出期间的回显样本。";
  } catch (error) {
    signal.throwIfAborted();
    failure = error instanceof Error ? error.message : "输出测量中断。";
  }
  const elapsedMs =
    output.endedAt !== undefined && startedAt !== undefined ? output.endedAt - startedAt : null;
  const receivedBytes = output.records.size * recordBytes;
  return {
    elapsedMs,
    expectedBytes: recordCount * recordBytes,
    receivedBytes,
    mibPerSecond: elapsedMs === null ? null : receivedBytes / (1024 * 1024) / (elapsedMs / 1000),
    redrawMarkers: output.paints,
    resizeEvents: output.resizes,
    ...(failure && { failure }),
    ...(phase === "L" && { echo: statistics(samples) }),
    ...(echoFailure && { echoFailure }),
  };
}

export async function measureRelay(open: OpenClient, name: string, signal: AbortSignal) {
  console.error("  首次打开与重连");
  const first = await openTerminal(open, name, true, signal);
  await first.stop();
  const live = await openTerminal(open, name, false, signal);
  try {
    const { connection, stream } = live;
    const send = await takeControl(
      connection,
      stream,
      AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
    );
    console.error("  空闲回显 200 次");
    const samples: number[] = [];
    await sampleEchoes(stream, send, signal, false, samples);
    console.error("  50 MiB 无节流输出");
    const burst = await measureOutput(stream, send, "B", signal);
    if (!burst.failure) console.error("  50 MiB 持续输出与负载回显");
    const loaded = burst.failure ? null : await measureOutput(stream, send, "L", signal);
    return {
      firstFrameMs: first.firstFrameMs,
      reconnectFrameMs: live.firstFrameMs,
      echo: statistics(samples),
      burst,
      loaded,
    };
  } finally {
    await live.stop();
  }
}
