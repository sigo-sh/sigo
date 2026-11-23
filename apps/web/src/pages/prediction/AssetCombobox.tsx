/**
 * AssetCombobox — Tokens 与 Chains **共用**的可搜索选择器（uikit 的 popover + command 组合）。
 *
 * **为什么两列共用一个原语**：Tokens 实测 137 个不重复 symbol，不给搜索等于不可用；Chains 只有 13 条
 * 虽不必搜，但两套实现 = 两处要维护，且稿子两列本就视觉对称。
 *
 * **分组是链列表的刚需**（ADR-0081 决策 6）：链列表**恒全量**，分「支持当前币」与「切换后换币」两组
 * —— 收窄成只剩支持该币的链会让「选一条不收当前币的链 → 币被自动换掉」这条规则在 UI 上永远走不到。
 */
import { useState, type ReactElement } from "react";
import { useLingui } from "@lingui/react/macro";
import { Check, ChevronDown } from "lucide-react";

import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@sigla/uikit/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@sigla/uikit/ui/popover";

import { CoinDisc } from "./CoinDisc";

export interface AssetComboboxOption {
  /** 选中后回传给调用方的值（币 = symbol，链 = chainId）。 */
  readonly value: string;
  /** 屏幕上显示的名字，同时是**搜索匹配的对象**。 */
  readonly label: string;
  /** 圆盘取色 / 取字用的 key（币 = symbol，链 = 链名）。 */
  readonly discKey: string;
  /** 行右侧的附注（链档用来显示该链最小额）。 */
  readonly meta?: string;
  /** 分组 key；相邻同 key 的项归一组，标题由 `groupHeadings` 查表。省略 = 不分组。 */
  readonly group?: string;
}

export function AssetCombobox({
  label,
  headerRight,
  options,
  groupHeadings,
  value,
  onChange,
  searchPlaceholder,
  placeholder = "—",
  testId,
}: {
  /** 列标题（稿子：Tokens / Chains）。 */
  readonly label: ReactElement;
  /** 标题行右侧的附注槽（稿子：Chains 列右侧的 `Min $2`）。 */
  readonly headerRight?: ReactElement | undefined;
  readonly options: readonly AssetComboboxOption[];
  /** `option.group` → 组标题（做成 ReactNode 才能走 `<Trans>`，避免带插值的 tagged template）。 */
  readonly groupHeadings?: Readonly<Record<string, ReactElement>>;
  readonly value: string;
  readonly onChange: (next: string) => void;
  readonly searchPlaceholder: string;
  /** 未选中时触发器里的占位文案（稿子：`Select`）；省略回落到 `—`。 */
  readonly placeholder?: string;
  readonly testId: string;
}): ReactElement {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);

  const selected = options.find((o) => o.value === value);
  // 保序分组：照传入顺序切段，不重排（链的「响应顺序」是领域规则的一部分）。
  const groups = options.reduce<
    { readonly title: string | undefined; readonly items: AssetComboboxOption[] }[]
  >((acc, option) => {
    const tail = acc[acc.length - 1];
    if (tail !== undefined && tail.title === option.group) tail.items.push(option);
    else acc.push({ title: option.group, items: [option] });
    return acc;
  }, []);

  return (
    <div className="flex min-w-0 flex-col gap-[7px]">
      <div className="text-muted-foreground text-label flex h-4 items-center justify-between font-semibold">
        {label}
        {headerRight}
      </div>

      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            role="combobox"
            aria-expanded={open}
            data-testid={testId}
            className="bg-fill-2 hover:bg-fill rounded-container h-[46px] w-full justify-between gap-2 px-3"
          >
            <span className="flex min-w-0 items-center gap-2">
              {selected !== undefined && <CoinDisc label={selected.discKey} size={22} />}
              {/* 选中 = 前景 + 600；未选 = 稿子的 muted 占位（`T.text3` + 500）。 */}
              <span
                className={cn(
                  "text-body-lg truncate",
                  selected === undefined
                    ? "text-muted-foreground font-medium"
                    : "text-foreground font-semibold",
                )}
              >
                {selected?.label ?? placeholder}
              </span>
            </span>
            <ChevronDown
              className={cn(
                "text-muted-foreground size-4 shrink-0 transition-transform",
                open && "rotate-180",
              )}
            />
          </Button>
        </PopoverTrigger>

        <PopoverContent align="start" className="w-(--radix-popover-trigger-width)">
          {/* `overflow-visible`：cmdk 默认 `overflow-hidden`，会把下面 `CommandList` 撑出去的负外边距裁掉。
              圆角裁剪由 `PopoverContent` 自带的 `overflow-clip` 承担，这里放开不影响外观。 */}
          <Command className="overflow-visible">
            <CommandInput placeholder={searchPlaceholder} className="text-body" />
            {/* 滚动条挂在本元素右边缘，而面板有 `p-1.5` ⇒ 直接用会离边 6px。
                `-mx-1.5` 把滚动容器撑满到面板内沿（滚动条贴边），`px-1.5` 把内容推回原位
                ⇒ 列表项与搜索框的对齐**一像素不变**。 */}
            <CommandList className="-mx-1.5 max-h-[290px] px-1.5">
              <CommandEmpty className="text-muted-foreground text-label py-6 text-center">
                {t`No match`}
              </CommandEmpty>
              {groups.map((group) => (
                <CommandGroup
                  key={group.title ?? "«none»"}
                  heading={group.title === undefined ? undefined : groupHeadings?.[group.title]}
                >
                  {group.items.map((option) => (
                    <CommandItem
                      // value 喂给 cmdk 做搜索匹配 ⇒ 用人看得见的 label，不是 chainId。
                      key={option.value}
                      value={option.label}
                      onSelect={() => {
                        onChange(option.value);
                        setOpen(false);
                      }}
                      className="rounded-container text-body h-10 gap-2.5 px-2.5"
                    >
                      <CoinDisc label={option.discKey} size={20} />
                      <span className="flex-1 truncate font-medium">{option.label}</span>
                      {option.meta !== undefined && (
                        <span className="text-muted-foreground text-label font-mono font-medium tabular-nums">
                          {option.meta}
                        </span>
                      )}
                      {option.value === value && <Check className="size-[15px] shrink-0" />}
                    </CommandItem>
                  ))}
                </CommandGroup>
              ))}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
