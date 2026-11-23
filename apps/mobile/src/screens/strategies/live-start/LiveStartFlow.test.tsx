// 开实盘流程（SIGLA-2053，钉稿 `mobile-live-start`：step = checks / setup / confirm）：检查步逐条结果 + 修复链接，有和初始资金无关
// 的行没过就停在这一步；资金类（余额、单笔上限、当日额度）没过不拦，去设置步降资金（大佬 11-11 裁决）；设置步改资金即时校验；确认步
// 勾选风险确认后才能开，开成了进部署页，没开成留在确认步给一行原因。
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { strategyRuntimeSlot, type Deployment, type LiveStartReport } from "@sigla/strategy";
import {
  createTestStrategyOwnerSession,
  createTestStrategyRuntime,
  StrategyApiError,
} from "@sigla/strategy/testing";

import { LiveStartFlow } from "./LiveStartFlow";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  report: null as unknown,
  /** 检查步与开实盘走真 hook，接到 fake runtime 的这两个端点。 */
  getLiveStartChecks: vi.fn(),
  startLiveDeployment: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  navigate: vi.fn(),
  openTrade: vi.fn(),
  preventRemove: vi.fn(),
}));

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
}));
vi.mock("@lingui/react", () => {
  const translate = (
    d: { message?: string; id?: string; values?: Record<string, unknown> } | string,
  ) =>
    typeof d === "string"
      ? d
      : (d.message ?? d.id ?? "").replace(/\{(\w+)\}/g, (_, key: string) =>
          String(d.values?.[key] ?? ""),
        );
  // `<Plural>` 被 macro 展开成 `<Trans>`，复数值落在 `values` 里：替身按 one / other 两档展开，天数与笔数才断言得到
  const Trans = ({
    message,
    id,
    values,
  }: {
    message?: string;
    id?: string;
    values?: Record<string, number>;
  }) =>
    (message ?? id ?? "").replace(
      /\{(\w+), plural, one \{([^}]*)\} other \{([^}]*)\}\}/g,
      (_match, key: string, one: string, other: string) => {
        const count = values?.[key];
        return (count === 1 ? one : other).replace("#", String(count));
      },
    );
  return {
    Trans,
    useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" }, t: translate }),
  };
});
vi.mock("expo-router", () => ({
  useRouter: () => ({ push: mocks.push, replace: mocks.replace, navigate: mocks.navigate }),
}));
vi.mock("expo-router/react-navigation", () => ({
  usePreventRemove: mocks.preventRemove,
  useNavigation: () => ({ setOptions: vi.fn() }),
}));
vi.mock("../../../platform/market-picker/tradeTarget", () => ({
  useTradeTargetSelection: () => ({ open: mocks.openTrade, select: vi.fn() }),
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#888", success: "#0f0", destructive: "#f00", warning: "#fa0" }),
}));
vi.mock("../../../ui", () => ({
  BottomActionBar: "BottomActionBar",
  Button: "Button",
  Callout: "Callout",
  Card: "Card",
  Checkbox: "Checkbox",
  Coin: "Coin",
  Field: "Field",
  FieldError: "FieldError",
  FormScrollView: "FormScrollView",
  Header: "Header",
  Icon: "Icon",
  InfoSheet: "InfoSheet",
  LoadingPanel: "LoadingPanel",
  Row: "Row",
  SectionTitle: "SectionTitle",
  SettingsRow: "SettingsRow",
  Sheet: "Sheet",
  StatePanel: "StatePanel",
  Stat: "Stat",
  Tag: "Tag",
  toneClass: (tone: string | undefined) => (tone === undefined ? "" : `text-${tone}`),
  useSheetWith: () => ({
    present: vi.fn(() => Promise.resolve({ status: "cancelled" })),
    controller: { cancel: vi.fn() },
    subject: null,
  }),
}));

const SESSION = createTestStrategyOwnerSession();
const MASTER = `0x${"7fea".padEnd(36, "0")}d824`;

