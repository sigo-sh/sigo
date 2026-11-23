"use client";

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Tabs as TabsPrimitive } from "radix-ui";

import { cn } from "@sigla/uikit/lib/utils";

function Tabs({
  className,
  orientation = "horizontal",
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      data-orientation={orientation}
      orientation={orientation}
      className={cn("group/tabs flex gap-2 data-[orientation=horizontal]:flex-col", className)}
      {...props}
    />
  );
}

const tabsListVariants = cva(
  "group/tabs-list inline-flex w-fit items-center justify-center text-muted-foreground group-data-[orientation=vertical]/tabs:h-fit group-data-[orientation=vertical]/tabs:flex-col",
  {
    variants: {
      variant: {
        default: "rounded-control p-[2px] bg-fill-2",
        line: "gap-1 bg-transparent rounded-none",
        big: "gap-8 bg-transparent p-0 rounded-none",
        secondary: "rounded-control p-[2px] bg-fill-2",
        third: "gap-0 bg-transparent p-0 rounded-none",
        // overflow-x-auto：trade 变体放不下时横向滚动（无 extra 走此默认分支；有 extra 走上方 wrapper 分支，那条 List 同样带 overflow-x-auto）。
        // 隐藏滚动条：否则水平滚动条占高 → 内容盒 < trigger h-10 → 又冒垂直滚动条（双滚动条）。自包含，不耦合 app 全局类。
        // overflow-y-hidden：overflow-x 非 visible 会把 overflow-y 一并算成 auto，而 trigger 的 line 指示条伪元素
        // （after:bottom-[-5px]）凸出盒底 5px ⇒ list 变成可竖滚 5px 的滚动容器，滚轮悬在 tab 行上会抖一下。
        trade:
          "w-full justify-start gap-4 bg-transparent p-0 rounded-none border-b border-border overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
      },
      size: {
        // sm：紧凑分段控件（稿 `PCSeg size="sm"` = 11px，如下单卡 TIF），trigger 收到 text-caption / py-0.5
        sm: "[&_[data-slot=tabs-trigger]]:px-2 [&_[data-slot=tabs-trigger]]:py-0.5 [&_[data-slot=tabs-trigger]]:text-caption",
        md: "",
        lg: "",
      },
    },
    compoundVariants: [
      // big-lg: PC 32px / 40px
      {
        variant: "big",
        size: "lg",
        className:
          "[&_[data-slot=tabs-trigger]]:text-display-lg [&_[data-slot=tabs-trigger]]:leading-[40px]",
      },
      // big-sm: Mobile 18px / 26px
      {
        variant: "big",
        size: "sm",
        className:
          "gap-4 [&_[data-slot=tabs-trigger]]:text-title-lg [&_[data-slot=tabs-trigger]]:leading-[26px]",
      },
    ],
    defaultVariants: {
      variant: "default",
      size: "lg",
    },
  },
);

/**
 * 转交 ref（受控组件自己要挂 DOM 节点读取滚动状态，同时不丢调用方传入的 ref）。
 * 必须在事件 / effect / ref callback 里调——直接在渲染体里把 ref 当参数传函数会被
 * `react-hooks/refs` 判成「渲染期读 ref」误报，同 `patterns/data-table.tsx` 的 `assignRef`。
 */
function assignRef<TElement>(ref: React.Ref<TElement> | undefined, node: TElement | null): void {
  if (!ref) return;
  if (typeof ref === "function") {
    ref(node);
    return;
  }
  ref.current = node;
}

/**
 * 横向可滚动元素的溢出边缘：`start` = 已滚离起点（左侧还有内容）、`end` = 没滚到底
 * （右侧还有内容）。靠 scroll + resize 更新，不认内容是什么——trade 变体页签栏用它判断
 * 要不要出溢出渐隐提示（SIGLA-1308：740px 下 9 个页签横滚却看不出还有更多）。
 */
