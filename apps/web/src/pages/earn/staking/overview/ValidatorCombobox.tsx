import { useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { Command as CommandPrimitive } from "cmdk";
import { Check, ChevronDown } from "lucide-react";

import type { StakingValidatorOptionView } from "@sigla/staking";
import { cn } from "@sigla/uikit";
import { Badge } from "@sigla/uikit/ui/badge";
import { CommandEmpty, CommandItem, CommandList } from "@sigla/uikit/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@sigla/uikit/ui/popover";

interface ValidatorComboboxProps {
  readonly options: readonly StakingValidatorOptionView[];
  readonly value: string | null;
  readonly onChange: (address: string) => void;
  readonly disabled?: boolean;
}

/**
 * 可搜索 validator 选择器(官方同款:按名字搜、jailed 打 OFFLINE、右侧紧凑量、按量 desc)。
 *
 * 触发控件本身即输入框(官方同款 combobox——不是"先展开再找独立搜索行"),点击/聚焦即展开、
 * 直接输入即过滤;靠 cmdk 的 `Command.Input`/`Command.List` 共享同一个过滤状态,
 * 两者之间只隔一层 `Popover`。
 *
 * ⚠️ **展开只交给 `PopoverTrigger` 原生 toggle,不手写 `onFocus` 开合**:
 * 1) 必须用 `PopoverTrigger` 不是 `PopoverAnchor`——Radix 的 outside-dismiss 层只认
 *    trigger ref 为"层内",用 Anchor 时首次点击的 focus 会被同一个 click 事件的冒泡
 *    判成"点在外面"而立刻把刚打开的弹层关掉。
 * 2) 即使换回 Trigger,手写 `onFocus={() => setOpen(true)}` 仍会被同一次点击里
 *    Radix 自己的 `onOpenToggle`(读最新 state 做 `!open`)紧接着翻回 false——
 *    两次更新都在同一个事件批里,后者把前者刚翻开的状态扳回去。
 *
 * ⚠️ **不过滤 jailed** —— 官方下拉里 jailed validator 照列(只打红标),
 * 因为用户可能正需要从一个已监禁的 validator 解委托。
 */
export function ValidatorCombobox({
  options,
  value,
  onChange,
  disabled = false,
}: ValidatorComboboxProps): React.ReactElement {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const selected = options.find((option) => option.validator.address === value);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <CommandPrimitive label={t`Select a Validator`} shouldFilter loop>
        <PopoverTrigger asChild>
          <div
            className={cn(
              "bg-fill-2 hover:bg-fill rounded-container flex h-11 w-full items-center gap-2 px-3",
              disabled && "pointer-events-none opacity-50",
            )}
          >
            <CommandPrimitive.Input
              data-testid="staking-validator-select"
              value={search}
              onValueChange={setSearch}
              disabled={disabled}
              placeholder={selected?.validator.name ?? t`Select a Validator`}
              className={cn(
                "text-body min-w-0 flex-1 truncate bg-transparent outline-hidden",
                "placeholder:text-muted-foreground placeholder:font-medium",
                selected !== undefined &&
                  "text-foreground placeholder:text-foreground font-semibold placeholder:font-semibold",
              )}
            />
            <ChevronDown
              className={cn(
                "text-muted-foreground size-4 shrink-0 transition-transform",
                open && "rotate-180",
              )}
            />
          </div>
        </PopoverTrigger>

        <PopoverContent
          align="start"
          variant="bare"
          className="w-(--radix-popover-trigger-width) overflow-visible"
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
        >
          <CommandList>
            <CommandEmpty>{t`No validators found`}</CommandEmpty>
            {options.map(({ validator, amountText }) => (
              <CommandItem
                key={validator.address}
                value={validator.name}
                onSelect={() => {
                  onChange(validator.address);
                  setSearch("");
                  setOpen(false);
                }}
              >
                <Check
                  className={cn(
                    "size-4",
                    validator.address === value ? "opacity-100" : "opacity-0",
                  )}
                />
                <span className="truncate">{validator.name}</span>
                {validator.isJailed && (
                  <Badge variant="outline" color="red" className="ml-1">
                    {t`OFFLINE`}
                  </Badge>
                )}
                <span className="text-muted-foreground text-label ml-auto font-mono tabular-nums">
                  {`${amountText} HYPE`}
                </span>
              </CommandItem>
            ))}
          </CommandList>
        </PopoverContent>
      </CommandPrimitive>
    </Popover>
  );
}
