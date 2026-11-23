// 采样结束后调用本 checkout 的 Metro 官方 symbolicate，避免解析 sourcemap 污染测量。
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

import { nativeWindowReport, summarizeWorkload } from "./workload-summary.mjs";

const [input, transportFile, output] = process.argv.slice(2);
const raw = await readFile(input, "utf8");
const trace = JSON.parse(raw);
const segments = trace.segments.map((segment, index) => ({
  ...segment,
  traceEvents: segment.traceEvents.map((event) => {
    if (!event.args?.data?.cpuProfile) return event;
    const data = event.args.data;
    return {
      ...event,
      args: {
        ...event.args,
        data: {
          ...data,
          cpuProfile: {
            ...data.cpuProfile,
            // 每次 Tracing.start 都从 1 编号，分析时加分段前缀；原始 trace 保持原样。
            nodes: data.cpuProfile.nodes.map((node) => ({
              ...node,
              id: `${index}:${node.id}`,
              parent: node.parent === undefined ? undefined : `${index}:${node.parent}`,
            })),
            samples: data.cpuProfile.samples.map((id) => `${index}:${id}`),
          },
        },
      },
    };
  }),
}));
trace.traceEvents = segments.flatMap((segment) => segment.traceEvents);
const windows = segments.map(({ startTick, endTick, durationMs }) => ({
  startTick,
  endTick,
  durationMs,
}));
const transport = JSON.parse(await readFile(transportFile, "utf8"));
const nodes = new Map();
for (const event of trace.traceEvents) {
  for (const node of event.args?.data?.cpuProfile?.nodes ?? []) nodes.set(node.id, node);
}
const savedSymbols = process.argv[5];
const symbols = savedSymbols ? JSON.parse(await readFile(savedSymbols, "utf8")) : {};
const entries = [...nodes.values()].filter(
  (node) => node.callFrame.url && node.callFrame.lineNumber !== undefined,
);
for (let offset = 0; !savedSymbols && offset < entries.length; offset += 500) {
  const batch = entries.slice(offset, offset + 500);
  const response = await fetch("http://localhost:8081/symbolicate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      stack: batch.map(({ callFrame: frame }) => ({
        file: frame.url,
        methodName: frame.functionName,
        // RN Hermes serializer 转为 CDP 的 0-based 行；Metro symbolicate 收 1-based 行、0-based 列。
        lineNumber: frame.lineNumber + 1,
        column: frame.columnNumber ?? 0,
      })),
    }),
  });
  if (!response.ok) throw new Error(`symbolicate ${response.status}: ${await response.text()}`);
  const result = await response.json();
  for (let i = 0; i < batch.length; i++) {
    symbols[batch[i].id] = {
      ...result.stack[i],
      file: result.stack[i].file?.replace(process.cwd() + "/", ""),
    };
  }
}
const allNative = nativeWindowReport(transport.nativeCosts, trace.market);
const forWindows = (selected) =>
  allNative && {
    ...allNative,
    samples: allNative.samples.filter((sample) =>
      selected.some(
        (window) =>
          sample.tickAtLastPoll >= window.startTick && sample.tickAtLastPoll <= window.endTick,
      ),
    ),
  };
const native = forWindows(windows);
const report = {
  market: trace.market,
  flags: trace.flags,
  fixture: transport.fixtureIdentity,
  traceSha256: createHash("sha256").update(raw).digest("hex"),
  interactionCompletedAtTick: transport.interactionCompletedAtTick,
  windows,
  durationMs: windows.reduce((sum, window) => sum + window.durationMs, 0),
  ...summarizeWorkload(trace, symbols, native),
  byWindow: segments.map((segment, index) => ({
    ...windows[index],
    ...summarizeWorkload(segment, symbols, forWindows([windows[index]])),
  })),
};
await writeFile(output, JSON.stringify(report, null, 2) + "\n");
await writeFile(output.replace(/\.json$/, ".symbols.json"), JSON.stringify(symbols));
process.stdout.write(JSON.stringify(report) + "\n");
if (
  !native ||
  !report.estimatedMs.domain ||
  !report.estimatedMs.notification ||
  !report.estimatedMs.react ||
  !report.nativeMount.count
) {
  throw new Error("四类证据不完整，必须诊断，不能产生通过结论");
}
