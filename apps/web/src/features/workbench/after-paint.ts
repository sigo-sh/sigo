// 「这一帧上屏之后」（SIGO-290）：就地切场景时，点击这一帧只改选中态与画布；整页按新地址、整个工作区按新选择的
// 重渲染都排到这一帧上屏之后，不挤进点击这一帧，也不进 React 的过渡（过渡会跟路由加载缠在一起迟迟不提交）。

/** 等当前这一帧上屏之后再调 `callback`（页面在后台、不出帧时下一个任务就调）。返回取消函数。 */
export function afterPaint(callback: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let frame: number | undefined;
  const next = () => {
    frame = undefined;
    timer = setTimeout(callback, 0);
  };
  if (typeof requestAnimationFrame !== "function" || document.visibilityState === "hidden") next();
  else frame = requestAnimationFrame(next);
  return () => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    if (timer !== undefined) clearTimeout(timer);
  };
}

/** 下一帧开始时 resolve（逐帧等待 DOM 结构出来）。 */
export function nextPaint(): Promise<void> {
  return new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}
