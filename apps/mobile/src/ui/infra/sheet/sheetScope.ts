// 当前所在的功能自持 sheet：`<Sheet>` 给 body 提供，供共享件判宿主与接线——
// `SheetHeader` 把顶栏发布到原生 header 槽、它的关闭键取消本 sheet、`SheetScrollView` /
// `SheetFlashList` 把自己登记成原生 sheet 的 scrollable、子 `<Sheet>` 据此叠放在父层之上。
// 叶子模块（只依赖 react），不把原生库拖进每个组件。
import { createContext, useContext, type ReactNode } from "react";

/** 原生 sheet 能接管的滚动容器实例（ScrollView / FlatList ref）。 */
export type SheetScrollable = object;

export interface SheetScope {
  readonly id: string;
  readonly cancel: () => void;
  /** 把滚动容器登记为原生 sheet 的 scrollable；返回撤销。引用稳定。 */
  readonly claimScrollable: (scrollable: SheetScrollable) => () => void;
  /** 把顶栏渲染到原生 header 槽；返回撤销。引用稳定。 */
  readonly publishHeader: (header: ReactNode) => () => void;
}

export const SheetScopeContext = createContext<SheetScope | null>(null);

/** 当前所在的功能自持 sheet；不在其中 = `null`。 */
export function useSheetScope(): SheetScope | null {
  return useContext(SheetScopeContext);
}

/**
 * 一只 sheet 的 scrollable 登记簿：原生侧同一时刻只认一个 scrollable，后登记者生效，
 * 撤销后回落到仍在场的上一位。
 */
export class SheetScrollableClaims {
  private readonly claims: SheetScrollable[] = [];
  private readonly listeners = new Set<() => void>();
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

/** 一只 sheet 的顶栏槽：body 里的 `SheetHeader` 发布、`<Sheet>` 渲染进原生 header 槽。 */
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
