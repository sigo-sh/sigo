import type { JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import type { AccountActivityMarketOption } from "@sigla/portfolio";
import { Checkbox } from "@sigla/uikit/ui/checkbox";

import type { AccountActivityControlKind } from "./accountActivityConfig";
import {
  MarketFilter,
  RoleFilter,
  SideFilter,
  TwapTypeFilter,
  TypeFilter,
} from "./panel/AccountActivityFilters";
import type { ActivityTabValue } from "./panel/useAccountActivityTab";
import type {
  AccountActivityPreferences,
  useAccountActivityPreferences,
} from "./useAccountActivityPreferences";

interface MarketOptionsByTable {
  readonly balances: ReadonlyArray<AccountActivityMarketOption>;
  readonly positions: ReadonlyArray<AccountActivityMarketOption>;
  readonly openOrders: ReadonlyArray<AccountActivityMarketOption>;
  readonly twap: ReadonlyArray<AccountActivityMarketOption>;
  readonly tradeHistory: ReadonlyArray<AccountActivityMarketOption>;
  readonly fundingHistory: ReadonlyArray<AccountActivityMarketOption>;
  readonly orderHistory: ReadonlyArray<AccountActivityMarketOption>;
}

interface AccountActivityControlsProps {
  readonly activeTab: ActivityTabValue;
  /** 宿主为当前 tab 配置的右侧控件（顺序固定为官方顺序，不随配置顺序变）。 */
  readonly controls: ReadonlySet<AccountActivityControlKind>;
  readonly preferences: AccountActivityPreferences;
  readonly marketOptions: MarketOptionsByTable;
  readonly updateTable: ReturnType<typeof useAccountActivityPreferences>["updateTable"];
  /** 当前 tab 的 Market（Balances 为 Asset）下拉是否提供「Active」（`offersActiveMarket`）。 */
  readonly canSelectActiveMarket: boolean;
}

export function AccountActivityControls({
  activeTab,
  controls,
  preferences,
  marketOptions,
  updateTable,
  canSelectActiveMarket,
}: AccountActivityControlsProps): JSX.Element | undefined {
  const { t } = useLingui();
  const { balances, positions, openOrders, twap, tradeHistory, fundingHistory, orderHistory } =
    preferences.tables;

  if (controls.size === 0) return undefined;
  const has = (kind: AccountActivityControlKind): boolean => controls.has(kind);

  if (activeTab === "balances") {
    return (
      <div className="flex flex-wrap items-center justify-end gap-2">
        {has("asset") && (
          <MarketFilter
            testId="account-activity-balances-asset"
            label={t`Asset`}
            value={balances.asset}
            options={marketOptions.balances}
            canSelectActive={canSelectActiveMarket}
            onChange={(asset) => updateTable("balances", { asset })}
          />
        )}
        {has("hideSmallBalances") && (
          <label className="text-muted-foreground text-label flex cursor-pointer items-center gap-1.5">
            <Checkbox
              checked={balances.hideSmallBalances}
              onCheckedChange={(value: boolean | "indeterminate") =>
                updateTable("balances", { hideSmallBalances: value === true })
              }
              data-testid="hide-small-balances"
            />
            <Trans>Hide Small Balances</Trans>
          </label>
        )}
      </div>
    );
  }

  if (activeTab === "positions") {
    return (
      <div className="flex flex-wrap items-center justify-end gap-2">
        {has("side") && (
          <SideFilter
            testId="account-activity-positions-side"
            variant="position"
            value={positions.side}
            onChange={(side) => updateTable("positions", { side })}
          />
        )}
        {has("market") && (
          <MarketFilter
            testId="account-activity-positions-market"
            label={t`Market`}
            value={positions.market}
            options={marketOptions.positions}
            canSelectActive={canSelectActiveMarket}
            onChange={(market) => updateTable("positions", { market })}
          />
        )}
      </div>
    );
  }

  if (activeTab === "orders") {
    return (
      <div className="flex flex-wrap items-center justify-end gap-2">
        {has("type") && (
          <TypeFilter
            testId="account-activity-open-orders-type"
            value={openOrders.type}
            onChange={(type) => updateTable("openOrders", { type })}
          />
        )}
        {has("side") && (
          <SideFilter
            testId="account-activity-open-orders-side"
            value={openOrders.side}
            onChange={(side) => updateTable("openOrders", { side })}
          />
        )}
        {has("market") && (
          <MarketFilter
            testId="account-activity-open-orders-market"
            label={t`Market`}
            value={openOrders.market}
            options={marketOptions.openOrders}
            canSelectActive={canSelectActiveMarket}
            onChange={(market) => updateTable("openOrders", { market })}
          />
        )}
      </div>
    );
  }

  if (activeTab === "twap") {
    return (
      <div className="flex flex-wrap items-center justify-end gap-2">
        {has("type") && (
          <TwapTypeFilter
            testId="account-activity-twap-type"
            value={twap.type}
            onChange={(type) => updateTable("twap", { type })}
          />
        )}
        {has("side") && (
          <SideFilter
            testId="account-activity-twap-side"
            value={twap.side}
            onChange={(side) => updateTable("twap", { side })}
          />
        )}
        {has("market") && (
          <MarketFilter
            testId="account-activity-twap-market"
            label={t`Market`}
            value={twap.market}
            options={marketOptions.twap}
            canSelectActive={canSelectActiveMarket}
            onChange={(market) => updateTable("twap", { market })}
          />
        )}
      </div>
    );
  }

  if (activeTab === "tradeHistory") {
    return (
      <div className="flex flex-wrap items-center justify-end gap-2">
        {has("type") && (
          <TypeFilter
            testId="account-activity-trade-history-type"
            value={tradeHistory.type}
            onChange={(type) => updateTable("tradeHistory", { type })}
          />
        )}
        {has("side") && (
          <SideFilter
            testId="account-activity-trade-history-side"
            value={tradeHistory.side}
            onChange={(side) => updateTable("tradeHistory", { side })}
          />
        )}
        {has("role") && (
          <RoleFilter
            testId="account-activity-trade-history-role"
            value={tradeHistory.role}
            onChange={(role) => updateTable("tradeHistory", { role })}
          />
        )}
        {has("market") && (
          <MarketFilter
            testId="account-activity-trade-history-market"
            label={t`Market`}
            value={tradeHistory.market}
            options={marketOptions.tradeHistory}
            canSelectActive={canSelectActiveMarket}
            onChange={(market) => updateTable("tradeHistory", { market })}
          />
        )}
        {has("aggregate") && (
          // 官方是勾选框（同 Hide Small Balances），不是开关。
          <label className="text-muted-foreground text-label flex cursor-pointer items-center gap-1.5">
            <Checkbox
              checked={tradeHistory.aggregate}
              onCheckedChange={(value: boolean | "indeterminate") =>
                updateTable("tradeHistory", { aggregate: value === true })
              }
              data-testid="account-activity-trade-history-aggregate"
            />
            <Trans>Aggregate</Trans>
          </label>
        )}
      </div>
    );
  }

  if (activeTab === "funding") {
    return (
      <div className="flex flex-wrap items-center justify-end gap-2">
        {has("side") && (
          // 资金费只有多空（官方选项 All / Long / Short）。
          <SideFilter
            testId="account-activity-funding-history-side"
            variant="position"
            value={fundingHistory.side}
            onChange={(side) => updateTable("fundingHistory", { side })}
          />
        )}
        {has("market") && (
          <MarketFilter
            testId="account-activity-funding-history-market"
            label={t`Market`}
            value={fundingHistory.market}
            options={marketOptions.fundingHistory}
            canSelectActive={canSelectActiveMarket}
            onChange={(market) => updateTable("fundingHistory", { market })}
          />
        )}
      </div>
    );
  }

  if (activeTab === "orderHistory") {
    return (
      <div className="flex flex-wrap items-center justify-end gap-2">
        {has("type") && (
          <TypeFilter
            testId="account-activity-order-history-type"
            value={orderHistory.type}
            onChange={(type) => updateTable("orderHistory", { type })}
          />
        )}
        {has("side") && (
          <SideFilter
            testId="account-activity-order-history-side"
            value={orderHistory.side}
            onChange={(side) => updateTable("orderHistory", { side })}
          />
        )}
        {has("market") && (
          <MarketFilter
            testId="account-activity-order-history-market"
            label={t`Market`}
            value={orderHistory.market}
            options={marketOptions.orderHistory}
            canSelectActive={canSelectActiveMarket}
            onChange={(market) => updateTable("orderHistory", { market })}
          />
        )}
      </div>
    );
  }

  return undefined;
}