function report(overrides: {
  readonly checks?: LiveStartReport["checks"];
  readonly problems?: LiveStartReport["problems"];
  readonly blocked?: boolean;
  readonly failing?: LiveStartReport["failing"];
  readonly facts?: Partial<LiveStartReport["facts"]>;
  readonly fromDeploymentId?: string | null;
}): LiveStartReport {
  const pass = (code: LiveStartReport["checks"][number]["code"], capital = false) => ({
    code,
    status: "pass" as const,
    capital,
  });
  return {
    subject: {
      scriptId: "s-1",
      scriptName: "RSI Dip Buyer",
      versionId: "v-3",
      versionNumber: 3,
      versionCreatedAt: Date.UTC(2026, 10, 4),
      runConfigId: "rc-1",
      fromDeploymentId:
        overrides.fromDeploymentId === undefined ? "paper-1" : overrides.fromDeploymentId,
      config: {
        coin: "BTC",
        interval: "1h",
        leverage: 3,
        initialCapital: "1000",
        params: {},
        costs: { slippageBps: 5, hlFeeRate: "0.00045" },
      },
      maxDrawdownPct: "30",
    },
    checks: overrides.checks ?? [
      pass("backtested"),
      pass("approval_auto"),
      pass("delegation_active"),
      pass("bots_running"),
      pass("coin_flat"),
      pass("coin_free"),
      pass("balance", true),
      pass("order_limit", true),
      pass("leverage_limit"),
      pass("daily_limit", true),
      pass("deployment_slots"),
    ],
    problems: overrides.problems ?? [],
    blocked: overrides.blocked ?? false,
    failing: overrides.failing ?? { blocking: 0, capital: 0 },
    facts: {
      backtest: null,
      backtestSample: null,
      bot: {
        approvalMode: "auto",
        delegation: { status: "active", validUntil: Date.UTC(2027, 1, 4) },
        killSwitch: false,
        maxOrderNotionalUsd: "5000",
        maxDailyNotionalUsd: "10000",
        maxLeverage: 5,
      },
      account: {
        masterAddress: MASTER,
        network: "mainnet",
        position: "0",
        openOrders: 0,
        availableUsdc: "18962.11",
      },
      orderNotional: "3000",
      roundTripNotional: "6000",
      liveOnCoin: null,
      deployments: { active: 4, limit: 10 },
      ...overrides.facts,
    },
  };
}

/** 等 fake 端点与 React Query 落定。 */
async function flush() {
  for (let tick = 0; tick < 3; tick += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

let renderer: Root;
async function render(value: LiveStartReport) {
  mocks.report = value;
  const runtime = createTestStrategyRuntime({
    api: {
      getLiveStartChecks: mocks.getLiveStartChecks,
      startLiveDeployment: mocks.startLiveDeployment,
    },
  });
  renderer = createRoot({
    textComponentTypes: ["Text", "Tag", "Button", "FieldError", "Callout", "SectionTitle"],
  });
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={new QueryClient()}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(strategyRuntimeSlot, runtime),
          ]}
        >
          <LiveStartFlow
            session={SESSION}
            demand={ACTIVE_MARKET_DATA_DEMAND}
            source={
              value.subject.fromDeploymentId === null
                ? { versionId: "v-3", runConfigId: "rc-1" }
                : { fromDeploymentId: value.subject.fromDeploymentId }
            }
          />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  await flush();
}

const byTestId = (testID: string) =>
  renderer.container.queryAll((element) => element.props.testID === testID);
const one = (testID: string) => {
  const [found] = byTestId(testID);
  if (found === undefined) throw new Error(`no ${testID}`);
  return found;
};
const flatten = (node: TestInstance | string): string =>
  typeof node === "string" ? node : node.children.map(flatten).join("");
const press = async (testID: string) => {
  await act(async () => one(testID).props.onPress());
  await flush();
};
const type = async (testID: string, text: string) =>
  act(async () => one(testID).props.onChangeText(text));
const statusIcon = (code: string) =>
  one(`live-start-check-${code}`).queryAll((element) => element.type === "Icon")[0]!.props.name;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getLiveStartChecks.mockImplementation(() => Promise.resolve(mocks.report));
});

