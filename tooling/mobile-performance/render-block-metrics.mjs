// render-block 冒烟的纯函数：把心跳按阶段（boot / tour / idle）切分并算 beats / 覆盖率 / max gap。
// 阶段边界与心跳同取 Hermes 的 performance.now()，同一时钟，不做跨时钟换算。

/**
 * @param {number[]} beats 心跳时间戳（ms，升序）
 * @param {{ start: number; end: number }} window 阶段窗口（ms）
 * @param {{ intervalMs: number; thresholdMs: number }} options
 */
export function phaseStats(beats, window, { intervalMs, thresholdMs }) {
  const inside = beats.filter((beat) => beat >= window.start && beat <= window.end);
  let maxGap = 0;
  let maxGapAt = 0;
  let blocks = 0;
  for (let i = 1; i < inside.length; i++) {
    const gap = inside[i] - inside[i - 1];
    if (gap > maxGap) {
      maxGap = gap;
      maxGapAt = inside[i];
    }
    if (gap > thresholdMs) blocks += 1;
  }
  const durationMs = Math.max(0, window.end - window.start);
  const expected = durationMs / intervalMs;
  return {
    beats: inside.length,
    durationMs,
    // 实测 beats / 理论 beats；远低于 1 说明 setInterval 被拉长，max gap 的可信度要打折。
    coverage: expected > 0 ? inside.length / expected : 0,
    maxGap,
    maxGapAt,
    blocks,
  };
}

/** 三个阶段各一份统计；只有 idle 参与判定（ADR-0131 决策 3「逛一圈后静置 15s」）。 */
export function summarizePhases(beats, marks, options) {
  const phases = {
    boot: phaseStats(beats, { start: marks.injected, end: marks.tourStart }, options),
    tour: phaseStats(beats, { start: marks.tourStart, end: marks.idleStart }, options),
    idle: phaseStats(beats, { start: marks.idleStart, end: marks.idleEnd }, options),
  };
  return { phases, red: phases.idle.maxGap > options.thresholdMs };
}

/** agent-device 设备被别的 session 占用时的 stderr 特征（REPLAY_DIVERGENCE ... is owned by session X）。 */
export function ownedBySession(output) {
  return /is owned by session\s+(\S+)/.exec(output)?.[1];
}

/**
 * 目标模拟器是否被 agent-device 占用；占用时返回可读原因，空闲返回 undefined（SIGLA-1216）。
 * 只认 `device status --platform ios --udid <udid> --json` 的 host 级 claim：跨 worktree 可见、
 * 已按 udid 过滤、stale claim 默认隐藏不计。不看 `session list`：实测 `close` 之后它仍列着
 * 已关闭的 `default` 条目（全局 state dir 残留），拿它判占用会永久误报。claim 之外的漏网占用
 * 由 replay stderr 的 ownedBySession 兜底报原因。
 */
export function deviceOccupancy({ udid, status }) {
  const claims = (status?.data ?? status)?.claims ?? [];
  if (claims.length === 0) return undefined;
  const owners = claims.map(
    (claim) =>
      `${claim.device?.name ?? udid}: ${claim.classification}` +
      (claim.owner ? ` session=${claim.owner.session} workspace=${claim.owner.workspace}` : ""),
  );
  return `设备被其他 agent-device session 占用（device status：${owners.join("；")}）`;
}
