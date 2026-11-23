import {
  useLayoutEffect,
  useMemo,
  useState,
  type JSX,
  type ReactElement,
  type ReactNode,
} from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BigNumber from "bignumber.js";

import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import {
  spotRuntimeSlot,
  type SpotMarket,
  type SpotOrderReceipt,
  type SpotOrderTicketVars,
  type SpotRuntime,
} from "@sigla/spot";
import { SpotOrderTicketRuntime, type ResolveSpotOrderTicketInput } from "@sigla/spot/testing";
import { TooltipProvider } from "@sigla/uikit/ui/tooltip";

import { bindPlatformRuntime } from "@/boot/platformRuntime";
import { render as renderWithI18n } from "@/platform/i18n/renderWithI18n.fixture";

import { SpotOrderTicketContextBoundary } from "./SpotOrderTicketContext";

type SpotOrderTicketTestInput = Omit<
  Partial<Omit<ResolveSpotOrderTicketInput, "draft" | "market" | "attempted" | "writerReady">>,
  "chase"
> & {
  readonly chase?: Omit<NonNullable<ResolveSpotOrderTicketInput["chase"]>, "boundary">;
};

interface SpotOrderTicketTestProviderProps {
  readonly market: SpotMarket;
  readonly input?: SpotOrderTicketTestInput;
  /** 提交执行（壳测试用 `@sigla/spot/testing` 的 `createSpotTicketExecutor` 摆写口桩）。 */
  readonly execute?: (vars: SpotOrderTicketVars) => Promise<SpotOrderReceipt>;
  readonly isWriterReady?: boolean;
  readonly children?: ReactNode;
}

const notSentExecute = (): Promise<SpotOrderReceipt> =>
  Promise.resolve({
    status: "notSent",
    finality: "failed",
    tone: "error",
    code: "spot.notSent",
    params: {},
    errors: [],
  });

/** 壳测试只摆行情与账户边界，草稿、reducer 和 verdict 全走 Spot context 真实现。 */
export function SpotOrderTicketTestProvider({
  market,
  input,
  execute,
  isWriterReady = true,
  children,
}: SpotOrderTicketTestProviderProps): JSX.Element {
  const [boundaryEnabled, setBoundaryEnabled] = useState(false);
  const [boundaryUnit, setBoundaryUnit] = useState<"absolute" | "percent">("percent");
  const [boundaryValue, setBoundaryValue] = useState("");
  // 维持外部 runtime 的实例身份及订阅生命周期，不是缓存派生计算。
  const runtime = useMemo(() => {
    const { chase, ...inputWithoutChase } = input ?? {};
    const resolverInput: Omit<ResolveSpotOrderTicketInput, "draft" | "attempted" | "writerReady"> =
      {
        market,
        availableBase: new BigNumber("10"),
        availableQuote: new BigNumber("1000"),
        mid: "10",
        maxSlippageBps: 800,
        ...inputWithoutChase,
        ...(chase
          ? {
              chase: {
                ...chase,
                boundary: {
                  enabled: boundaryEnabled,
                  unit: boundaryUnit,
                  value: boundaryValue,
                },
              },
            }
          : {}),
      };
    return new SpotOrderTicketRuntime({
      identity: "fixture",
      read: () => resolverInput,
      isWriterReady: () => isWriterReady,
      execute: execute ?? notSentExecute,
    });
  }, [market, input, boundaryEnabled, boundaryUnit, boundaryValue, isWriterReady, execute]);
  useLayoutEffect(() => runtime.activate(), [runtime]);
  const ticket = runtime.controller;

  // AppRoot 在真实树里挂着 TooltipProvider；壳测试在这里复刻，
  // 免得每个渲染下单表单的用例各包一层（NumberField 的 labelTooltip 依赖它）。
  return (
    <TooltipProvider>
      <SpotOrderTicketContextBoundary
        value={{
          ticket,
          chaseBoundary: {
            enabled: boundaryEnabled,
            unit: boundaryUnit,
            value: boundaryValue,
            canChangeUnit: true,
            setValue: setBoundaryValue,
            setEnabled: setBoundaryEnabled,
            setUnit: setBoundaryUnit,
          },
        }}
      >
        {children}
      </SpotOrderTicketContextBoundary>
    </TooltipProvider>
  );
}

/**
 * `spotRuntime` 给了就把树挂到 registry（平台 runtime + 该 spot runtime，`@sigla/spot/testing` 的
 * `createTestSpotRuntime`）与 React Query 下：被测面板里的 spot 读 hook 走真实现。
 */
export function renderWithSpotOrderTicket(
  ui: ReactElement,
  props: Omit<SpotOrderTicketTestProviderProps, "children"> & {
    readonly spotRuntime?: SpotRuntime;
  },
) {
  const { spotRuntime, ...ticketProps } = props;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrap = (element: ReactElement) => {
    const ticket = (
      <SpotOrderTicketTestProvider {...ticketProps}>{element}</SpotOrderTicketTestProvider>
    );
    if (spotRuntime === undefined) return ticket;
    return (
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider
          create={() => [bindPlatformRuntime(), bindRuntime(spotRuntimeSlot, spotRuntime)]}
        >
          {ticket}
        </RuntimeRegistryProvider>
      </QueryClientProvider>
    );
  };
  const view = renderWithI18n(wrap(ui));
  return {
    ...view,
    rerender: (next: ReactElement) => view.rerender(wrap(next)),
    /** 挂了 `spotRuntime` 时 spot 读 hook 用的 React Query 缓存（等元数据落地用）。 */
    queryClient,
  };
}
