// Portfolio 壳内的下拉选择原语（薄封 uikit DropdownMenu + Button）。
import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";

import { Button } from "@sigla/uikit/ui/button";
import { DropdownMenu, DropdownMenuItem, DropdownMenuTrigger } from "@sigla/uikit/ui/dropdown-menu";
import { FlatDropdownMenuContent } from "@sigla/uikit/ui/flat";

const renderDefaultLabel = (value: string) => value;

/** 稿的卡内下拉：24px 输入井底胶囊（`bg-fill-2`，hover 抬到 accent），12px 常规字重 + 12px 箭头。 */
const TRIGGER_CLASS =
  "bg-fill-2 hover:bg-fill text-foreground h-6 gap-1 rounded-container px-2 text-label leading-4 font-normal whitespace-nowrap";

export function SelectMenu({
  value,
  options,
  align = "right",
  icon,
  renderLabel = renderDefaultLabel,
  onChange,
}: {
  readonly value: string;
  readonly options: readonly string[];
  readonly align?: "left" | "right";
  readonly icon?: ReactNode;
  readonly renderLabel?: (value: string) => ReactNode;
  readonly onChange: (value: string) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="small"
          className={TRIGGER_CLASS}
          leftIcon={icon}
          rightIcon={<ChevronDown className="size-3" />}
        >
          {renderLabel(value)}
        </Button>
      </DropdownMenuTrigger>
      <FlatDropdownMenuContent
        align={align === "left" ? "start" : "end"}
        className="flex min-w-28 flex-col gap-px"
      >
        {options.map((option) => (
          <DropdownMenuItem
            key={option}
            selected={option === value}
            onSelect={() => onChange(option)}
          >
            {renderLabel(option)}
          </DropdownMenuItem>
        ))}
      </FlatDropdownMenuContent>
    </DropdownMenu>
  );
}
