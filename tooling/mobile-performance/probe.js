// 通过 CDP 显式运行，有界采样后清理；计时是 JS 辅助证据，不是原生触摸首帧。
(function () {
  const samples = [];
  const start = performance.now();
  let previous = start;
  const periodMs = 20;
  if (globalThis.__siglaPerformanceProbe?.status === "running") throw new Error("已有采样正在运行");
  const durationMs = globalThis.__siglaPerformanceDurationMs ?? 12000;
  {
    const timer = setInterval(() => {
      const now = performance.now();
      samples.push({ elapsedMs: now - start, delayMs: Math.max(0, now - previous - periodMs) });
      previous = now;
      if (now - start >= durationMs) {
        clearInterval(timer);
        globalThis.__siglaPerformanceProbe = {
          status: "complete",
          jsDev: __DEV__,
          periodMs,
          durationMs: now - start,
          samples,
        };
      }
    }, periodMs);
    const running = {
      status: "running",
      cancel: () => {
        clearInterval(timer);
        if (globalThis.__siglaPerformanceProbe === running)
          delete globalThis.__siglaPerformanceProbe;
      },
    };
    globalThis.__siglaPerformanceProbe = running;
  }
})();
