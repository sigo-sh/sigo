// 按最内层已识别边界归因采样时间，保留未归因项，不把估计冒充逐调用精确计时。
export function category(frame, rawFrame) {
  if (!rawFrame?.url && rawFrame?.functionName === "completeRoot") return "nativeCommit";
  const file = frame?.file ?? "";
  const name = frame?.methodName ?? "";
  if (/contexts\/(perps|spot)\/src\/domain\//.test(file)) return "domain";
  if (
    /contexts\/(perps|spot)\/src\/application\/(margin\/MarginService|order\/ticket\/(resolveOrderTicket|estimateOrderFooter|maxOrderSize|createTicketCalculations|reuseTicketResult))\.ts$/.test(
      file,
    )
  )
    return "domain";
  if (
    /shared-kernel\/src\/(display\/createDisplayPublisher|hl-acl\/order-book\/HlOrderBook)\.ts$/.test(
      file,
    ) &&
    /deliver|updateState/.test(name)
  )
    return "notification";
  if (/HyperliquidTransport\.ts$/.test(file) && /emit/.test(name)) return "notification";
  if (/notifyManager\.(ts|js)$/.test(file)) return "notification";
  if (/query(Observer|Cache)?\.(ts|js)$/.test(file) && /notify|dispatch/.test(name))
    return "notification";
  if (/zustand\/.*vanilla\.(mjs|js)$/.test(file) && /setState/.test(name)) return "notification";
  if (/ReactFabric-(dev|prod|profiling)\.js$/.test(file)) return "react";
  return undefined;
}
export function summarizeWorkload(trace, symbols, native) {
  const nodes = new Map();
  const totals = {
    domain: 0,
    notification: 0,
    react: 0,
    nativeCommit: 0,
    other: 0,
    idle: 0,
    gc: 0,
  };
  const hits = Object.fromEntries(Object.keys(totals).map((key) => [key, 0]));
  const top = new Map();
  const otherTop = new Map();
  const consumers = new Map();
  let sampled = 0;
  let mapped = 0;
  const stops = trace.traceEvents
    .filter((event) => event.name === "ReactNative-TracingStopped")
    .map((event) => event.ts)
    .sort((a, b) => a - b);
  let cursor = 0;
  let windowStart = -Infinity;
  let windowEnd = Infinity;
  let windowHasSamples = false;
  let rawSamples = 0;
  const clockDiagnostics = { zeroOrOutsideSamples: 0, negativePrefixUs: 0, clippedUs: 0 };
  for (const event of trace.traceEvents) {
    const data = event.args?.data;
    if (event.name === "Profile") {
      windowStart = data.startTime;
      windowEnd = stops.find((stop) => stop >= windowStart) ?? Infinity;
      cursor = windowStart;
      windowHasSamples = false;
    }
    if (!data?.cpuProfile) continue;
    for (const node of data.cpuProfile.nodes) nodes.set(node.id, node);
    for (let i = 0; i < data.cpuProfile.samples.length; i++) {
      let node = nodes.get(data.cpuProfile.samples[i]);
      const delta = data.timeDeltas[i];
      if (!Number.isFinite(delta)) throw new Error("非法采样时间");
      const previous = cursor;
      cursor += delta;
      rawSamples++;
      if (delta < 0) {
        if (windowHasSamples || cursor >= windowStart) throw new Error("窗口内采样时间倒退");
        clockDiagnostics.negativePrefixUs += -delta;
      }
      // RN 再次启动 Tracing 时可能保留窗口前 idle 样本；由 Profile 起点累计重建绝对时刻，
      // 只取与真实 Tracing 窗口的交集，不把随后补偿的长 delta 算进当前函数成本。
      const overlap = Math.max(0, Math.min(cursor, windowEnd) - Math.max(previous, windowStart));
      const ms = delta < 0 ? 0 : overlap / 1000;
      clockDiagnostics.clippedUs += Math.max(0, delta - overlap);
      if (ms === 0) {
        clockDiagnostics.zeroOrOutsideSamples++;
        continue;
      }
      windowHasSamples = true;
      let selected;
      let selectedFrame;
      let hasSymbol = false;
      let leafSource;
      const consumerFrames = new Set();
      const visited = new Set();
      while (node && !visited.has(node.id)) {
        visited.add(node.id);
        const frame = symbols[node.id];
        if (frame?.file && !frame.file.startsWith("http")) {
          hasSymbol = true;
          leafSource ??= frame;
        }
        // 只记录栈内实际执行的具名原生组件；这是包含下游的采样占用，不是 render 次数。
        if (
          /apps\/mobile\/src\/screens\/(trade|markets)\//.test(frame?.file ?? "") &&
          /^[A-Z][A-Za-z0-9]*$/.test(frame?.methodName ?? "")
        ) {
          consumerFrames.add(`${frame.file} ${frame.methodName}`);
        }
        if (!selected) {
          selected = category(frame, node.callFrame);
          if (selected)
            selectedFrame = frame ?? {
              file: "<native Fabric>",
              methodName: node.callFrame.functionName,
              lineNumber: 0,
            };
          else if (node.callFrame.functionName === "(idle)") selected = "idle";
          else if (/garbage|\(gc\)/i.test(node.callFrame.functionName)) selected = "gc";
        }
        node = nodes.get(node.parent);
      }
      for (const key of consumerFrames) {
        const previousConsumer = consumers.get(key) ?? { sampledMs: 0, sampleHits: 0 };
        consumers.set(key, {
          sampledMs: previousConsumer.sampledMs + ms,
          sampleHits: previousConsumer.sampleHits + 1,
        });
      }
      selected ??= "other";
      totals[selected] += ms;
      hits[selected]++;
      sampled++;
      if (hasSymbol) mapped++;
      if (selected === "other" && leafSource) {
        const key = `${leafSource.file}:${leafSource.lineNumber} ${leafSource.methodName}`;
        otherTop.set(key, (otherTop.get(key) ?? 0) + ms);
      }
      if (selectedFrame) {
        const key = `${selected}: ${selectedFrame.file}:${selectedFrame.lineNumber} ${selectedFrame.methodName}`;
        top.set(key, (top.get(key) ?? 0) + ms);
      }
    }
  }
  const nativeSamples = native?.samples ?? [];
  const durations = nativeSamples.map((sample) => sample.durationMs).sort((a, b) => a - b);
  return {
    method:
      "Hermes sampling timeDeltas / 1000，最内层已识别边界归因；notification 含其未另分的下游交付工作，React 含 renderer bookkeeping，nativeCommit 单列同步 completeRoot 占用；nativeMount 是独立主线程事务，不与 JS 时间相加",
    rawSamples,
    clockDiagnostics,
    sampled,
    samplesWithSource: mapped,
    activeSamples: sampled - hits.idle,
    estimatedMs: totals,
    sampleCounts: hits,
    consumerRendering: {
      method:
        "具名真实 native 组件调用栈的包含式采样占用；不同组件可重叠，不与分类总量相加，sampleHits 不是 render 次数",
      components: [...consumers].sort((a, b) => b[1].sampledMs - a[1].sampledMs),
    },
    otherTopFunctions: [...otherTop].sort((a, b) => b[1] - a[1]).slice(0, 20),
    topBoundaries: [...top].sort((a, b) => b[1] - a[1]).slice(0, 25),
    nativeMount: {
      method: native?.method ?? "missing",
      count: durations.length,
      totalMs: durations.reduce((sum, value) => sum + value, 0),
      p95Ms: durations[Math.max(0, Math.ceil(durations.length * 0.95) - 1)] ?? null,
      maxMs: durations.at(-1) ?? null,
      firstObservedTick: nativeSamples[0]?.tickAtLastPoll ?? null,
      lastObservedTick: nativeSamples.at(-1)?.tickAtLastPoll ?? null,
      maxPollAgeMs: nativeSamples.length
        ? Math.max(...nativeSamples.map((sample) => sample.pollAgeMs ?? 0))
        : null,
      boundary:
        "native poll 每 100ms 读取回放窗口，边界有轮询/主线程排队误差；不把 mount 完成当成屏幕呈现",
    },
  };
}

export function nativeWindowReport(reports, market) {
  const matching = reports.filter((report) => report.window === market);
  if (matching.length !== 1)
    throw new Error(`原生窗口 ${market} 必须唯一，实际 ${matching.length} 段`);
  if (matching[0].pollErrors !== 0) throw new Error("原生窗口存在轮询失败，不能静默产出完整成本");
  if (matching[0].droppedSamples !== 0) throw new Error("原生样本已截断");
  return matching[0];
}
