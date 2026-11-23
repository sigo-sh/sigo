// strategy 报来的实盘部署数（SIGLA-2152，spec §12 第 9 条）：strategy 每次调 `readiness` 时顺带报「运行中 + 暂停中」的实盘部署数，
// Bot 存最新一次（`owner` 行）。只用来在委托续期提醒里注明「有几个实盘部署依赖这把 key」，Bot 不反查 strategy。

/** 最新一次报来的实盘部署数与时刻。 */
export interface LiveDeploymentReport {
  readonly count: number;
  /** ISO。 */
  readonly reportedAt: string;
}

/**
 * 报来的数多久之内算准：只要还有实盘部署，strategy 每根收盘都会问一次 `readiness`（K 线周期最长 1d，暂停中的照样每根收盘对账），
 * 再留 2 小时余量。最后一个部署停止后 strategy 不再报，存的数会停在旧值，过了这个窗口就当不知道。
 */
const FRESH_MS = 26 * 3_600_000;

/** 续期提醒要注明的实盘部署数：窗口内报过、且大于 0 才给；否则为 null（提醒里不提）。 */
export function renewalNoticeLiveDeployments(
  report: LiveDeploymentReport | null,
  nowMs: number,
): number | null {
  if (report === null || report.count <= 0) return null;
  return nowMs - Date.parse(report.reportedAt) <= FRESH_MS ? report.count : null;
}