function useScrollEdgeOverflow(): {
  readonly ref: (node: HTMLElement | null) => void;
  readonly overflowStart: boolean;
  readonly overflowEnd: boolean;
} {
  const [node, setNode] = React.useState<HTMLElement | null>(null);
  const [edges, setEdges] = React.useState({ start: false, end: false });
  React.useEffect(() => {
    if (!node) return undefined;
    const update = () => {
      const { scrollLeft, scrollWidth, clientWidth } = node;
      setEdges({
        start: scrollLeft > 0,
        // -1：子像素舍入会让「刚好滚到底」算成还差一丝，误判成仍有溢出。
        end: scrollLeft + clientWidth < scrollWidth - 1,
      });
    };
    update();
    node.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => {
      node.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [node]);
  return { ref: setNode, overflowStart: edges.start, overflowEnd: edges.end };
}

const EDGE_FADE = "24px";

/** 溢出侧的渐隐遮罩（mask-image）；两侧都不溢出时返回 `undefined`（零视觉变化）。 */
function edgeOverflowMaskStyle(overflowStart: boolean, overflowEnd: boolean): React.CSSProperties {
  if (!overflowStart && !overflowEnd) return {};
  const mask =
    overflowStart && overflowEnd
      ? `linear-gradient(to right, transparent, black ${EDGE_FADE}, black calc(100% - ${EDGE_FADE}), transparent)`
      : overflowStart
        ? `linear-gradient(to right, transparent, black ${EDGE_FADE})`
        : `linear-gradient(to left, transparent, black ${EDGE_FADE})`;
  return { maskImage: mask, WebkitMaskImage: mask };
}

/** 页签栏溢出箭头：与渐隐配套，点一下翻一屏 */
function TabsScrollButton({
  direction,
  onClick,
}: {
  readonly direction: "start" | "end";
  readonly onClick: () => void;
}) {
  const Icon = direction === "start" ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      data-slot="tabs-scroll-button"
      aria-label={direction === "start" ? "Scroll tabs left" : "Scroll tabs right"}
      onClick={onClick}
      className={cn(
        "text-muted-foreground hover:text-foreground hover:bg-fill-3 rounded-control bg-background absolute top-1/2 z-10 flex size-6 -translate-y-1/2 items-center justify-center",
        direction === "start" ? "left-0" : "right-0",
      )}
    >
      <Icon className="size-4" />
    </button>
  );
}

function TabsList({
  className,
  variant = "default",
  size = "lg",
  extra,
  ref,
  style,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.List> &
  VariantProps<typeof tabsListVariants> & {
    extra?: React.ReactNode;
  }) {
  const edgeOverflow = useScrollEdgeOverflow();
  const isTrade = variant === "trade";
  const overflowStyle = isTrade
    ? { ...style, ...edgeOverflowMaskStyle(edgeOverflow.overflowStart, edgeOverflow.overflowEnd) }
    : style;
  const listNodeRef = React.useRef<HTMLDivElement | null>(null);
  const setListRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      listNodeRef.current = node;
      assignRef(ref, node);
      if (isTrade) edgeOverflow.ref(node);
    },
    [ref, isTrade, edgeOverflow],
  );
  // 溢出箭头：按「一屏的 80%」翻页，滚动条隐藏后的显式入口（渐隐只是暗示，不能点）
  const scrollTabs = (direction: -1 | 1): void => {
    const node = listNodeRef.current;
    if (!node) return;
    node.scrollBy({ left: direction * node.clientWidth * 0.8, behavior: "smooth" });
  };

  if (variant === "trade" && extra) {
    return (
      <div
        data-slot="tabs-list-wrapper"
        className={cn("border-border flex w-full items-center gap-4 border-b", className)}
      >
        {/* 箭头绝对定位叠在列表两端：出现 / 消失不改列表宽度，避免翻页时 layout shift 导致要点两次 */}
        <div className="relative min-w-0 flex-1">
          {edgeOverflow.overflowStart && (
            <TabsScrollButton direction="start" onClick={() => scrollTabs(-1)} />
          )}
          <TabsPrimitive.List
            data-slot="tabs-list"
            data-variant={variant}
            ref={setListRef}
            style={overflowStyle}
            // overflow-x-auto：窄屏放不下时 trade 变体的 flex-none triggers 横向滚动，
            // 而非溢出 List 边界压到右侧 extra 上（宽屏放得下时是 no-op）。
            // 隐藏滚动条：避免水平滚动条占高触发垂直滚动条（双滚动条）。
            className="group/tabs-list text-muted-foreground flex w-full min-w-0 [scrollbar-width:none] items-center gap-4 overflow-x-auto overflow-y-hidden [&::-webkit-scrollbar]:hidden"
            {...props}
          />
          {edgeOverflow.overflowEnd && (
            <TabsScrollButton direction="end" onClick={() => scrollTabs(1)} />
          )}
        </div>
        <div data-slot="tabs-list-extra" className="ml-auto flex shrink-0 items-center">
          {extra}
        </div>
      </div>
    );
  }

  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      data-variant={variant}
      data-size={size}
      ref={setListRef}
      style={overflowStyle}
      className={cn(tabsListVariants({ variant, size }), className)}
      {...props}
    />
  );
}

