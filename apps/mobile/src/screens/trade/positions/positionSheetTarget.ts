// 持仓面板动作 sheet 的主体与目标守卫（SIGLA-1913）——与 body 分派（`PositionActionSheet`）分开：守卫是纯判定 +
// 一个 effect，单测不必拉起全部 sheet body 的模块图。
import { useEffect } from "react";

import type { PositionShareSnapshot, VisiblePosition } from "@sigla/perps";

import type { SubjectSheet } from "../../../ui";

export type PositionSheetSubject =
  | { readonly kind: "close"; readonly coin: string }
  | { readonly kind: "closeAll"; readonly coins: ReadonlySet<string> }
  | { readonly kind: "reverse"; readonly coin: string }
  | { readonly kind: "tpsl"; readonly coin: string }
  | { readonly kind: "margin"; readonly coin: string; readonly markPx: string | undefined }
  | { readonly kind: "leverage"; readonly coin: string }
  | { readonly kind: "share"; readonly snapshot: PositionShareSnapshot }
  | {
      readonly kind: "cancelAllOrders";
      readonly onlyCoin: string | undefined;
      readonly onlyPerps: boolean;
    };

/**
 * 主体指向的持仓已不在（已平 / 已全平 / 逐仓转全仓）？持仓还没加载（`undefined`）不算——刚点开那一帧不许自己消失。
 * 杠杆 / 分享 / 批量撤单不绑具体持仓：杠杆是账户在该币上的设置，分享是冻结快照，撤单范围归挂单。
 */
export function isPositionSheetTargetGone(
  subject: PositionSheetSubject | null,
  positions: ReadonlyArray<VisiblePosition> | undefined,
): boolean {
  if (subject === null || positions === undefined) return false;
  const find = (coin: string) => positions.find((v) => v.position.coin === coin);
  switch (subject.kind) {
    case "close":
    case "reverse":
    case "tpsl":
      return find(subject.coin) === undefined;
    case "margin":
      return find(subject.coin)?.position.isIsolated !== true;
    case "closeAll":
      return !positions.some((v) => subject.coins.has(v.position.coin));
    case "leverage":
    case "share":
    case "cancelAllOrders":
      return false;
  }
}

/**
 * 目标持仓没了 ⇒ 收起在场的动作 sheet（取消，不是确认）：外部权威帧（持仓 WS）一变就同步原生 sheet。
 * 无在场请求时 `cancel` 是无操作，故 sheet 关着时主体残留也无副作用。
 */
export function usePositionSheetTargetGuard(
  sheet: SubjectSheet<PositionSheetSubject, void>,
  positions: ReadonlyArray<VisiblePosition> | undefined,
) {
  const gone = isPositionSheetTargetGone(sheet.subject, positions);
  const { cancel } = sheet.controller;
  useEffect(() => {
    if (gone) cancel();
  }, [gone, cancel]);
}
