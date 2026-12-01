/** 侧栏滚动层可能晚一帧合成。首帧临时补上两行选中底，文字和图标仍由 DOM 绘制。 */
export function drawSpaceSelection(
  context: CanvasRenderingContext2D,
  shell: Element,
  from: string,
) {
  const selected = shell.querySelector<HTMLElement>('[data-slot="space-row"][aria-pressed=true]');
  if (!selected || selected.dataset.spaceId === from) return;
  const scrollport = selected.closest('[data-slot="split-sidebar-scroll"]');
  const group = selected.closest('[data-slot="computer-spaces"]');
  if (!scrollport || !group) return;
  const old = group.querySelector<HTMLElement>(
    `[data-slot="space-row"][data-space-id="${CSS.escape(from)}"]`,
  );
  const clip = scrollport.getBoundingClientRect();
  const background = getComputedStyle(shell).backgroundColor;
  context.save();
  context.beginPath();
  context.rect(clip.x, clip.y, clip.width, clip.height);
  context.clip();
  for (const element of [old, selected]) {
    if (!element) continue;
    const rect = element.getBoundingClientRect(),
      style = getComputedStyle(element);
    context.save();
    context.fillStyle = background;
    context.beginPath();
    context.roundRect(rect.x, rect.y, rect.width, rect.height, parseFloat(style.borderRadius) || 0);
    context.fill();
    if (element === selected) {
      context.fillStyle = style.getPropertyValue("--fill-selected");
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
  context.restore();
}
