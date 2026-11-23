/**
 * TwapRuntimeLabel —— 下单区 TWAP Runtime 的唯一格式化器（footer 与两个确认弹窗同一格式）。
 *
 * 对齐官方全拼复数：`30 minutes` / `1 hour 30 minutes` / `1 day 2 hours 3 minutes` / `7 days`，
 * 只列非零段；复数交给 Lingui `<Plural>`（各 locale 复数规则不同，别手拼 `s`）。
 * 天 / 时 / 分拆分只走 kernel `splitTwapRunningTime`，壳不自己拆；下单区出天段，不把天折回小时。
 * 总分钟为 0（三格全空）时不渲染任何内容（官方 Runtime 值为空）。
 */
import type { JSX } from "react";
import { Plural } from "@lingui/react/macro";

import { splitTwapRunningTime } from "@sigla/trading-kernel";

export function TwapRuntimeLabel({ totalMinutes }: { readonly totalMinutes: number }): JSX.Element {
  const { days, hours, minutes } = splitTwapRunningTime(totalMinutes);
  return (
    <>
      {days > 0 && <Plural value={days} one="# day" other="# days" />}
      {days > 0 && (hours > 0 || minutes > 0) && " "}
      {hours > 0 && <Plural value={hours} one="# hour" other="# hours" />}
      {hours > 0 && minutes > 0 && " "}
      {minutes > 0 && <Plural value={minutes} one="# minute" other="# minutes" />}
    </>
  );
}
