import type { LayoutNode } from "@sigo/layout/contract";

/** 一个 PTY 只接受一个视口的尺寸。布局顺序提供稳定默认值，聚焦重复窗格时才交给它。 */
export function sceneSizeAuthorities(root: LayoutNode, focused: string | undefined) {
  const owners = new Map<string, string>();
  function visit(node: LayoutNode) {
    if (node.type === "row" || node.type === "column") {
      node.children?.forEach(visit);
      return;
    }
    const address = node.type === "block" && node.content?.terminal;
    if (address && (node.id === focused || !owners.has(address))) owners.set(address, node.id);
  }
  visit(root);
  return owners;
}
