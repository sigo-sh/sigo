/** 保留背景边线、SVG 状态图标和文字各自的 DOM 命中区；交接帧的选中底与文本从现有排版取值。 */
export function drawSceneChrome(context: CanvasRenderingContext2D, shell: Element, from: string) {
  const selected = shell.querySelector<HTMLElement>('[data-slot="space-row"][aria-pressed=true]');
  // 同一 Space 的标签栏随目标 DOM 一次提交，透明区域直接显示新选中态。
  if (selected?.dataset.spaceId === from) return;
  const tab = shell.querySelector<HTMLElement>(".workbench-tabs [role=tab][aria-selected=true]");
  const group = selected?.closest('[data-slot="computer-spaces"]');
  const old = group?.querySelector<HTMLElement>(
    `[data-slot="space-row"][data-space-id="${CSS.escape(from)}"]`,
  );
  for (const element of [old, selected, tab]) {
    if (!element) continue;
    const rect = element.getBoundingClientRect(),
      style = getComputedStyle(element);
    context.save();
    context.fillStyle = getComputedStyle(shell).backgroundColor;
    context.beginPath();
    context.roundRect(rect.x, rect.y, rect.width, rect.height, parseFloat(style.borderRadius) || 0);
    context.fill();
    if (element !== old) {
      context.fillStyle =
        element === selected ? style.getPropertyValue("--fill-selected") : style.backgroundColor;
      context.fill();
    }
    // 图标、文字占位和边框由同一提交的 DOM 承载。空隙中的选中底由整窗缓冲覆盖。
    for (const child of element.querySelectorAll(
      "svg, [data-slot=space-tile], span:not(:has(*))",
    )) {
      const r = child.getBoundingClientRect();
      context.clearRect(r.x, r.y, r.width, r.height);
    }
    context.restore();
  }
  for (const text of shell.querySelectorAll<HTMLElement>(
    '.workbench-tabs [title="双击重命名 Space"], .workbench-tabs [role=tab] .truncate',
  )) {
    const rect = text.getBoundingClientRect();
    const css = getComputedStyle(text);
    context.save();
    context.beginPath();
    context.rect(rect.x, rect.y, rect.width, rect.height);
    context.clip();
    context.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
    const metrics = context.measureText(text.textContent ?? "");
    context.fillStyle = css.color;
    context.fillText(
      text.textContent ?? "",
      rect.x,
      rect.y + (rect.height + metrics.fontBoundingBoxAscent - metrics.fontBoundingBoxDescent) / 2,
    );
    context.restore();
  }
}
