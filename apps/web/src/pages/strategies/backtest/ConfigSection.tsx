// 回测页左栏运行配置的一节：句首大写的组标题 + 可选 ⓘ + 右侧附加（2026-11-18 策略 UI 评审第 2 批：不再全大写小字、组间不画线，
// 组与组之间的距离由左栏的 gap 给）。
import type { ReactNode } from "react";

export function ConfigSection({
  title,
  children,
  info,
  trailing,
}: {
  readonly title: string;
  readonly children: ReactNode;
  readonly info?: ReactNode;
  readonly trailing?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex min-h-6.5 items-center gap-1.5">
        <span className="text-body font-semibold">{title}</span>
        {info}
        <span className="flex-1" />
        {trailing}
      </div>
      {children}
    </div>
  );
}
