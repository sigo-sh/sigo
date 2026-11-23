export function summarize(samples) {
  if (!samples.length) throw new Error("空采样不能作为通过证据");
  const delays = samples.map((sample) => sample.delayMs).sort((a, b) => a - b);
  if (delays.some((delay) => !Number.isFinite(delay) || delay < 0)) throw new Error("非法计时样本");
  return {
    count: delays.length,
    p95DelayMs: delays[Math.ceil(delays.length * 0.95) - 1],
    maxDelayMs: delays.at(-1),
    stallsOver250Ms: delays.filter((delay) => delay > 250).length,
  };
}
