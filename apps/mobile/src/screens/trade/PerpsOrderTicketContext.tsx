import { createContext, use, useMemo, useState, type ReactNode } from "react";

import {
  useChaseBoundaryPreference,
  useOrderTicket,
  useOrderTicketSelection,
  type ChaseBoundaryDraft,
  type ChaseBoundaryPreference,
  type PerpMarket,
  type PerpsOrderTicketController,
  type PerpsOrderTicketFields,
} from "@sigla/perps";
import { bindChaseBoundaryDraft } from "@sigla/perps/shell";
import type { Address } from "@sigla/shared-kernel";
import { useReadSpotChaseActiveCount } from "@sigla/spot";
import { useMaxSlippageBps } from "@sigla/trade-settings";

import { useScreenDemand } from "../../platform/navigation/screenDemandContext";
import { mobileChaseBoundaryPlatform } from "./chaseBoundarySession";
import { SizeFieldDisplayProvider, type SizeFieldSource } from "./sizeFieldDisplay";

interface PerpsOrderTicketContextValue {
  readonly controller: PerpsOrderTicketController;
  readonly inputRejection: PerpsOrderInputRejection | null;
  readonly chasePreference: ChaseBoundaryPreference;
  readonly market: PerpMarket;
  readonly interactionIdentity: string;
}

type DispatchOutcome = ReturnType<PerpsOrderTicketController["dispatch"]>;
type PerpsOrderInputRejection = Extract<
  DispatchOutcome,
  { readonly status: "rejected" }
>["rejection"];

interface InputRejectionState {
  readonly coin: string;
  readonly rejection: PerpsOrderInputRejection;
}

const PerpsOrderTicketContext = createContext<PerpsOrderTicketContextValue | null>(null);

export function useMobileOrderTicketController(
  market: PerpMarket,
  address: Address | undefined,
  chaseBoundary: ChaseBoundaryPreference,
): PerpsOrderTicketController {
  const demand = useScreenDemand();
  const maxSlippageBps = useMaxSlippageBps();
  // 全局五单 Chase 上限与现货合计（perps CONTEXT「追价单」）。
  const readOtherChaseActiveCount = useReadSpotChaseActiveCount();
  return useOrderTicket({
    market,
    address,
    maxSlippageBps,
    chaseBoundary,
    demand,
    readOtherChaseActiveCount,
  });
}

export function PerpsOrderTicketProvider({
  market,
  address,
  children,
}: {
  readonly market: PerpMarket;
  readonly address: Address | undefined;
  readonly children: ReactNode;
}) {
  // 距离**偏好**先建并喂进 controller（chase 守卫当轮就要读它），完整草稿再用 controller
  // 发布的 side / bbo 绑出来——单位换算需要参照价，而参照价只有 controller 知道。
  const boundaryPreference = useChaseBoundaryPreference("perps-order", mobileChaseBoundaryPlatform);
  const coreTicket = useMobileOrderTicketController(market, address, boundaryPreference);
  const coreDispatch = coreTicket.dispatch;
  const [inputRejectionState, setInputRejectionState] = useState<InputRejectionState | null>(null);
  // 包装唯一编辑口以呈现输入反馈；稳定句柄不携带高频展示数据。
  const ticket = useMemo<PerpsOrderTicketController>(
    () => ({
      ...coreTicket,
      dispatch: (intent) => {
        const outcome = coreDispatch(intent);
        if (outcome.status === "rejected") {
          setInputRejectionState({ coin: market.coin, rejection: outcome.rejection });
        } else if (outcome.inputFields.length > 0) {
          setInputRejectionState((current) =>
            current?.coin === market.coin && outcome.inputFields.includes(current.rejection.field)
              ? null
              : current,
          );
        }
        return outcome;
      },
    }),
    [coreTicket, coreDispatch, market.coin],
  );
  const inputRejection =
    inputRejectionState?.coin === market.coin ? inputRejectionState.rejection : null;
  // 正确性不能依赖 useMemo 的对象引用；primitive key 在 Release Compiler 重算时仍保持同一身份。
  const interactionIdentity = JSON.stringify([address ?? null, market.coin]);
  // 数量框显示口径（SIGLA-818）：和类型 + Provider + hook 住区块根的 `sizeFieldDisplay.tsx`
  // （现货复用同一份），这里只绑当前档输入与派生比例的读口——订阅由 hook 自己做，本 Provider
  // 不因逐字输入重渲（SIGLA-817）。
  const sizeFieldSource: SizeFieldSource = {
    subscribe: (listener) => ticket.display.subscribe(listener),
    readAmountValue: () => {
      const { orderBasis, sizeInput, valueInput, marginInput } =
        ticket.display.getSnapshot().fields;
      return orderBasis === "size" ? sizeInput : orderBasis === "value" ? valueInput : marginInput;
    },
    readPercent: () => ticket.display.getSnapshot().fields.sizeRatio,
  };

  return (
    <PerpsOrderTicketContext.Provider
      value={{
        controller: ticket,
        inputRejection,
        chasePreference: boundaryPreference,
        market,
        interactionIdentity,
      }}
    >
      <SizeFieldDisplayProvider identity={interactionIdentity} source={sizeFieldSource}>
        {children}
      </SizeFieldDisplayProvider>
    </PerpsOrderTicketContext.Provider>
  );
}

export function usePerpsOrderTicketContext(): PerpsOrderTicketController {
  const context = use(PerpsOrderTicketContext);
  if (context === null) throw new Error("Perps order ticket provider is missing");
  return context.controller;
}

export function usePerpsOrderTicketInteractionIdentity(): string {
  const context = use(PerpsOrderTicketContext);
  if (context === null) throw new Error("Perps order ticket provider is missing");
  return context.interactionIdentity;
}

export function usePerpsOrderFields<K extends keyof PerpsOrderTicketFields>(
  keys: ReadonlyArray<K>,
): Pick<PerpsOrderTicketFields, K> {
  const ticket = usePerpsOrderTicketContext();
  return useOrderTicketSelection(
    ticket,
    (view) =>
      Object.fromEntries(keys.map((key) => [key, view.fields[key]])) as Pick<
        PerpsOrderTicketFields,
        K
      >,
  );
}

export function usePerpsChaseBoundary(): ChaseBoundaryDraft {
  const context = use(PerpsOrderTicketContext);
  if (context === null) throw new Error("Perps order ticket provider is missing");
  const fields = useOrderTicketSelection(context.controller, (view) => ({
    side: view.fields.side,
    bbo: view.fields.bbo,
  }));
  return bindChaseBoundaryDraft(context.chasePreference, { market: context.market, ...fields });
}

export function usePerpsOrderInputRejection(): PerpsOrderInputRejection | null {
  const context = use(PerpsOrderTicketContext);
  if (context === null) throw new Error("Perps order ticket provider is missing");
  return context.inputRejection;
}
