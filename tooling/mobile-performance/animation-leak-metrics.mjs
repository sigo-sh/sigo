// 从 macOS `sample` 的调用树文本里量「主线程有多少采样落在 Reanimated 每帧回调上」（SIGLA-892）。
//
// Reanimated / worklets 的 UI runtime rAF 由 `-[AnimationFrameQueue executeQueue:]`（CADisplayLink 回调）
// 批量执行。静置时这条链应当不跑：CSS animation / transition 由原生侧驱动，不经 UI runtime 的 JS。
// 占比高 = 有 JS 帧循环常驻（css-interop `animate-pulse` 卸载不停就是这个形状，修复前实测 ~40%）。

const THREAD_HEADER = /^ {4}(\d+) Thread_\S+.*$/;
const MAIN_THREAD = /Main Thread|com\.apple\.main-thread/;
const RAF_FRAME = /(\d+) -\[AnimationFrameQueue executeQueue:\]/;

/** @returns {{ total: number, raf: number, share: number }} */
export function mainThreadRafShare(sampleText) {
  let total = 0;
  let raf = 0;
  let inMain = false;
  for (const line of sampleText.split("\n")) {
    const header = THREAD_HEADER.exec(line);
    if (header) {
      if (inMain) break;
      inMain = MAIN_THREAD.test(line);
      if (inMain) total = Number(header[1]);
      continue;
    }
    if (!inMain) continue;
    const frame = RAF_FRAME.exec(line);
    if (frame) raf += Number(frame[1]);
  }
  if (total === 0) throw new Error("sample 输出里没找到主线程");
  return { total, raf, share: raf / total };
}
