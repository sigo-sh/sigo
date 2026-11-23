import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type JSX,
  type ReactNode,
} from "react";

import { useMasterAddress } from "@sigla/account";
import {
  useActiveOutcomeMarket,
  useOutcomeOrderTicket,
  type OutcomeMarket,
  type OutcomeOrderTicketController,
  type OutcomeSide,
} from "@sigla/outcome";
import { useUserFees } from "@sigla/perps";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";

import {
  createOrderTicketScope,
  useOrderTicketContextValue,
  type OrderTicketContextSource,
  type OrderTicketScope,
} from "../orderTicketScope";

interface OutcomeOrderTicketContextValue {
  readonly ticket: OutcomeOrderTicketController;
}

const OutcomeOrderTicketContext =
  createContext<OrderTicketContextSource<OutcomeOrderTicketContextValue> | null>(null);

function ReadyOutcomeOrderTicketProvider({
  market,
  routeKey,
  routeSide,
  scope,
}: {
  readonly market: OutcomeMarket;
  readonly routeKey: string;
  readonly routeSide: OutcomeSide;
  readonly scope: OrderTicketScope<OutcomeOrderTicketContextValue>;
}): null {
  const address = useMasterAddress();
  // HL `userFees` 的现货两档喂给票据；票据按方向折算出 outcome 本单适用费率（SIGLA-1383）。
  const fees = useUserFees(address, ACTIVE_MARKET_DATA_DEMAND).data;
  // web 壳无屏级需求边界（交易页即唯一可见面），恒两样都要。
  const ticket = useOutcomeOrderTicket({
    market,
    address,
    demand: ACTIVE_MARKET_DATA_DEMAND,
    ...(fees?.spotTakerRate === undefined && fees?.spotMakerRate === undefined
      ? {}
      : {
          feeRates: {
            ...(fees.spotTakerRate === undefined ? {} : { takerRate: fees.spotTakerRate }),
            ...(fees.spotMakerRate === undefined ? {} : { makerRate: fees.spotMakerRate }),
          },
        }),
  });
  const lastRouteKey = useRef<string | null>(null);

  useEffect(() => {
    if (lastRouteKey.current === routeKey) return;
    lastRouteKey.current = routeKey;
    ticket.dispatch({ type: "clearAfterSubmit" });
    ticket.dispatch({ type: "chooseOutcomeSide", outcomeSide: routeSide });
  }, [routeKey, routeSide, ticket]);

  useLayoutEffect(
    () => scope.publish(String(market.outcomeId), { ticket }),
    [scope, market.outcomeId, ticket],
  );
  return null;
}

export function OutcomeOrderTicketProvider({
  active,
  children,
}: {
  readonly active: boolean;
  readonly children: ReactNode;
}): JSX.Element {
  const activeMarket = useActiveOutcomeMarket(ACTIVE_MARKET_DATA_DEMAND).market;
  const [scope] = useState(() => createOrderTicketScope<OutcomeOrderTicketContextValue>());

  return (
    <OutcomeOrderTicketContext.Provider
      value={{
        scope,
        owner: activeMarket ? String(activeMarket.outcomeMarket.outcomeId) : null,
      }}
    >
      {active && activeMarket ? (
        <ReadyOutcomeOrderTicketProvider
          key="controller"
          market={activeMarket.outcomeMarket}
          routeKey={`${activeMarket.outcomeMarket.outcomeId}:${activeMarket.side}`}
          routeSide={activeMarket.side}
          scope={scope}
        />
      ) : null}
      <Fragment key="content">{children}</Fragment>
    </OutcomeOrderTicketContext.Provider>
  );
}

export function useOutcomeOrderTicketContext(): OutcomeOrderTicketContextValue {
  const value = useOrderTicketContextValue(useContext(OutcomeOrderTicketContext));
  if (value === null) throw new Error("Outcome order ticket requires an active market");
  return value;
}

export function useOptionalOutcomeOrderTicketContext(): OutcomeOrderTicketContextValue | null {
  return useOrderTicketContextValue(useContext(OutcomeOrderTicketContext));
}
