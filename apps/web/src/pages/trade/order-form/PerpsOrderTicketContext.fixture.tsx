import {
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type JSX,
  type ReactElement,
  type ReactNode,
} from "react";

import type { OrderSide, PerpsOrderReceipt, PerpsOrderTicketController } from "@sigla/perps";
import {
  orderDraftTestDriver,
  PerpMarket,
  PerpsOrderTicketRuntime,
  resolveOrderTicket,
  type ResolvePerpsOrderTicketInput,
} from "@sigla/perps/testing";
import { createDisplayPublisher } from "@sigla/shared-kernel";
import { TooltipProvider } from "@sigla/uikit/ui/tooltip";

import { render as renderWithI18n } from "@/platform/i18n/renderWithI18n.fixture";

import { PerpsOrderTicketContextBoundary } from "../PerpsOrderTicketContext";

interface PerpsOrderTicketTestProviderProps {
  readonly market: PerpMarket;
  readonly input?: Partial<Omit<ResolvePerpsOrderTicketInput, "draft" | "market" | "attempted">>;
  /** 写口替身：票据裁决通过后交给它（内核真路径是 OrderSubmitter / ChaseRunner → 回执）。 */
  readonly submit?: (side: OrderSide) => Promise<PerpsOrderReceipt>;
  /**
   * 激活 runtime，使成品动作的 run() 真跑（点下单走门 → 裁决 → 写口）。激活会按 market 同步草稿，
   * 故需 `seedOrderDraft(partial, market.coin)` 摆场景；只断言渲染的用例保持默认 false。
   */
  readonly live?: boolean;
  readonly children?: ReactNode;
}

const noop = () => undefined;
const DEFAULT_TEST_MARKET = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});
const blockedSubmit = (): Promise<PerpsOrderReceipt> =>
  Promise.resolve({
    status: "notSent",
    finality: "failed",
    tone: "error",
    code: "ticket.blocked",
    params: {},
  });

type FixtureResolverInput = Omit<ResolvePerpsOrderTicketInput, "draft" | "attempted">;

/** runtime 跨帧读最新一帧的行情 / 账户边界与写口（壳测试不经 provider 的 store 订阅）。 */
type FixtureSubmit = (side: OrderSide) => Promise<PerpsOrderReceipt>;

function createRuntimeBoundary(initialInput: FixtureResolverInput, initialSubmit: FixtureSubmit) {
  let input = initialInput;
  let submit = initialSubmit;
  return {
    read: () => input,
    submit: (side: OrderSide) => submit(side),
    update: (nextInput: FixtureResolverInput, nextSubmit: FixtureSubmit) => {
      input = nextInput;
      submit = nextSubmit;
    },
  };
}

/** 壳测试只在行情/账户边界摆值，草稿、reducer 与 verdict 全走 context 真实现。 */
export function PerpsOrderTicketTestProvider({
  market,
  input,
  submit,
  live = false,
  children,
}: PerpsOrderTicketTestProviderProps): JSX.Element {
  const draft = useSyncExternalStore(
    orderDraftTestDriver.subscribe,
    orderDraftTestDriver.read,
    orderDraftTestDriver.read,
  );
  const resolverInput = {
    draft,
    market,
    leverage: 10,
    marginMode: "cross" as const,
    isTradingModeAuthoritative: true,
    maxSlippageBps: 800,
    accountReadState: { status: "unavailable" as const },
    attempted: { buy: false, sell: false },
    ...input,
  };
  const resolved = resolveOrderTicket(resolverInput);
  const transitionContext = orderDraftTestDriver.createContext({
    ...resolverInput,
    canUseTradingMode:
      resolverInput.accountReadState.status === "unavailable" ||
      resolverInput.isTradingModeAuthoritative,
  });
  // runtime 实例跨帧稳定（成品动作的 run() 只认在场实例），每帧只刷新它读到的边界与写口。
  const [boundary] = useState(() => createRuntimeBoundary(resolverInput, submit ?? blockedSubmit));
  useLayoutEffect(() => {
    boundary.update(resolverInput, submit ?? blockedSubmit);
  });
  const [runtime] = useState(
    () =>
      new PerpsOrderTicketRuntime({
        identity: `fixture:${market.coin}`,
        read: boundary.read,
        execute: (vars) => boundary.submit(vars.side),
      }),
  );
  useLayoutEffect(() => (live ? runtime.activate() : undefined), [live, runtime]);
  const ticket: PerpsOrderTicketController = {
    runtime,
    display: createDisplayPublisher({
      ...resolved,
      isPending: false,
      isSubmitting: false,
      submissionPhase: null,
    }),
    dispatch: (intent) => orderDraftTestDriver.dispatch(intent, transitionContext),
    submit: submit ?? blockedSubmit,
  };

  // AppRoot 在真实树里挂着 TooltipProvider；壳测试在这里复刻，
  // 免得每个渲染下单表单的用例各包一层（NumberField 的 labelTooltip 依赖它）。
  return (
    <TooltipProvider>
      <PerpsOrderTicketContextBoundary
        value={{
          market,
          ticket,
          chaseBoundary: {
            enabled: false,
            unit: "absolute",
            value: "",
            canChangeUnit: false,
            setValue: noop,
            setEnabled: noop,
            setUnit: noop,
          },
        }}
      >
        {children}
      </PerpsOrderTicketContextBoundary>
    </TooltipProvider>
  );
}

export function renderWithPerpsOrderTicket(
  ui: ReactElement,
  props: Omit<PerpsOrderTicketTestProviderProps, "children"> = { market: DEFAULT_TEST_MARKET },
) {
  const wrap = (element: ReactElement) => (
    <PerpsOrderTicketTestProvider {...props}>{element}</PerpsOrderTicketTestProvider>
  );
  const view = renderWithI18n(wrap(ui));
  return { ...view, rerender: (next: ReactElement) => view.rerender(wrap(next)) };
}
