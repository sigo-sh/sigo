import type { WindowWorkspaceTarget } from "./window-scene.ts";

/** 侧栏滚动层可能晚一帧合成。首帧临时补上两行选中底，文字和图标仍由 DOM 绘制。 */
export function drawSpaceSelection(
  context: CanvasRenderingContext2D,
  shell: Element,
  target: WindowWorkspaceTarget,
) {
  const old = shell.querySelector<HTMLElement>('[data-slot="space-row"][aria-pressed=true]');
  if (!old) return;
  const scrollport = old.closest('[data-slot="split-sidebar-scroll"]');
  const selected = scrollport?.querySelector<HTMLElement>(
    `[data-slot="space-row"][data-environment-id="${CSS.escape(target.environmentId)}"][data-core-id="${CSS.escape(target.coreId)}"][data-space-id="${CSS.escape(target.spaceId)}"]`,
  );
  if (!scrollport || !selected || old === selected) return;
  const clip = scrollport.getBoundingClientRect();
  const background = getComputedStyle(shell).backgroundColor;
  context.save();
  context.beginPath();
  context.rect(clip.x, clip.y, clip.width, clip.height);
  context.clip();
  for (const element of [old, selected]) {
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
