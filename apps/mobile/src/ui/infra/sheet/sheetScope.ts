// 当前所在的功能自持 sheet（ADR-0233）：`<Sheet>` 给 body 提供，供共享件判宿主与接线——
// `SheetHeader` 把顶栏发布到原生 `header` 槽、它的 ✕ 取消本 sheet、`SheetScrollView` / `SheetFlashList`
// 把自己登记成原生 sheet 的 scrollable、子 `<Sheet>` 据此叠放在父层之上。
// 叶子模块（只依赖 react），`SheetHeader` / `SheetScrollView` 引它不会把原生库拖进来。
import { createContext, useContext, type ReactNode } from "react";

/** 原生 sheet 能接管的滚动容器实例（ScrollView / FlashList ref）。 */
export type SheetScrollable = object;

export interface SheetScope {
  /** 发布源 id（叠放子层据此认父）。 */
  readonly id: string;
  /** 取消本 sheet 的请求并关闭。 */
  readonly cancel: () => void;
  /**
   * 把滚动容器登记为原生 sheet 的 scrollable（嵌套滚动与下拉关闭交接、`auto` 高度、键盘滚到聚焦框）；返回撤销。
   * 引用稳定，可进 effect 依赖。
   */
  readonly claimScrollable: (scrollable: SheetScrollable) => () => void;
  /** 把顶栏渲染到原生 `header` 槽（浮在内容之上，iOS 26 内容滚到它底下渐隐）；返回撤销。引用稳定。 */
  readonly publishHeader: (header: ReactNode) => () => void;
}

export const SheetScopeContext = createContext<SheetScope | null>(null);

/** 当前所在的功能自持 sheet；不在其中 = `null`。 */
export function useSheetScope(): SheetScope | null {
  return useContext(SheetScopeContext);
}

/**
 * 一只 sheet 的 scrollable 登记簿：原生侧同一时刻只认一个 scrollable，**后登记者生效**，撤销后回落到仍在场的
 * 上一位。横滑 pager 每页各有一条列表时，只有当前页登记（离开当前页即撤销），下拉关闭始终交接给眼前那条列表。
 */
export class SheetScrollableClaims {
  private readonly claims: SheetScrollable[] = [];
  private readonly listeners = new Set<() => void>();
  /**
   * 交给 TrueSheet `scrollableRef` 的槽，**生效者每变一次换一个新对象**：TrueSheet 是 PureComponent，只在 props
   * 变化时（didUpdate）重新解析原生 scrollable——同一个 ref 对象改 `.current` 它看不见。
   */
  private ref: { readonly current: SheetScrollable | null } = { current: null };

  readonly claim = (scrollable: SheetScrollable): (() => void) => {
    this.claims.push(scrollable);
    this.sync();
    return () => {
      const index = this.claims.lastIndexOf(scrollable);
      if (index >= 0) this.claims.splice(index, 1);
      this.sync();
    };
  };

  /** 当前生效的 scrollable 槽（`useSyncExternalStore` 快照：生效者变化即换引用）。 */
  readonly getRef = (): { readonly current: SheetScrollable | null } => this.ref;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private sync(): void {
    const top = this.claims.at(-1) ?? null;
    if (this.ref.current === top) return;
    this.ref = { current: top };
    this.listeners.forEach((listener) => listener());
  }
}

/**
 * 一只 sheet 的顶栏槽：body 里的 `SheetHeader` 发布、`<Sheet>` 渲染进原生 `header` 槽。同一时刻只有一个顶栏
 * （多段 sheet 换段即换发布者），撤销只清自己发布的那一份，避免换段时新顶栏被旧顶栏的清理抹掉。
 */
export class SheetHeaderSlot {
  private header: ReactNode = null;
  private owner: object | null = null;
  private readonly listeners = new Set<() => void>();

  readonly publish = (header: ReactNode): (() => void) => {
    const owner = {};
    this.owner = owner;
    this.set(header);
    return () => {
      if (this.owner !== owner) return;
      this.owner = null;
      this.set(null);
    };
  };

  readonly get = (): ReactNode => this.header;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private set(header: ReactNode): void {
    this.header = header;
    this.listeners.forEach((listener) => listener());
  }
}
