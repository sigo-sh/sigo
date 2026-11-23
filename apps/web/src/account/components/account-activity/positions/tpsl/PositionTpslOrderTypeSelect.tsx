import type { JSX } from "react";

import type { PositionTpslOrderType } from "@sigla/perps";
import {
  DropdownMenu,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";
import { FlatDropdownMenuContent } from "@sigla/uikit/ui/flat";

import { PositionTpslDialogIcon } from "./PositionTpslDialogIcon";
import {
  POSITION_TPSL_ORDER_TYPE_HELP,
  POSITION_TPSL_ORDER_TYPE_LABEL,
} from "./positionTpslOrderTypeCopy";

export function PositionTpslOrderTypeSelect({
  kind,
  value,
  onChange,
}: {
  readonly kind: "tp" | "sl";
  readonly value: PositionTpslOrderType;
  readonly onChange: (type: PositionTpslOrderType) => void;
}): JSX.Element {
  const title = kind === "tp" ? "Take Profit" : "Stop Loss";

  return (
    // modal={false}：嵌在 Dialog 内的下拉不能用 modal——modal 会往 body 挂全屏 dismiss 层，
    // 点弹窗空白处实为点该层(在 dialog DOM 外)→ 连 Dialog 一起 dismiss。非 modal 只关自己。
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        aria-label={`${title} order type`}
        data-testid={`position-tpsl-${kind}-order-type`}
        className="text-foreground text-label inline-flex cursor-pointer items-center gap-0.75 leading-5 font-normal outline-none"
      >
        {POSITION_TPSL_ORDER_TYPE_LABEL[value]} {title}
        <PositionTpslDialogIcon name="chevD" className="text-muted-foreground size-3.25 shrink-0" />
      </DropdownMenuTrigger>
      <FlatDropdownMenuContent align="start" className="w-70 max-w-[calc(100vw-80px)]">
        <DropdownMenuGroup>
          {(["limit", "market"] as const).map((type) => (
            <DropdownMenuItem
              key={type}
              selected={value === type}
              onSelect={() => {
                onChange(type);
              }}
            >
              <span className="flex flex-col items-start gap-1 whitespace-normal">
                <span>
                  {POSITION_TPSL_ORDER_TYPE_LABEL[type]} {title}
                </span>
                <span className="text-muted-foreground text-pretty">
                  {POSITION_TPSL_ORDER_TYPE_HELP[type]}
                </span>
              </span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </FlatDropdownMenuContent>
    </DropdownMenu>
  );
}