describe("开实盘检查步（SIGLA-2053）", () => {
  it("全部通过：逐条打勾、带上数字（余额、单笔上限、名额、主账户），Continue 进设置步", async () => {
    await render(report({}));

    expect(statusIcon("approval_auto")).toBe("checkmark-circle");
    expect(flatten(one("live-start-check-balance"))).toContain(
      "18,962.11 USDC available · 1,000 USDC needed",
    );
    expect(flatten(one("live-start-check-order_limit"))).toContain(
      "3,000 USD per order · limit 5,000 USD",
    );
    expect(flatten(one("live-start-check-deployment_slots"))).toContain("4 of 10");
    expect(flatten(one("live-start-group-account"))).toContain("Mainnet");
    expect(byTestId("live-start-ready")).toHaveLength(1);
    expect(one("live-start-continue").props.disabled).toBe(false);

    await press("live-start-continue");

    expect(byTestId("live-start-capital")).toHaveLength(1);
  });

  it("审批模式不是 Auto：那一行打叉、给修复链接去交易限额页；Continue 置灰", async () => {
    await render(
      report({
        checks: [{ code: "approval_auto", status: "fail", capital: false }],
        blocked: true,
        failing: { blocking: 1, capital: 0 },
        facts: {
          bot: {
            ...report({}).facts.bot!,
            approvalMode: "per_trade",
          },
        },
      }),
    );

    expect(statusIcon("approval_auto")).toBe("alert-circle");
    expect(byTestId("live-start-blocked")).toHaveLength(1);
    expect(one("live-start-continue").props.disabled).toBe(true);

    await press("live-start-fix-approval_auto");

    expect(mocks.push).toHaveBeenCalledWith("/bot-trading-policy");
  });

  it("只有资金类没过（余额不够、当日额度警告）：不拦 Continue；修复链接 Change capital 直接到设置步", async () => {
    await render(
      report({
        checks: [
          { code: "balance", status: "fail", capital: true },
          { code: "daily_limit", status: "warn", capital: true },
        ],
        failing: { blocking: 0, capital: 1 },
        facts: { account: { ...report({}).facts.account!, availableUsdc: "620" } },
      }),
    );

    expect(statusIcon("balance")).toBe("alert-circle");
    expect(statusIcon("daily_limit")).toBe("warning-outline");
    expect(one("live-start-continue").props.disabled).toBe(false);

    await press("live-start-fix-balance");

    expect(byTestId("live-start-capital")).toHaveLength(1);
  });

  it("Bot 读不到：只出读得到的行，原因单列，可以重试；Continue 置灰", async () => {
    await render(
      report({
        checks: [
          { code: "backtested", status: "pass", capital: false },
          { code: "coin_free", status: "pass", capital: false },
          { code: "deployment_slots", status: "pass", capital: false },
        ],
        problems: [{ code: "bot_unavailable", message: "Bot is not ready; try again later" }],
        blocked: true,
        facts: { bot: null, account: null },
      }),
    );

    expect(byTestId("live-start-check-approval_auto")).toHaveLength(0);
    expect(flatten(one("live-start-problems"))).toContain("Couldn’t reach your bots");
    expect(one("live-start-continue").props.disabled).toBe(true);

    // 「Try again」在 Callout 的 footer 槽里（替身 Callout 不渲染槽位）
    expect(mocks.getLiveStartChecks).toHaveBeenCalledTimes(1);
    await act(async () => one("live-start-problems").props.footer.props.onPress());
    await flush();

    expect(mocks.getLiveStartChecks).toHaveBeenCalledTimes(2);
  });
});

