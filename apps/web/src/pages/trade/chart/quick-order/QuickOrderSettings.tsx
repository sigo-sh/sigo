import type { JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import type { QuickOrderPreferences } from "@sigla/trade-settings";
import { Button } from "@sigla/uikit/ui/button";
import { Checkbox } from "@sigla/uikit/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";
import type { ChartToolbarAnchor } from "@sigla/widgets/tradingview";

// 开关行：勾选框在右、选中不铺底不变色，只有键盘 / hover 游标铺 accent；子菜单展开态同理不铺底。
// 子菜单箭头（最后一个 svg）去掉基座的 ml-auto，让勾选框贴右、箭头跟在它后面。
const menuItemClassName = [
  "gap-3 px-2.5 font-medium text-foreground",
  "data-[state=checked]:bg-transparent data-[state=checked]:font-medium data-[state=checked]:text-foreground data-[state=checked]:focus:bg-fill",
  "data-[state=open]:bg-transparent data-[state=open]:focus:bg-fill",
  "[&>svg:last-child]:ml-0 [&>svg:last-child]:text-muted-foreground",
].join(" ");

interface QuickOrderSettingsProps {
  readonly anchor: ChartToolbarAnchor | null;
  readonly preferences: QuickOrderPreferences;
  readonly portalContainer?: HTMLElement | null | undefined;
  readonly onClose: () => void;
  readonly onEnabledChange: (enabled: boolean) => void;
  readonly onFloatingEnabledChange: (enabled: boolean) => void;
  readonly onPlusEnabledChange: (enabled: boolean) => void;
}

export function QuickOrderSettings({
  anchor,
  preferences,
  portalContainer,
  onClose,
  onEnabledChange,
  onFloatingEnabledChange,
  onPlusEnabledChange,
}: QuickOrderSettingsProps): JSX.Element {
  const { t } = useLingui();

  return (
    <div
      className="pointer-events-none fixed z-50 size-px"
      style={{ left: anchor?.left ?? 0, top: anchor?.top ?? 0 }}
    >
      <DropdownMenu
        open={anchor !== null}
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size={null}
            tabIndex={-1}
            aria-label={t`Quick Order settings`}
            data-testid="quick-order-settings-anchor"
            className="size-px rounded-none p-0 opacity-0"
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          {...(portalContainer !== undefined ? { portalContainer } : {})}
          side="bottom"
          align="end"
          className="min-w-50"
        >
          <DropdownMenuGroup>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger
                role="menuitemcheckbox"
                aria-checked={preferences.enabled}
                data-testid="quick-order-options"
                className={menuItemClassName}
                onClick={() => {
                  onEnabledChange(!preferences.enabled);
                }}
              >
                <span>
                  <Trans>Quick Order</Trans>
                </span>
                <Checkbox
                  aria-hidden
                  tabIndex={-1}
                  size="md"
                  checked={preferences.enabled}
                  data-testid="quick-order-master"
                  className="pointer-events-none ml-auto"
                />
              </DropdownMenuSubTrigger>
              <DropdownMenuPortal container={portalContainer ?? undefined}>
                <DropdownMenuSubContent sideOffset={6} alignOffset={-6} className="min-w-44">
                  <DropdownMenuCheckboxItem
                    checked={preferences.plusEnabled}
                    className={menuItemClassName}
                    indicator={() => null}
                    onSelect={(event) => {
                      event.preventDefault();
                    }}
                    onCheckedChange={(checked) => {
                      onPlusEnabledChange(checked === true);
                    }}
                  >
                    <span>
                      <Trans>Plus Button</Trans>
                    </span>
                    <Checkbox
                      aria-hidden
                      tabIndex={-1}
                      size="md"
                      checked={preferences.plusEnabled}
                      className="pointer-events-none ml-auto"
                    />
                  </DropdownMenuCheckboxItem>
                </DropdownMenuSubContent>
              </DropdownMenuPortal>
            </DropdownMenuSub>
            <DropdownMenuCheckboxItem
              checked={preferences.floatingEnabled}
              className={menuItemClassName}
              indicator={() => null}
              onSelect={(event) => {
                event.preventDefault();
              }}
              onCheckedChange={(checked) => {
                onFloatingEnabledChange(checked === true);
              }}
            >
              <span>
                <Trans>Floating Window</Trans>
              </span>
              <Checkbox
                aria-hidden
                tabIndex={-1}
                size="md"
                checked={preferences.floatingEnabled}
                className="pointer-events-none ml-auto"
              />
              {/* 占住子菜单箭头的位置，让两行的勾选框竖向对齐 */}
              <span aria-hidden className="w-4 shrink-0" />
            </DropdownMenuCheckboxItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
