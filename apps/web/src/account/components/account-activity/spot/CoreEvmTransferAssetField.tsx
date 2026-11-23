import { useLingui } from "@lingui/react/macro";
import BigNumber from "bignumber.js";

import type { CoreEvmTransferDirection } from "@sigla/funds";
import { withThousands } from "@sigla/shared-kernel";
import { maskBalance } from "@sigla/trade-settings";
import { cn } from "@sigla/uikit";
import { AssetAvatar } from "@sigla/uikit/ui/asset-avatar";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@sigla/uikit/ui/select";

import {
  usdcValueForDirection,
  type CoreEvmTransferAssetOption,
} from "./coreEvmTransferAssetOptions";

/**
 * 下拉估值格式同 Balances 表 USDC Value（`BalancesView.tsx` 的 `formatUsdc`，ROUND_DOWN；
 * 方向待官方对账复核，SIGLA-737 已标记未决——这里保持同一口径，不单独改判）。
 */
function formatUsdcValue(value: BigNumber): string {
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding, quote-format-gate/no-bare-rounding-mode -- 同 BalancesView.tsx formatUsdc，方向待官方实测
  return `$${withThousands(value.toFixed(2, BigNumber.ROUND_DOWN))}`;
}

const WELL_CLASS = "bg-fill-2 border-input-well-edge rounded-container border";

/** EVM Transfer 的币种卡（稿 Token Select：头像 + 符号）：候选只有一项时退化为不可展开的只读卡（同 Send 弹窗）。 */
export function CoreEvmTransferAssetField({
  selected,
  options,
  direction,
  maskBalances = false,
  onSelect,
}: {
  readonly selected: CoreEvmTransferAssetOption;
  readonly options: readonly CoreEvmTransferAssetOption[];
  /** 当前方向——决定下拉显示哪一侧（Spot / EVM）的估值。 */
  readonly direction: CoreEvmTransferDirection;
  /** Hide Balances 开关：下拉估值同 Balances 表一样打码（SIGLA-1293）。 */
  readonly maskBalances?: boolean;
  readonly onSelect: (option: CoreEvmTransferAssetOption) => void;
}) {
  const { t } = useLingui();
  const isSelectable = options.length > 1;
  return (
    <Select
      value={String(selected.asset.tokenIndex)}
      disabled={!isSelectable}
      onValueChange={(value) => {
        const next = options.find((option) => String(option.asset.tokenIndex) === value);
        if (next !== undefined) onSelect(next);
      }}
    >
      <SelectTrigger
        aria-label={t`Coin`}
        data-testid="core-evm-transfer-coin"
        hideIcon={!isSelectable}
        className={cn(
          WELL_CLASS,
          "hover:bg-fill-2 data-[state=open]:bg-fill-2 h-auto w-full gap-3 py-0 pr-3.5 pl-0 text-left whitespace-normal shadow-none disabled:opacity-100",
        )}
      >
        <span className="flex min-w-0 flex-1 items-center gap-3 py-[11px] pl-3.5">
          <AssetAvatar symbol={selected.coin} size={32} />
          <span className="text-foreground text-label leading-5 font-bold">{selected.coin}</span>
        </span>
      </SelectTrigger>
      {/* 下拉留在默认 body portal（同 Send 弹窗）：挂进 DialogContent 会让碰撞检测按错包含块。 */}
      <SelectContent align="start" className="w-(--radix-select-trigger-width)" disableMobileSheet>
        {options.map((option) => {
          const usdcValue = usdcValueForDirection(option, direction);
          return (
            <SelectItem
              key={option.asset.tokenIndex}
              value={String(option.asset.tokenIndex)}
              className="h-auto py-2"
              data-testid={`core-evm-transfer-coin-${option.asset.tokenIndex}`}
            >
              <span className="flex w-full items-center gap-2">
                <AssetAvatar symbol={option.coin} size={26} />
                <span className="text-label leading-[18px] font-bold">{option.coin}</span>
                <span className="text-muted-foreground text-label ml-auto pl-4 tabular-nums">
                  {maskBalance(
                    usdcValue === null ? "--" : formatUsdcValue(usdcValue),
                    maskBalances,
                  )}
                </span>
              </span>
            </SelectItem>
          );
        })}
      </SelectContent>
    </Select>
  );
}
