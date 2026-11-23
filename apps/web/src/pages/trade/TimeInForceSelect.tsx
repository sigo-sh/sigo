/**
 * `TimeInForceSelect` —— web 限价类 TIF 下拉的单一呈现件：GTC / ALO / IOC。
 * perps 与 spot 共用（顺序、档位标签、说明文案只在此处定义），各自只负责 ticket 绑定。
 */
import type { JSX } from "react";
import { useLingui } from "@lingui/react/macro";

import { FlatSelectContent, FlatSelectTrigger } from "@sigla/uikit/ui/flat";
import { Select, SelectGroup, SelectItem, SelectValue } from "@sigla/uikit/ui/select";

/** 两市场限价 TIF 轴同构（perps `TifSelection` / spot `TimeInForce`）。 */
export type TimeInForceOption = "Gtc" | "Alo" | "Ioc";

// 顺序同 HL 文档 Order options（GTC → ALO → IOC）与设计稿：
// https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types
const TIF_OPTIONS = ["Gtc", "Alo", "Ioc"] as const satisfies readonly TimeInForceOption[];
const TIF_LABEL: Record<TimeInForceOption, string> = {
  Gtc: "GTC",
  Ioc: "IOC",
  Alo: "ALO",
};

export function TimeInForceSelect({
  value,
  testId,
  onChange,
}: {
  readonly value: TimeInForceOption;
  readonly testId: string;
  readonly onChange: (value: TimeInForceOption) => void;
}): JSX.Element {
  const { t } = useLingui();

  // 稿：下拉项 = 档位 + 一行语义说明（HL order-types 文档口径）
  const tifDesc: Record<TimeInForceOption, string> = {
    Gtc: t`Good till canceled — rests on the book until filled or canceled`,
    Alo: t`Add liquidity only — post only, never takes`,
    Ioc: t`Immediate or cancel — fills what it can, cancels the rest`,
  };

  return (
    // 稿：填充胶囊触发器（Select sm 档）靠右，
    // 展开为 uikit Select 列表（jojo 新稿去掉了 "Time in Force" 眉题），选中项右侧打勾
    <Select
      value={value}
      onValueChange={(next) => {
        const timeInForce = TIF_OPTIONS.find((o) => o === next);
        if (timeInForce) onChange(timeInForce);
      }}
    >
      {/* 稿 Trade.dc.html:560：filled / sm 档触发器，12px / 400 */}
      <FlatSelectTrigger
        variant="filled"
        size="sm"
        data-testid={testId}
        aria-label={t`Time in force`}
        className="ml-auto w-auto"
      >
        <SelectValue>{TIF_LABEL[value]}</SelectValue>
      </FlatSelectTrigger>
      <FlatSelectContent align="end">
        {/* jojo 稿：列表宽随内容、封顶 240（说明行超出即折行）；各项之间留 2px，选中底与 hover 底才不粘连 */}
        <SelectGroup className="flex flex-col gap-0.5 md:w-max md:max-w-60">
          {TIF_OPTIONS.map((o) => (
            <SelectItem key={o} value={o} data-testid={`tif-${o.toLowerCase()}`}>
              <span className="flex flex-col items-start gap-0.5 text-left">
                <span className="text-foreground text-label leading-4.5 font-normal">
                  {TIF_LABEL[o]}
                </span>
                <span className="text-muted-foreground text-label leading-4 font-normal whitespace-normal">
                  {tifDesc[o]}
                </span>
              </span>
            </SelectItem>
          ))}
        </SelectGroup>
      </FlatSelectContent>
    </Select>
  );
}
