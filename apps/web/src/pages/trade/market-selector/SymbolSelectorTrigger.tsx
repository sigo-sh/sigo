/**
 * SymbolSelector 触发器：MarketHeader 头部点击区域 → 弹出 SymbolSelectorContent。
 * - 支持全局 Cmd/Ctrl+K 切换打开（键位定义见 useSymbolKeyboardNav）
 * - key 锁当前定位串（切币后 popover 整体重建，自动归位）
 * - 名字 / logo / 定位串读当前 kind 的 Market Identity 投影（ADR-0180 §5）；按 kind 只挂一个子组件，
 *   只订阅当前 kind 的 context
 */
import { useState, type ReactNode } from "react";

import type { MarketIdentity } from "@sigla/market-selector";
import { useActiveOutcomeMarketIdentity } from "@sigla/outcome";
import { useActiveMarket, useActivePerpMarketIdentity } from "@sigla/perps";
import { ACTIVE_MARKET_DATA_DEMAND, type MarketKind } from "@sigla/shared-kernel";
import { useActiveSpotMarketIdentity, useSpotTokenSymbolByIndex } from "@sigla/spot";
import { cn } from "@sigla/uikit/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@sigla/uikit/ui/popover";

import { AssetLogo } from "../../../platform/asset-branding/AssetLogo";
import { currentMarketLogo } from "../../../platform/asset-branding/identity";
import { DexBadge } from "../DexBadge";
import { useSelectTradeMarket } from "../useSelectTradeMarket";
import { CoinAvatar } from "./cells";
import { SymbolSelectorContent } from "./SymbolSelectorContent";
import { useSymbolSelectorHotkey } from "./useSymbolKeyboardNav";

interface SymbolSelectorTriggerProps {
  readonly kind: MarketKind;
}

export function SymbolSelectorTrigger({ kind }: SymbolSelectorTriggerProps) {
  switch (kind) {
    case "perp":
      return <PerpSymbolSelectorTrigger />;
    case "spot":
      return <SpotSymbolSelectorTrigger />;
    case "outcome":
      return <OutcomeSymbolSelectorTrigger />;
    default: {
      const exhaustive: never = kind;
      return exhaustive;
    }
  }
}

const HEADLINE_NAME = "shrink-0 text-headline leading-6.75 font-normal";

function PerpSymbolSelectorTrigger() {
  const identity = useActivePerpMarketIdentity({
    tokenSymbolByIndex: useSpotTokenSymbolByIndex(ACTIVE_MARKET_DATA_DEMAND),
  });
  const market = useActiveMarket();
  return (
    <SymbolSelectorTriggerFrame
      kind="perp"
      identity={identity}
      className="min-[1001px]:shrink-0"
      nameClassName={HEADLINE_NAME}
      badges={
        <>
          {market?.perpDex ? <DexBadge dex={market.perpDex} testId="market-dex-badge" /> : null}
          {market ? (
            <span
              data-testid="market-max-leverage"
              className="bg-fill text-foreground rounded-control text-label inline-flex cursor-default items-center justify-center px-1 py-0.5 leading-4 font-normal"
            >
              {market.maxLeverage}
              {"x"}
            </span>
          ) : null}
        </>
      }
    />
  );
}

function SpotSymbolSelectorTrigger() {
  return (
    <SymbolSelectorTriggerFrame
      kind="spot"
      identity={useActiveSpotMarketIdentity(ACTIVE_MARKET_DATA_DEMAND)}
      className="md:shrink-0"
      nameClassName={HEADLINE_NAME}
    />
  );
}

function OutcomeSymbolSelectorTrigger() {
  // outcome 名是整句问题：稿（09-29）降到 16 / 500 并截断，免得把行情条挤没
  return (
    <SymbolSelectorTriggerFrame
      kind="outcome"
      identity={useActiveOutcomeMarketIdentity(ACTIVE_MARKET_DATA_DEMAND)}
      className="md:shrink-0"
      nameClassName="max-w-90 truncate text-title leading-6 font-medium"
      showsNameTitle
    />
  );
}

interface SymbolSelectorTriggerFrameProps {
  readonly kind: MarketKind;
  readonly identity: MarketIdentity | null;
  readonly className: string;
  readonly nameClassName: string;
  readonly showsNameTitle?: boolean;
  readonly badges?: ReactNode;
}

function SymbolSelectorTriggerFrame({
  kind,
  identity,
  className,
  nameClassName,
  showsNameTitle = false,
  badges,
}: SymbolSelectorTriggerFrameProps) {
  const [open, setOpen] = useState(false);
  const selectTradeMarket = useSelectTradeMarket(kind);
  // 市场未解析：退化显示定位串（perp 由 coin 语法直接得名，不走这里）。
  const displayName = identity?.displayName ?? identity?.locator ?? "—";
  const logo = currentMarketLogo(identity?.logo ?? null);

  // ⌘K / Ctrl+K 在交易页任意位置开合选择器；打开即聚焦搜索（SymbolFilterBar 挂载时聚焦）。
  useSymbolSelectorHotkey(() => setOpen((prev) => !prev));

  return (
    <Popover key={identity?.locator} open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {/* eslint-disable-next-line no-restricted-syntax -- 触发器要 h-full 横排 logo、标题和 chevron。Button 任一档都是固定高度，套上会改顶栏行高 */}
        <button
          type="button"
          data-testid="market-symbol-trigger"
          className={cn(
            "rounded-container my-4 flex h-full items-center gap-1 px-2 outline-none",
            className,
          )}
        >
          {logo ? (
            <AssetLogo
              identity={logo.identity}
              size={28}
              fallback={<CoinAvatar coin={logo.fallbackSymbol} size={28} />}
            />
          ) : null}
          <div className="flex flex-col items-start justify-center gap-1">
            <div className="inline-flex items-center gap-1">
              <span
                data-testid="market-display-name"
                title={showsNameTitle ? displayName : undefined}
                className={cn("text-foreground", nameClassName)}
              >
                {displayName}
              </span>
              {badges}
              <span
                className={cn(
                  "text-muted-foreground ml-1 inline-flex h-2.5 w-2.5 items-center justify-center transition-transform",
                  open ? "rotate-180" : "",
                )}
              >
                <svg
                  width="10"
                  height="10"
                  viewBox="0 0 10 10"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M2 3.5l3 3 3-3" />
                </svg>
              </span>
            </div>
          </div>
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        data-testid="market-selector-dropdown"
        variant="bare"
        // eslint-disable-next-line no-restricted-syntax -- 特例:市场选择器在 max-md 下铺满全屏（h-100dvh/w-screen），此时它不再是浮层、圆角必须归零；这是响应式形态切换，不是绕开浮层几何契约
        className="h-140 max-h-140 w-195 max-w-[calc(100vw-16px)] max-md:h-[100dvh] max-md:max-h-none max-md:w-screen max-md:max-w-none max-md:rounded-none"
      >
        <SymbolSelectorContent
          open={open}
          onClose={() => setOpen(false)}
          currentCoin={identity?.locator ?? null}
          onSelectTarget={(target) => selectTradeMarket({ kind: target.kind, locator: target.key })}
        />
      </PopoverContent>
    </Popover>
  );
}
