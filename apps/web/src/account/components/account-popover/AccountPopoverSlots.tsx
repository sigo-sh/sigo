/**
 * AccountPopover 的壳侧插槽：各连上态 CTA 都渲染 PopoverFrame，插槽走 context 一次注入，
 * 不逐个 CTA 透传 props。壳不注入时 PopoverFrame 回落默认 trigger（地址 chip）。
 */
import { createContext, useContext, type ReactNode } from "react";

export interface AccountPopoverSlots {
  /** 替换默认 chip 的 trigger（作为 PopoverTrigger asChild 的子节点，须能接 ref / props）。 */
  readonly trigger?: ReactNode;
  /** 弹层弹出方位与对齐（Sidebar 底部账户条向上弹）。 */
  readonly side?: "top" | "right" | "bottom" | "left";
  readonly align?: "start" | "center" | "end";
  /** 菜单首行（个人主页 Profile 入口，SIGLA-2089）：排在 Settings 之前，由壳注入路由与用户态。 */
  readonly leadingMenu?: ReactNode;
  /** 插在 Settings 行之后、登出之前的菜单行（Referrals / Devices / 主题 / Faucet…，由壳注入路由与偏好控件）。 */
  readonly extraMenu?: ReactNode;
}

const AccountPopoverSlotsContext = createContext<AccountPopoverSlots>({});

export const AccountPopoverSlotsProvider = AccountPopoverSlotsContext.Provider;

export function useAccountPopoverSlots(): AccountPopoverSlots {
  return useContext(AccountPopoverSlotsContext);
}
