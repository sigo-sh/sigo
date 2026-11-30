function measure(node: Element) {
  const { x, y, width, height } = node.getBoundingClientRect();
  const css = getComputedStyle(node);
  return JSON.stringify([
    x,
    y,
    width,
    height,
    node.scrollLeft,
    node.scrollTop,
    css.backgroundColor,
    css.fontFamily,
    css.fontSize,
    css.color,
    node.getAttribute("data-status"),
    node.getAttribute("data-focused"),
    node instanceof HTMLCanvasElement && [node.width, node.height],
  ]);
}

/** 布局、图层身份和像素尺寸在绘制等待及真正发布前都要与取样时一致。 */
export function sceneGeometry(panel: HTMLElement) {
  const selector = ".layout-leaf, [data-slot=pane-card], .terminal-viewport, canvas";
  const nodes = [panel, ...panel.querySelectorAll(selector)];
  const { sceneSpace, sceneTab, sceneLayout } = panel.dataset;
  const dpr = window.devicePixelRatio;
  const width = window.innerWidth;
  const height = window.innerHeight;
  const metrics = nodes.map(measure);
  function valid() {
    if (
      !panel.isConnected ||
      sceneSpace !== panel.dataset.sceneSpace ||
      sceneTab !== panel.dataset.sceneTab ||
      sceneLayout !== panel.dataset.sceneLayout ||
      dpr !== window.devicePixelRatio ||
      width !== innerWidth ||
      height !== innerHeight
    )
      return false;
    const current = [panel, ...panel.querySelectorAll(selector)];
    return (
      current.length === nodes.length &&
      current.every((node, index) => node === nodes[index] && metrics[index] === measure(node))
    );
  }
  return { dpr, width: Math.round(width * dpr), height: Math.round(height * dpr), valid };
}
