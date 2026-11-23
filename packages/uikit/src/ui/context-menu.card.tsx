import * as React from "react";

import { Stage, type ComponentCard } from "../card";
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "./context-menu";

// Radix ContextMenu 没有 open prop：等 trigger 有了真实尺寸后向它派发一次 contextmenu 事件把它打开。
// 不能挂载即派发：canvas 里板可能在离屏 / 未布局时先挂载，此时 rect 全 0，菜单会按 (0,0) 定位到舞台外。
// eslint-disable-next-line react-refresh/only-export-components -- 卡文件不参与 HMR，helper 组件与 card 声明同住
function OpenedContextMenu() {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const open = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return false;
      el.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: rect.left + rect.width / 4,
          clientY: rect.top + rect.height / 4,
        }),
      );
      return true;
    };
    // 菜单锚在「指针位置」这个视口坐标上，页面滚动 / 缩放后锚点不跟着 trigger 走：滚动时重新派发，把锚点拉回 trigger。
    // 派发先于 floating-ui 的 autoUpdate 监听（先注册），它重算位置时读到的已是新锚点。
    const reanchor = () => void open();
    window.addEventListener("scroll", reanchor, true);
    window.addEventListener("resize", reanchor);
    const observer = new ResizeObserver(reanchor);
    observer.observe(el);
    reanchor();
    return () => {
      window.removeEventListener("scroll", reanchor, true);
      window.removeEventListener("resize", reanchor);
      observer.disconnect();
    };
  }, []);
  return (
    <ContextMenu modal={false}>
      <ContextMenuTrigger asChild>
        <div
          ref={ref}
          className="type-body rounded-container border-border text-muted-foreground flex h-40 w-72 items-center justify-center border border-dashed"
        >
          Right click here
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent avoidCollisions={false} onCloseAutoFocus={(e) => e.preventDefault()}>
        <ContextMenuItem>
          Copy address
          <ContextMenuShortcut>⌘C</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuCheckboxItem checked>Pin to top</ContextMenuCheckboxItem>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive">Remove</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

export const card: ComponentCard = {
  name: "ContextMenu",
  group: "Overlays",
  height: 360,
  render: () => (
    <Stage width={640} height={320}>
      <div className="absolute inset-0 flex items-start p-6">
        <OpenedContextMenu />
      </div>
    </Stage>
  ),
};
