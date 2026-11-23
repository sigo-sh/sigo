import {
  createContext,
  Fragment,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type JSX,
  type ReactNode,
} from "react";

import { useMasterAddress } from "@sigla/account";
import {
  useActiveMarket,
  useChaseBoundaryPreference,
  useOrderTicket,
  type ChaseBoundaryDraft,
  type PerpMarket,
  type PerpsOrderTicketController,
} from "@sigla/perps";
import { bindChaseBoundaryDraft } from "@sigla/perps/shell";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { useReadSpotChaseActiveCount } from "@sigla/spot";
import { useMaxSlippageBps } from "@sigla/trade-settings";

import { webChaseBoundaryPlatform } from "@/account/components/account-activity/chase/chaseBoundaryStorage";

import {
  createOrderTicketScope,
  useOrderTicketContextValue,
  type OrderTicketContextSource,
  type OrderTicketScope,
} from "./orderTicketScope";

export interface PerpsOrderTicketContextValue {
  /** 本票为之建的那个 market：与 ticket 同源同快照，消费方读它而非另订活跃市场 store（否则可撕裂）。 */
  readonly market: PerpMarket;
  readonly ticket: PerpsOrderTicketController;
  readonly chaseBoundary: ChaseBoundaryDraft;
}

function createContextValue(
  ticket: PerpsOrderTicketController,
  preference: ReturnType<typeof useChaseBoundaryPreference>,
  market: PerpMarket,
): PerpsOrderTicketContextValue {
  const readBoundary = () => {
    const { side, bbo } = ticket.display.getSnapshot().fields;
    return bindChaseBoundaryDraft(preference, { market, side, bbo });
  };
  return {
    market,
    ticket,
    chaseBoundary: {
      enabled: preference.enabled,
      unit: preference.unit,
      value: preference.value,
      setEnabled: preference.setEnabled,
      setValue: preference.setValue,
      get canChangeUnit() {
        return readBoundary().canChangeUnit;
      },
      setUnit: (unit) => readBoundary().setUnit(unit),
    },
  };
}

const PerpsOrderTicketContext =
  createContext<OrderTicketContextSource<PerpsOrderTicketContextValue> | null>(null);

export function PerpsOrderTicketContextBoundary({
  value,
  children,
}: {
  readonly value: PerpsOrderTicketContextValue;
  readonly children: ReactNode;
}): JSX.Element {
  return (
    <PerpsOrderTicketContext.Provider value={{ direct: value }}>
      {children}
    </PerpsOrderTicketContext.Provider>
  );
}

function ReadyPerpsOrderTicketProvider({
  market,
  scope,
}: {
  readonly market: PerpMarket;
  readonly scope: OrderTicketScope<PerpsOrderTicketContextValue>;
}): null {
  const address = useMasterAddress();
  const maxSlippageBps = useMaxSlippageBps();
  const readOtherChaseActiveCount = useReadSpotChaseActiveCount();
  const boundaryPreference = useChaseBoundaryPreference("perps-order", webChaseBoundaryPlatform);
  const ticket = useOrderTicket({
    market,
    address,
    maxSlippageBps,
    // web 壳无屏级需求边界（交易页即唯一可见面），恒两样都要。
    demand: ACTIVE_MARKET_DATA_DEMAND,
    chaseBoundary: boundaryPreference,
    readOtherChaseActiveCount,
  });
  // 作用域只发布稳定句柄；Chase 换算在交互时取当前展示 BBO。
  const value = useMemo(
    () => createContextValue(ticket, boundaryPreference, market),
    [ticket, boundaryPreference, market],
  );
  useLayoutEffect(() => scope.publish(market.coin, value), [scope, market.coin, value]);
  return null;
}

export function PerpsOrderTicketProvider({
  active,
  children,
}: {
  readonly active: boolean;
  readonly children: ReactNode;
}): JSX.Element {
  const market = useActiveMarket();
  const [scope] = useState(() => createOrderTicketScope<PerpsOrderTicketContextValue>());

  return (
    <PerpsOrderTicketContext.Provider value={{ scope, owner: market?.coin ?? null }}>
      {active && market ? (
        <ReadyPerpsOrderTicketProvider key="controller" market={market} scope={scope} />
      ) : null}
      <Fragment key="content">{children}</Fragment>
    </PerpsOrderTicketContext.Provider>
  );
}

export function usePerpsOrderTicketContext(): PerpsOrderTicketContextValue {
  const value = useOrderTicketContextValue(useContext(PerpsOrderTicketContext));
  if (value === null) throw new Error("Perps order ticket requires an active market");
  return value;
}

export function useOptionalPerpsOrderTicketContext(): PerpsOrderTicketContextValue | null {
  return useOrderTicketContextValue(useContext(PerpsOrderTicketContext));
}
