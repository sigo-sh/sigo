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
  useChaseBoundaryPreference,
  useReadPerpsChaseActiveCount,
  useUserFees,
  type ChaseBoundaryDraft,
} from "@sigla/perps";
import { bindChaseBoundaryDraft } from "@sigla/perps/shell";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  useActiveSpotMarket,
  useSpotOrderTicket,
  type SpotMarket,
  type SpotOrderTicketController,
} from "@sigla/spot";
import { useMaxSlippageBps } from "@sigla/trade-settings";

import { webChaseBoundaryPlatform } from "@/account/components/account-activity/chase/chaseBoundaryStorage";

import {
  createOrderTicketScope,
  useOrderTicketContextValue,
  type OrderTicketContextSource,
  type OrderTicketScope,
} from "../orderTicketScope";

export interface SpotOrderTicketContextValue {
  readonly ticket: SpotOrderTicketController;
  readonly chaseBoundary: ChaseBoundaryDraft;
}

const SpotOrderTicketContext =
  createContext<OrderTicketContextSource<SpotOrderTicketContextValue> | null>(null);

export function SpotOrderTicketContextBoundary({
  value,
  children,
}: {
  readonly value: SpotOrderTicketContextValue | null;
  readonly children: ReactNode;
}): JSX.Element {
  return (
    <SpotOrderTicketContext.Provider value={{ direct: value }}>
      {children}
    </SpotOrderTicketContext.Provider>
  );
}

function ReadySpotOrderTicketProvider({
  market,
  scope,
}: {
  readonly market: SpotMarket;
  readonly scope: OrderTicketScope<SpotOrderTicketContextValue>;
}): null {
  const address = useMasterAddress();
  const maxSlippageBps = useMaxSlippageBps();
  const readOtherChaseActiveCount = useReadPerpsChaseActiveCount();
  const boundaryPreference = useChaseBoundaryPreference("spot-order", webChaseBoundaryPlatform);
  // HL `userFees` 的现货两档喂给票据；票据按方向叠加 builder fee 后发布本单适用费率。
  const fees = useUserFees(address, ACTIVE_MARKET_DATA_DEMAND).data;
  const ticket = useSpotOrderTicket({
    market,
    address,
    maxSlippageBps,
    // web 壳无屏级需求边界（交易页即唯一可见面），恒两样都要。
    demand: ACTIVE_MARKET_DATA_DEMAND,
    ...(fees?.spotTakerRate === undefined && fees?.spotMakerRate === undefined
      ? {}
      : {
          feeRates: {
            ...(fees.spotTakerRate === undefined ? {} : { takerRate: fees.spotTakerRate }),
            ...(fees.spotMakerRate === undefined ? {} : { makerRate: fees.spotMakerRate }),
          },
        }),
    readOtherChaseActiveCount,
    chaseBoundary: {
      enabled: boundaryPreference.enabled,
      unit: boundaryPreference.unit,
      value: boundaryPreference.value,
    },
  });
  // Context 只传稳定句柄，换算在交互时读取当前成品 BBO。
  const value = useMemo(() => {
    return createContextValue(ticket, boundaryPreference, market);
  }, [ticket, boundaryPreference, market]);
  useLayoutEffect(() => scope.publish(market.wsCoin, value), [scope, market.wsCoin, value]);
  return null;
}

function createContextValue(
  ticket: SpotOrderTicketController,
  boundaryPreference: ReturnType<typeof useChaseBoundaryPreference>,
  market: SpotMarket,
): SpotOrderTicketContextValue {
  const readBoundary = () =>
    bindChaseBoundaryDraft(boundaryPreference, {
      market,
      side: ticket.display.getSnapshot().fields.side,
      bbo: ticket.display.getSnapshot().fields.bbo,
    });
  return {
    ticket,
    chaseBoundary: {
      ...boundaryPreference,
      get canChangeUnit() {
        return readBoundary().canChangeUnit;
      },
      setUnit: (unit: ChaseBoundaryDraft["unit"]) => readBoundary().setUnit(unit),
    },
  };
}

export function SpotOrderTicketProvider({
  active,
  children,
}: {
  readonly active: boolean;
  readonly children: ReactNode;
}): JSX.Element {
  const market = useActiveSpotMarket(ACTIVE_MARKET_DATA_DEMAND);
  const [scope] = useState(() => createOrderTicketScope<SpotOrderTicketContextValue>());

  return (
    <SpotOrderTicketContext.Provider value={{ scope, owner: market?.wsCoin ?? null }}>
      {active && market ? (
        <ReadySpotOrderTicketProvider key="controller" market={market} scope={scope} />
      ) : null}
      <Fragment key="content">{children}</Fragment>
    </SpotOrderTicketContext.Provider>
  );
}

export function useSpotOrderTicketContext(): SpotOrderTicketContextValue {
  const value = useOrderTicketContextValue(useContext(SpotOrderTicketContext));
  if (value === null) throw new Error("Spot order ticket requires an active market");
  return value;
}

export function useOptionalSpotOrderTicketContext(): SpotOrderTicketContextValue | null {
  return useOrderTicketContextValue(useContext(SpotOrderTicketContext));
}