function TabsTrigger({
  className,
  ref,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  const selfRef = React.useRef<HTMLButtonElement | null>(null);
  // trade 变体页签栏会横滚（闸见 TabsList）：切到的页签自动滚进可视区，而不是留在滚出视口的地方
  // 让用户自己找（SIGLA-1308）。只在变为 active 那一刻滚一次，不是每次渲染都滚。
  const wasActiveRef = React.useRef(false);
  React.useEffect(() => {
    const el = selfRef.current;
    if (!el) return;
    const isActive = el.dataset["state"] === "active";
    const list = el.closest<HTMLElement>('[data-slot="tabs-list"][data-variant="trade"]');
    if (isActive && !wasActiveRef.current && list) {
      // 只横滚页签栏自己：`scrollIntoView` 会连带滚动祖先与窗口——页签栏在首屏下方时
      // （如 prediction 详情的 Comments 页签）一挂载就把整页往下拽。
      const listBox = list.getBoundingClientRect();
      const tabBox = el.getBoundingClientRect();
      if (tabBox.left < listBox.left) list.scrollLeft -= listBox.left - tabBox.left;
      else if (tabBox.right > listBox.right) list.scrollLeft += tabBox.right - listBox.right;
    }
    wasActiveRef.current = isActive;
  });
  const setTriggerRef = React.useCallback(
    (node: HTMLButtonElement | null) => {
      selfRef.current = node;
      assignRef(ref, node);
    },
    [ref],
  );
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      ref={setTriggerRef}
      className={cn(
        "text-muted-foreground focus-visible:outline-ring rounded-control text-body relative inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 px-3 py-1 whitespace-nowrap transition-all group-data-[orientation=vertical]/tabs:w-full group-data-[orientation=vertical]/tabs:justify-start focus-visible:outline-1 disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        "data-[state=active]:bg-fill-2 data-[state=active]:text-foreground",
        // line variant
        "group-data-[variant=line]/tabs-list:bg-transparent group-data-[variant=line]/tabs-list:data-[state=active]:bg-transparent",
        // big variant: 衬线字体（字号由 list 的 compoundVariants 控制）
        "group-data-[variant=big]/tabs-list:font-playfair group-data-[variant=big]/tabs-list:data-[state=active]:text-foreground group-data-[variant=big]/tabs-list:rounded-none group-data-[variant=big]/tabs-list:bg-transparent group-data-[variant=big]/tabs-list:px-0 group-data-[variant=big]/tabs-list:py-0 group-data-[variant=big]/tabs-list:font-medium group-data-[variant=big]/tabs-list:data-[state=active]:bg-transparent",
        // secondary variant: 胶囊式分段控件
        "group-data-[variant=secondary]/tabs-list:data-[state=active]:bg-background group-data-[variant=secondary]/tabs-list:data-[state=active]:text-foreground group-data-[variant=secondary]/tabs-list:data-[state=active]:border-border group-data-[variant=secondary]/tabs-list:rounded-control group-data-[variant=secondary]/tabs-list:text-body group-data-[variant=secondary]/tabs-list:border group-data-[variant=secondary]/tabs-list:border-transparent group-data-[variant=secondary]/tabs-list:bg-transparent group-data-[variant=secondary]/tabs-list:px-3 group-data-[variant=secondary]/tabs-list:py-1 group-data-[variant=secondary]/tabs-list:font-medium",
        // third variant: 小型分段控件
        "group-data-[variant=third]/tabs-list:data-[state=active]:bg-fill-2 group-data-[variant=third]/tabs-list:data-[state=active]:text-foreground group-data-[variant=third]/tabs-list:rounded-control group-data-[variant=third]/tabs-list:text-label group-data-[variant=third]/tabs-list:bg-transparent group-data-[variant=third]/tabs-list:px-2 group-data-[variant=third]/tabs-list:py-1 group-data-[variant=third]/tabs-list:leading-[18px] group-data-[variant=third]/tabs-list:font-medium",
        // trade variant
        "group-data-[variant=trade]/tabs-list:data-[state=active]:text-foreground group-data-[variant=trade]/tabs-list:data-[state=active]:border-primary group-data-[variant=trade]/tabs-list:text-body group-data-[variant=trade]/tabs-list:h-10 group-data-[variant=trade]/tabs-list:flex-none group-data-[variant=trade]/tabs-list:rounded-none group-data-[variant=trade]/tabs-list:bg-transparent group-data-[variant=trade]/tabs-list:px-0 group-data-[variant=trade]/tabs-list:py-0 group-data-[variant=trade]/tabs-list:data-[state=active]:border-b group-data-[variant=trade]/tabs-list:data-[state=active]:bg-transparent",
        // line 指示器（--primary，与 mobile 下划线一致；ADR-0223）
        "after:bg-primary after:absolute after:opacity-0 after:transition-opacity group-data-[orientation=horizontal]/tabs:after:inset-x-0 group-data-[orientation=horizontal]/tabs:after:bottom-[-5px] group-data-[orientation=horizontal]/tabs:after:h-0.5 group-data-[orientation=vertical]/tabs:after:inset-y-0 group-data-[orientation=vertical]/tabs:after:-right-1 group-data-[orientation=vertical]/tabs:after:w-0.5 group-data-[variant=line]/tabs-list:data-[state=active]:after:opacity-100",
        className,
      )}
      {...props}
    />
  );
}

function TabsContent({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Content>) {
  // 默认 `flex-1`（= flex:1 1 0%）：放进 flex 容器里默认填充剩余空间。
  // ⚠️ 坑：在 flex-col 容器中，主轴上 flex-basis 优先级高于 height——所以直接在
  // TabsContent 上写 `h-[400px]` 之类会被静默吞掉。要固定高度时须同时加 `flex-none`
  // 覆盖（或改成给外层 Tabs 设高、让 content 走 flex-1 填充）。
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      className={cn("flex-1 outline-none", className)}
      {...props}
    />
  );
}

export { Tabs, TabsList, TabsTrigger, TabsContent, tabsListVariants };
