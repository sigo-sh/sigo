// 现货 order ticket 的挂载点。
//
// 🔴 **不再把订单类型钉死 `limit`、数量口径钉死 `size`**（SIGLA-594 / ADR-0117）：那两条 `useEffect`
// 是「形态基准 = web 现货」时代的产物，它们让下拉、单位键、TIF 全无处安放。现在类型与口径都归
// 内核草稿自己管，壳既不改写也不再拿 `isLimitReady && isSizeReady` 卡住 children。
import type { ReactNode } from "react";

import {
  useChaseBoundaryPreference,
  useReadPerpsChaseActiveCount,
  useUserFees,
} from "@sigla/perps";
import type { Address } from "@sigla/shared-kernel";
import { useSpotOrderTicket, type SpotMarket } from "@sigla/spot";
import { useMaxSlippageBps } from "@sigla/trade-settings";

import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { mobileChaseBoundaryPlatform } from "../chaseBoundarySession";
import { SizeFieldDisplayProvider, type SizeFieldSource } from "../sizeFieldDisplay";
import {
  SpotChaseBoundaryContext,
  SpotOrderTicketContext,
  SpotOrderTicketInteractionIdentityContext,
} from "../spotOrderTicketContext";

export function SpotOrderTicketProvider({
  market,
  address,
  children,
}: {
  readonly market: SpotMarket;
  readonly address: Address | undefined;
  readonly children: ReactNode;
}) {
  const demand = useScreenDemand();
  const maxSlippageBps = useMaxSlippageBps();
  // 全局五单 Chase 上限与永续合计（内核 `chaseActiveLimit`）；同侧去重只看本市场，不读永续会话。
  const readOtherChaseActiveCount = useReadPerpsChaseActiveCount();
  const boundaryPreference = useChaseBoundaryPreference("spot-order", mobileChaseBoundaryPlatform);
  // 现货费率档（HL `userFees` 的 spot 两档）喂给票据：确认页的费率档与本单预估费用由内核
  // `summarizeSpotOrderConfirmation` 算，壳不在渲染层乘。摘要行读的是同一个 query。
  const fees = useUserFees(address, demand).data;
  const ticket = useSpotOrderTicket({
    market,
    address,
    maxSlippageBps,
    demand,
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
  // 正确性不能依赖 useMemo 的对象引用；primitive key 在 Release Compiler 重算时仍保持同一身份。
  const interactionIdentity = JSON.stringify([address ?? null, market.wsCoin]);
  // React Compiler 自己缓存这个字面量，不手写 useMemo（ADR-0020 / react-doctor 硬规则）。
  const chaseBoundary = { preference: boundaryPreference, market };
  // 数量框显示口径（SIGLA-818 产出，SIGLA-819 复用）：共享件住区块根，这里只绑现货当前档
  // （无 margin 档，只有 size / value）的读口。订阅由 hook 自己做——本 Provider 与它往上的
  // context 维持零输入订阅，价格框等不消费显示口径的兄弟面不被逐字输入拖着重渲。
  const sizeFieldSource: SizeFieldSource = {
    subscribe: (listener) => ticket.display.subscribe(listener),
    readAmountValue: () => {
      const { orderBasis, sizeInput, valueInput } = ticket.display.getSnapshot().fields;
      return orderBasis === "size" ? sizeInput : valueInput;
    },
    readPercent: () => ticket.display.getSnapshot().fields.sizeRatio,
  };

  return (
    <SpotOrderTicketInteractionIdentityContext.Provider value={interactionIdentity}>
      <SpotOrderTicketContext.Provider value={ticket}>
        <SpotChaseBoundaryContext.Provider value={chaseBoundary}>
          <SizeFieldDisplayProvider identity={interactionIdentity} source={sizeFieldSource}>
            {children}
          </SizeFieldDisplayProvider>
        </SpotChaseBoundaryContext.Provider>
      </SpotOrderTicketContext.Provider>
    </SpotOrderTicketInteractionIdentityContext.Provider>
  );
}
