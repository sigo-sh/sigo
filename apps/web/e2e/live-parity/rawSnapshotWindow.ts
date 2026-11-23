export interface TimedSnapshot<T> {
  readonly snapshot: T;
  readonly receivedAt: number;
}

/**
 * 选取页面在采样期间可能展示的 WS 真值。
 *
 * 页面开始读取时可能仍显示传播宽限期之前的最后一帧；低频 testnet 行情可能让这帧早于
 * 任意固定时限。宽限期内收到的帧还需经过 RAF 合帧与 React 渲染，读取期间也可能继续切帧。
 * 因此保留「宽限期前最后一帧 + 宽限期至读取结束的帧」，避免把更早历史扩进容差。
 */
export function selectRawSnapshotWindow<T>(
  snapshots: readonly TimedSnapshot<T>[],
  startedAt: number,
  endedAt: number,
  propagationGraceMs: number,
): readonly T[] {
  const propagationStartedAt = startedAt - propagationGraceMs;
  let latestBeforePropagation: TimedSnapshot<T> | undefined;
  const candidatesAfterPropagationStart: TimedSnapshot<T>[] = [];

  for (const entry of snapshots) {
    if (entry.receivedAt > endedAt) break;
    if (entry.receivedAt <= propagationStartedAt) {
      latestBeforePropagation = entry;
      continue;
    }
    candidatesAfterPropagationStart.push(entry);
  }

  return [
    ...(latestBeforePropagation ? [latestBeforePropagation.snapshot] : []),
    ...candidatesAfterPropagationStart.map(({ snapshot }) => snapshot),
  ];
}
