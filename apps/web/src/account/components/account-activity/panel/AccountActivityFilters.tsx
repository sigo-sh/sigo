import { useState, type ReactNode } from "react";
import { useLingui } from "@lingui/react/macro";
import { Check, ChevronDown } from "lucide-react";

import type { OutcomePositionSideFilter } from "@sigla/outcome";
import type {
  AccountActivityMarketFilter,
  AccountActivityMarketOption,
  AccountActivityRoleFilter,
  AccountActivitySideFilter,
  AccountActivityTwapTypeFilter,
  AccountActivityTypeFilter,
} from "@sigla/portfolio";
import { cn } from "@sigla/uikit";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@sigla/uikit/ui/command";
import {
  DropdownMenu,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";
import { FlatButton, FlatDropdownMenuContent } from "@sigla/uikit/ui/flat";
import { Popover, PopoverContent, PopoverTrigger } from "@sigla/uikit/ui/popover";

interface FilterOption<T extends string> {
  readonly value: T;
  readonly label: string;
}

/** 稿：内凹底胶囊，label muted、当前值前景色，不带冒号 */
const FILTER_TRIGGER_CLASS =
  "bg-fill-2 text-muted-foreground hover:bg-fill hover:text-muted-foreground h-6 gap-1 px-2 py-0";

/** 大小写不敏感子串匹配（`so` 命中 `SOL-USDC`）；空词全量保留。 */
function matchesMarketSearch(value: string, search: string): number {
  const needle = search.trim().toLowerCase();
  return needle === "" || value.toLowerCase().includes(needle) ? 1 : 0;
}

export function OutcomeSideFilter({
  testId,
  value,
  onChange,
}: {
  readonly testId: string;
  readonly value: OutcomePositionSideFilter;
  readonly onChange: (value: OutcomePositionSideFilter) => void;
}): ReactNode {
  const { t } = useLingui();
  return (
    <FilterSelect
      testId={testId}
      label={t`Side`}
      value={value}
      onChange={onChange}
      options={[
        { value: "all", label: t`All` },
        { value: "yes", label: t`Yes` },
        { value: "no", label: t`No` },
      ]}
    />
  );
}

function FilterSelect<T extends string>({
  testId,
  label,
  value,
  options,
  onChange,
}: {
  readonly testId: string;
  readonly label: string;
  readonly value: T;
  readonly options: ReadonlyArray<FilterOption<T>>;
  readonly onChange: (value: T) => void;
}): ReactNode {
  const selected = options.find((option) => option.value === value)?.label ?? options[0]?.label;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <FlatButton
          data-testid={testId}
          data-value={value}
          type="button"
          variant="ghost"
          size="small"
          className={FILTER_TRIGGER_CLASS}
          rightIcon={<ChevronDown className="size-3" />}
          aria-label={`${label}: ${selected ?? ""}`}
        >
          <span>{label}</span>
          <span className="text-foreground">{selected}</span>
        </FlatButton>
      </DropdownMenuTrigger>
      {/* 普通菜单项 + 选中行尾对勾（uikit `selected`），宽度随内容、最窄 112px */}
      <FlatDropdownMenuContent align="end" className="w-max min-w-28">
        <DropdownMenuGroup>
          {options.map((option) => (
            <DropdownMenuItem
              key={option.value}
              selected={option.value === value}
              data-testid={`${testId}-${option.value}`}
              onSelect={() => onChange(option.value)}
            >
              {option.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </FlatDropdownMenuContent>
    </DropdownMenu>
  );
}

export function TypeFilter({
  testId,
  value,
  onChange,
}: {
  readonly testId: string;
  readonly value: AccountActivityTypeFilter;
  readonly onChange: (value: AccountActivityTypeFilter) => void;
}): ReactNode {
  const { t } = useLingui();
  return (
    <FilterSelect
      testId={testId}
      label={t`Type`}
      value={value}
      onChange={onChange}
      options={[
        { value: "all", label: t`All` },
        { value: "spot", label: t`Spot` },
        { value: "perps", label: t`Perps` },
        { value: "outcomes", label: t({ message: "Outcomes", context: "market-kind" }) },
      ]}
    />
  );
}

/** TWAP 的 Type 轴只有 Perps / Spot（SIGLA-835：outcome TWAP 未经验证可下）。 */
export function TwapTypeFilter({
  testId,
  value,
  onChange,
}: {
  readonly testId: string;
  readonly value: AccountActivityTwapTypeFilter;
  readonly onChange: (value: AccountActivityTwapTypeFilter) => void;
}): ReactNode {
  const { t } = useLingui();
  return (
    <FilterSelect
      testId={testId}
      label={t`Type`}
      value={value}
      onChange={onChange}
      options={[
        { value: "all", label: t`All` },
        { value: "spot", label: t`Spot` },
        { value: "perps", label: t`Perps` },
      ]}
    />
  );
}

export function SideFilter({
  testId,
  value,
  onChange,
  variant = "order",
}: {
  readonly testId: string;
  readonly value: AccountActivitySideFilter;
  readonly onChange: (value: AccountActivitySideFilter) => void;
  /** `position`：持仓只有多空，选项印 Long / Short（官方 Positions 同文）；其余表含现货买卖。 */
  readonly variant?: "order" | "position";
}): ReactNode {
  const { t } = useLingui();
  return (
    <FilterSelect
      testId={testId}
      label={t`Side`}
      value={value}
      onChange={onChange}
      options={[
        { value: "all", label: t`All` },
        { value: "buy", label: variant === "position" ? t`Long` : t`Long/Buy` },
        { value: "sell", label: variant === "position" ? t`Short` : t`Short/Sell` },
      ]}
    />
  );
}

export function RoleFilter({
  testId,
  value,
  onChange,
}: {
  readonly testId: string;
  readonly value: AccountActivityRoleFilter;
  readonly onChange: (value: AccountActivityRoleFilter) => void;
}): ReactNode {
  const { t } = useLingui();
  return (
    <FilterSelect
      testId={testId}
      label={t`Role`}
      value={value}
      onChange={onChange}
      options={[
        { value: "all", label: t`All` },
        { value: "maker", label: t`Maker` },
        { value: "taker", label: t`Taker` },
      ]}
    />
  );
}

export function MarketFilter({
  testId,
  label,
  value,
  options,
  onChange,
  canSelectActive = true,
}: {
  readonly testId: string;
  readonly label: string;
  readonly value: AccountActivityMarketFilter;
  readonly options: ReadonlyArray<AccountActivityMarketOption>;
  readonly onChange: (value: AccountActivityMarketFilter) => void;
  /** 是否提供「Active」（宿主当前打开的市场）；宿主没有该表口径的当前市场时不提供。 */
  readonly canSelectActive?: boolean;
}): ReactNode {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const pinned: ReadonlyArray<FilterOption<AccountActivityMarketFilter>> = [
    { value: "all", label: t`All` },
    ...(canSelectActive ? [{ value: "active" as const, label: t`Active` }] : []),
  ];
  const selected =
    [...pinned, ...options].find((option) => option.value === value)?.label ?? pinned[0]?.label;

  const renderItem = (
    option: FilterOption<AccountActivityMarketFilter>,
    forceMount: boolean,
  ): ReactNode => (
    <CommandItem
      key={option.value}
      value={option.value}
      keywords={[option.label]}
      // All / Active 恒在顶部不参与搜索过滤（官方同）
      forceMount={forceMount}
      data-testid={`${testId}-${option.value}`}
      onSelect={() => {
        onChange(option.value);
        setOpen(false);
      }}
    >
      {option.label}
      <Check
        className={cn("ml-auto size-4", option.value === value ? "opacity-100" : "opacity-0")}
      />
    </CommandItem>
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <FlatButton
          data-testid={testId}
          data-value={value}
          type="button"
          variant="ghost"
          size="small"
          className={FILTER_TRIGGER_CLASS}
          rightIcon={<ChevronDown className="size-3" />}
          aria-label={`${label}: ${selected ?? ""}`}
        >
          <span>{label}</span>
          <span className="text-foreground">{selected}</span>
        </FlatButton>
      </PopoverTrigger>
      {/* 打开即挂载 Command：输入框自动聚焦，关闭卸载 ⇒ 搜索词自然清空 */}
      <PopoverContent align="end" variant="bare" className="w-max min-w-40">
        <Command
          filter={(itemValue, search, keywords) =>
            matchesMarketSearch(keywords?.join(" ") ?? itemValue, search)
          }
        >
          <CommandInput placeholder={t`Search`} data-testid={`${testId}-search`} />
          <CommandList>
            {pinned.map((option) => renderItem(option, true))}
            {options.map((option) => renderItem(option, false))}
            <CommandEmpty>{t`No results`}</CommandEmpty>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