describe("开实盘设置步与确认步（SIGLA-2053）", () => {
  async function toSetup(value = report({})) {
    await render(value);
    await press("live-start-continue");
  }

  it("改初始资金即时校验：超过可用余额、超过单笔上限都标红并挡 Review；回撤上限只收 5–90", async () => {
    await toSetup();

    await type("live-start-capital", "20000");
    expect(flatten(one("live-start-capital-error"))).toBe("More than your available balance");
    expect(one("live-start-review").props.disabled).toBe(true);

    await type("live-start-capital", "2000");
    expect(flatten(one("live-start-capital-error"))).toBe(
      "Initial capital × 3 is over your 5,000 USD per-order limit",
    );

    await type("live-start-capital", "1500");
    expect(byTestId("live-start-capital-error")).toHaveLength(0);
    await type("live-start-drawdown", "95");
    expect(byTestId("live-start-drawdown-error")).toHaveLength(1);
    expect(one("live-start-review").props.disabled).toBe(true);

    await type("live-start-drawdown", "25");
    expect(one("live-start-review").props.disabled).toBe(false);
  });

  it("确认步：不勾风险确认不能开；勾上后照抄模拟部署开实盘，带上改过的资金与回撤上限，开成了进部署页", async () => {
    mocks.startLiveDeployment.mockResolvedValue({ id: "live-1" } as Deployment);
    await toSetup();
    await type("live-start-capital", "1500");
    await type("live-start-drawdown", "25");
    await press("live-start-review");

    expect(one("live-start-submit").props.disabled).toBe(true);

    await press("live-start-ack");
    await press("live-start-submit");

    expect(mocks.startLiveDeployment).toHaveBeenCalledWith({
      mode: "live",
      fromDeploymentId: "paper-1",
      capital: "1500",
      maxDrawdownPct: "25",
    });
    expect(mocks.replace).toHaveBeenCalledWith({
      pathname: "/strategy-deployment",
      params: { id: "live-1" },
    });
  });

  it("所用回测样本偏少（SIGLA-2271）：确认步提示只覆盖几天、几笔，多一项确认，两项都勾上才能开", async () => {
    mocks.startLiveDeployment.mockResolvedValue({ id: "live-1" } as Deployment);
    await toSetup(report({ facts: { backtestSample: { days: 49, tradeCount: 1, small: true } } }));
    await press("live-start-review");

    const hint = one("live-start-small-sample");
    expect(hint.props.title).toBe("Small backtest sample");
    expect(flatten(hint)).toBe(
      "This backtest only covers 49 days and 1 trade, so its results have limited value.",
    );

    await press("live-start-ack");
    expect(one("live-start-submit").props.disabled).toBe(true);
    await press("live-start-sample-ack");
    expect(one("live-start-submit").props.disabled).toBe(false);

    await press("live-start-submit");
    expect(mocks.startLiveDeployment).toHaveBeenCalledTimes(1);
  });

  it("所用回测样本够（SIGLA-2271）：不提示、不多一项确认", async () => {
    await toSetup(
      report({ facts: { backtestSample: { days: 120, tradeCount: 40, small: false } } }),
    );
    await press("live-start-review");

    expect(byTestId("live-start-small-sample")).toHaveLength(0);
    expect(byTestId("live-start-sample-ack")).toHaveLength(0);
    await press("live-start-ack");
    expect(one("live-start-submit").props.disabled).toBe(false);
  });

  it("确认步返回设置步改了资金：风险确认要重勾", async () => {
    await toSetup();
    await press("live-start-review");
    await press("live-start-ack");
    expect(one("live-start-submit").props.disabled).toBe(false);

    // 页头返回被 usePreventRemove 拦下，回上一步
    const [, onBack] = mocks.preventRemove.mock.calls.at(-1)!;
    await act(async () => onBack({ data: { action: { type: "GO_BACK" } } }));
    await type("live-start-capital", "1200");
    await press("live-start-review");

    expect(one("live-start-submit").props.disabled).toBe(true);
  });

  it("从策略页进来（没有模拟部署可抄）：按版本 + 运行配置开", async () => {
    mocks.startLiveDeployment.mockResolvedValue({ id: "live-2" } as Deployment);
    await toSetup(report({ fromDeploymentId: null }));
    await press("live-start-review");
    await press("live-start-ack");
    await press("live-start-submit");

    expect(mocks.startLiveDeployment).toHaveBeenCalledWith({
      mode: "live",
      versionId: "v-3",
      runConfigId: "rc-1",
      capital: "1000",
      maxDrawdownPct: "30",
    });
  });

  it("没开成（设逐仓杠杆失败）：留在确认步，一行原因说明什么都没交易，按钮变 Try again", async () => {
    mocks.startLiveDeployment.mockRejectedValue(
      new StrategyApiError({ code: "set_leverage_failed", status: 422 }),
    );
    await toSetup();
    await press("live-start-review");
    await press("live-start-ack");
    await press("live-start-submit");

    expect(flatten(one("live-start-failure"))).toContain(
      "Leverage wasn’t set. Nothing was traded.",
    );
    expect(flatten(one("live-start-submit"))).toBe("Try again");
    expect(mocks.replace).not.toHaveBeenCalled();
  });
});
