// 充值屏宿主测试：账户会话走 `@sigla/account/testing` 的 `TestAccountProvider`，funds 走 `TestFundsProvider`
// （真 `useDepositSession` / capability 选择 / Deposit Flow / Withdrawal Flow），不 mock 包根（ADR-0323 §5）。
// 外部 I/O 只在边界替身：钱包 EIP-1193 provider（签名 / 发交易）与 funds runtime 的 io 替身（钱包余额读、HL `/info`
// usdcRouting、Circle CCTP 费用、HyperUnit 报价 / 生成地址 / operations、LI.FI 报价与 USDT 兑换链端口）。USDT 兑换
// 跑真 `useUsdtSwapDeposit`（编排 + 真 runner），只替身报价与链端口。
import { act, createElement, type ReactNode } from "react";
import { QueryClient } from "@tanstack/react-query";
import BigNumber from "bignumber.js";
import { createRoot, type TestInstance } from "test-renderer";
import { decodeFunctionData, erc20Abi } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createTestSessionWallet, TestAccountProvider } from "@sigla/account/testing";
import type { FundingCapability, FundingRouteNetworkConfig } from "@sigla/funds";
import {
  depositFlowKey,
  depositFlowStore,
  resetFundsStores,
  TestFundsProvider,
  unitDepositAddressSession,
  withdrawalFlowKey,
  withdrawalFlowStore,
} from "@sigla/funds/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import { createTestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address, NetworkConfig } from "@sigla/shared-kernel";
import { spotRuntimeSlot, type SpotTokenMetadata } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";

import { platformRuntime } from "../../../boot/platformRuntime";
import { nativeSheetFake } from "../../../ui/testing";
import type { ArrivalBridgePhase } from "./arrivalBridge";
import { DepositPanel, DepositScreen } from "./DepositScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const MASTER = "0x7777777777777777777777777777777777777777" as Address;
const TX_HASH = "0xe32dde2da96950365d4984eb7d440abfc88053c15429797603bd09cc337991de" as const;
// BIP-173 testnet 向量（夹具网络 = testnet，Unit 地址按 `tb` 前缀校验格式）。
const UNIT_ADDRESS = "tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx";
const UNIT_ADDRESS_DRIFTED = "tb1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3q0sl5k7";

const mocks = vi.hoisted(() => ({
  // 夹具网络：USDT 兑换只在 mainnet 有 LI.FI config（`getUsdtSwapConfig`），兑换用例切 mainnet，其余 testnet。
  network: "testnet" as "testnet" | "mainnet",
  // HL `/info` usdcRouting 的 deposit 默认 route；`pending` = 读一直不回（route 停在 Legacy 占位）。
  usdcRouting: "cctp" as "cctp" | "legacy-bridge" | "pending",
  // Circle CCTP 费用读：`ready` = 0.2 USDC；`error` = 读失败（minUsdc 拿不到）。
  cctpFee: "ready" as "ready" | "error",
  // funds runtime 的钱包 USDC 余额读（按 route）：读到的 route 记进 `balanceRoutes`。
  balanceByRoute: { cctp: "38.8", "legacy-bridge": "8" } as Record<string, string>,
  balanceRoutes: [] as string[],
  // 钱包 EIP-1193 provider 收到的签名 / 发交易请求（缺省一直不回 = 钱包确认面 / 广播中）。
  walletRequest: vi.fn(
    (_method: string, _params: unknown): Promise<unknown> => new Promise(() => undefined),
  ),
  // Unit vendor：授权开关（夹具网络的 `getFundingVendorAuthorization`）+ 报价读态 + `/gen` 作答。
  unitAuthorized: false,
  unitQuotes: "ready" as "ready" | "pending",
  unitGen: { kind: "pending" } as
    { kind: "pending" } | { kind: "ok"; address: string } | { kind: "unusable" },
  // USDT 兑换充值发布门（夹具网络的 `isUsdtSwapEnabled` / 白名单）。
  usdtSwapEnabled: false,
  usdtAllowlist: ["0x7777777777777777777777777777777777777777"] as readonly string[],
  // USDT 兑换充值（SIGLA-880）：LI.FI 报价读（funds io `readUsdtSwapQuote`）与 Arbitrum 链端口（`usdtSwapChain`）
  // 替身；实现在下方 `resetUsdtSwapDoubles` 摆缺省、用例按需覆盖。
  usdtQuote: vi.fn(),
  usdtChain: {
    readUsdtBalance: vi.fn(),
    readUsdcBalance: vi.fn(),
    readAllowance: vi.fn(),
    sendApprove: vi.fn(),
    sendSwap: vi.fn(),
    waitForReceipt: vi.fn(),
  },
  // 充值来源 tx 回执（HyperEVM 回滚判据）：缺省一直不回。
  receiptStatus: "pending" as "pending" | "reverted",
  // HyperEVM route 资产解析（SIGLA-875）：默认空，个别用例注入真实 USDC token 触发该 route 发布。
  spotTokens: [] as readonly SpotTokenMetadata[],
  // `/deposit?asset=` 路由参数（SIGLA-887）。
  params: {} as { asset?: string },
  // 离开护栏（SIGLA-888）：真实 `useFundingLeaveGuard` 跑在各面板里，只替身导航那一层。
  usePreventRemove: vi.fn(),
  routerBack: vi.fn(),
  // master 钱包托管形态（SIGLA-920）：默认非静默签名器（phone）⇒ 走输金额手动签分支；
  // 静默签名器用例改成 "local" 走 B1 地址 + 到账自动桥；null = master 钱包未就绪（SIGLA-921）。
  masterCustody: "phone" as "local" | "phone" | null,
  autoDepositPhase: "need-funds" as ArrivalBridgePhase,
  autoDepositError: null as Error | null,
  autoDepositOptions: null as {
    enabled: boolean;
    wallet: { address: string } | null;
  } | null,
  autoDepositReset: vi.fn(),
  arrivalBridge: vi.fn(),
}));

const networkConfig = vi.hoisted(
  () =>
    ({
      getCurrentNetwork: () => mocks.network,
      getEndpoint: () => "https://api.hl.test",
      getChainId: () => 421_614,
      // Withdrawal Flow 视图的 HL 历史链接。
      getExplorerAddressUrl: (address: string) => `https://explorer.example/address/${address}`,
      getRpcUrl: () => "https://rpc.example",
      getUsdcDecimals: () => 6,
      getMinDepositUsdc: () => "5",
      getCircleUsdcAddress: () => "0x1111111111111111111111111111111111111111",
      getCctpExtensionAddress: () => "0x2222222222222222222222222222222222222222",
      getCctpForwarderAddress: () => "0x3333333333333333333333333333333333333333",
      getCoreDepositWalletAddress: () => "0x4444444444444444444444444444444444444444",
      getHyperEvmUsdcAddress: () => "0x5555555555555555555555555555555555555555",
      getHyperEvmRpcUrl: () => "https://hyperevm.example",
      getHyperEvmChainId: () => 998,
      getLegacyUsdcAddress: () => "0x5555555555555555555555555555555555555555",
      getLegacyBridgeAddress: () => "0x6666666666666666666666666666666666666666",
      isCctpFundingEnabled: () => true,
      // 夹具即 testnet：Core↔EVM transfer mainnet fail closed（SIGLA-418）在这里放行，
      // 让本文件的 HyperEVM route 用例能真的解析出资产。
      isCoreEvmTransferEnabled: () => true,
      // Funding Capability 投影必读的 vendor 授权开关（SIGLA-871）；生产恒 false，用例按需打开以发布 Unit / USDT。
      getFundingVendorAuthorization: () => ({
        unit: mocks.unitAuthorized,
        usdtSwap: mocks.usdtSwapEnabled,
      }),
      // 夹具即 testnet：Unit 提现网络闸放行（mainnet fail closed 见 NetworkConfig.test）。
      isUnitWithdrawEnabled: () => true,
      getFundingLaunchAssets: () => null,
      // USDT 兑换充值发布门（SIGLA-880）：网络闸 + 放量白名单，用例按需打开。
      isUsdtSwapEnabled: () => mocks.usdtSwapEnabled,
      getUsdtSwapAllowlist: () => mocks.usdtAllowlist,
    }) satisfies FundingRouteNetworkConfig & {
      getEndpoint: () => string;
      getExplorerAddressUrl: (address: string) => string;
      getFundingVendorAuthorization: () => { unit: boolean; usdtSwap: boolean };
      isCoreEvmTransferEnabled: () => boolean;
      isUnitWithdrawEnabled: () => boolean;
      getFundingLaunchAssets: () => readonly string[] | null;
      isUsdtSwapEnabled: () => boolean;
      getUsdtSwapAllowlist: () => readonly string[] | null;
      getHyperEvmUsdcAddress: () => `0x${string}`;
    },
);

vi.mock("react-native", () => ({
  // 真 `Sheet`（ADR-0233）呈现前收键盘、按平台给底色。
  Keyboard: { dismiss: () => undefined },
  Platform: { OS: "ios" },
  ActivityIndicator: "ActivityIndicator",
  Linking: { openURL: vi.fn() },
  Pressable: "Pressable",
  Text: "Text",
  TextInput: "TextInput",
  View: "View",
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("react-native-qrcode-styled", () => ({ default: "QRCodeStyled" }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn(() => Promise.resolve(true)) }));
vi.mock("expo-router/react-navigation", () => ({
  usePreventRemove: mocks.usePreventRemove,
  useNavigation: () => ({ setOptions: vi.fn() }),
}));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => mocks.params,
  useRouter: () => ({ back: mocks.routerBack }),
}));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, index) => `${text}${part}${String(values[index] ?? "")}`, ""),
    i18n: {
      _: (descriptor: string | { id: string; message?: string }) =>
        typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
    },
  }),
}));
vi.mock("@lingui/react", () => ({
  useLingui: () => {
    const translate = (
      descriptor: string | { id: string; message?: string; values?: Record<string, unknown> },
    ) => {
      if (typeof descriptor === "string") return descriptor;
      const message = descriptor.message ?? descriptor.id;
      return message.replace(/\{(\w+)\}/g, (_, key: string) =>
        String(descriptor.values?.[key] ?? `{${key}}`),
      );
    };
    return {
      _: translate,
      t: (strings: TemplateStringsArray, ...values: unknown[]) =>
        strings.reduce((text, part, index) => `${text}${part}${String(values[index] ?? "")}`, ""),
      i18n: { _: translate },
    };
  },
}));
// 壳持有平台运行时（ADR-0323 §3）：面板与 funds hook 读的是同一个壳实例，这里把它换成用夹具 network 建的测试运行时。
vi.mock("../../../boot/platformRuntime", async () => {
  const { bindRuntime, platformRuntimeSlot } = await import("@sigla/runtime-registry");
  const { createTestPlatformRuntime } = await import("@sigla/shared-kernel/testing");
  const platformRuntime = createTestPlatformRuntime({
    network: networkConfig as unknown as NetworkConfig,
  });
  return {
    platformRuntime,
    bindPlatformRuntime: () => bindRuntime(platformRuntimeSlot, platformRuntime),
  };
});
// 到账桥入的轮询与相位归 ./useArrivalBridge（判据见 arrivalBridge.test / useArrivalBridge.test）；本文件只断言
// 宿主接线（enabled 门、签名钱包、phase 渲染、点「存入」）；桥 tx 上链写 Flow 归 funds headless。
vi.mock("./useArrivalBridge", () => ({
  useArrivalBridge: (options: { enabled: boolean; wallet: { address: string } | null }) => {
    mocks.autoDepositOptions = options;
    return {
      phase: mocks.autoDepositPhase,
      usdcBalance: new BigNumber("12.5"),
      error: mocks.autoDepositError,
      bridge: mocks.arrivalBridge,
      reset: mocks.autoDepositReset,
    };
  },
}));
vi.mock("../../../platform/auth/readIdentityContext", () => ({
  useReadIdentity: () => ({
    status: "authenticated",
    address: "0x7777777777777777777777777777777777777777",
  }),
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({
    primary: "primary",
    primaryForeground: "primaryForeground",
    shortWash: "shortWash",
    text3: "text3",
  }),
}));
vi.mock("../../../ui", async () => ({
  Icon: "Ionicons",
  Screen: "Screen",
  ...(await vi.importActual("../../../ui/foundation/fixedColors")),
  ...(await vi.importActual("../../../ui/primitives/qr-card/QrCard")),
  ...(await vi.importActual("../../../ui/patterns/bottom-action-bar/BottomActionBar")),
  ...(await vi.importActual("../../../ui/patterns/callout/Callout")),
  ...(await vi.importActual("../../../ui/primitives/field-error/FieldError")),
  ...(await vi.importActual("../../../ui/patterns/loading-panel/LoadingPanel")),
  ...(await vi.importActual("../../../ui/patterns/state-panel/StatePanel")),
  Spinner: "Spinner",
  useCopy: (
    await vi.importActual<typeof import("../../../ui")>("../../../ui/infra/use-copy/useCopy")
  ).useCopy,
  // 淡入 / 骨架替身只直通结构：动画本体走 Reanimated，jsdom 下 import 即炸（见 __mocks__/reanimatedMock.ts）。
  KeyedFadeIn: ({ children }: { children: ReactNode }) => createElement("View", null, children),
  Skeleton: "Skeleton",
  SkeletonBlocks: ({ children }: { children: ReactNode }) => createElement("View", null, children),
  // 资产 / 网络卡自持真 `Sheet`（ADR-0233，原生库走 `nativeSheetFake`）。
  ...(await vi.importActual("../../../ui/infra/sheet/Sheet")),
  ...(await vi.importActual("../../../ui/infra/sheet/useSheet")),
  ChoiceSheet: "ChoiceSheet",
  // 真 `Button` 会把 children 套进一层 `Text`（SIGLA-548 ①：变体色 / 字号 / 字重靠 RN 的 Text 继承
  // 发下去），替身跟着套——否则调用点交给它的裸字符串在 test-renderer 里撞 "Text strings must be
  // rendered within a <Text> component"。
  Button: ({ children, ...props }: { children: ReactNode }) =>
    createElement("Button", props, createElement("Text", null, children)),
  Header: ({ title, sub }: { title: string; sub?: ReactNode }) =>
    createElement("View", null, createElement("Text", null, title), sub),
  LineTabs: (props: Record<string, unknown>) => createElement("LineTabs", props),
  Chip: ({ children, ...props }: { children: ReactNode }) =>
    createElement("Chip", props, createElement("Text", null, children)),
  // 真 `Row` 把 label / value 排成一行；断言取 value 上的 testID，故替身也把两侧都印出来。
  Row: ({ label, value, testID }: { label: ReactNode; value: ReactNode; testID?: string }) =>
    createElement(
      "View",
      null,
      createElement("Text", null, label),
      createElement("Text", { testID }, value),
    ),
  Input: "TextInput",
  FormScrollView: "ScrollView",
  KEYBOARD_BOTTOM_OFFSET: 16,
}));
vi.mock("../../settings/account/setup/LoginGate", () => ({ LoginGate: "LoginGate" }));
// 收款硬门（SIGLA-1483）的判据与分支在 `@sigla/account` 的 receiveAccess 测试里；本文件只测门开之后的 Deposit 面。
vi.mock("../ReceiveGate", () => ({
  ReceiveGate: ({ children }: { children: React.ReactNode }) => children,
}));
// 分享 sheet 的卡面与导出管线各有单测（原生截图 / 分享模块 node 下无实现）；本文件只证按钮把
// 点击那一刻的 ready 地址交给它。
vi.mock("./UnitDepositShareSheet", () => ({ UnitDepositShareSheet: "UnitDepositShareSheet" }));
// 资产 sheet 行的形态归 FundingAssetChoice.test；这里只看卡交出的 props。
vi.mock("../FundingAssetSheet", () => ({ FundingAssetSheet: "FundingAssetSheet" }));
vi.mock("./EmbeddedDepositShareSheet", () => ({
  EmbeddedDepositShareSheet: "EmbeddedDepositShareSheet",
}));

function textContent(instance: TestInstance): string {
  return instance.children
    .map((child) => (typeof child === "string" ? child : textContent(child)))
    .join("");
}

function expectText(container: TestInstance, text: string): void {
  expect(container.queryAll((element) => textContent(element) === text).length).toBeGreaterThan(0);
}

function byTestId(container: TestInstance, testID: string): TestInstance | undefined {
  return container.queryAll((candidate) => candidate.props.testID === testID)[0];
}

function requireTestId(container: TestInstance, testID: string): TestInstance {
  const found = byTestId(container, testID);
  if (!found) throw new Error(`Missing testID=${testID}`);
  return found;
}

function requireElement(container: TestInstance, type: string): TestInstance {
  const element = container.queryAll((candidate) => candidate.type === type)[0];
  if (!element) throw new Error(`Missing ${type}`);
  return element;
}

interface NetworkSheetProps {
  readonly title: string;
  readonly value: string;
  readonly options: ReadonlyArray<{ value: string; label: string; description?: string }>;
  readonly onSelect: (routeId: string) => void;
}

/** 卡自持的原生 sheet 在树里呈现出的 body（替身只在呈现期间挂载 children）。 */
function presentedBody(container: TestInstance, type: string): TestInstance | undefined {
  return container.queryAll((element) => element.type === type)[0];
}

// 网络卡点开自持的 ChoiceSheet（SIGLA-918 · ADR-0233）：取呈现出的 body props；行本身的形态归 ChoiceSheet.test。
async function openNetworkSheet(container: TestInstance): Promise<NetworkSheetProps> {
  await act(async () => requireTestId(container, "deposit-network").props.onPress());
  const sheet = presentedBody(container, "ChoiceSheet");
  if (!sheet) throw new Error("network sheet not opened");
  return sheet.props as unknown as NetworkSheetProps;
}

async function pickNetwork(container: TestInstance, routeId: string): Promise<void> {
  const sheet = await openNetworkSheet(container);
  await act(async () => sheet.onSelect(routeId));
}

// ── 外部 I/O 边界替身 ──

const never = <T,>() => new Promise<T>(() => undefined);

/** HL `/info` usdcRouting 的 wire 作答（`cctp` / `bridge` 是 HL wire 字面量）；`pending` 一直不回。 */
function usdcRoutingWire() {
  if (mocks.usdcRouting === "pending") return never<never>();
  return Promise.resolve({
    depositRoute: mocks.usdcRouting === "legacy-bridge" ? "bridge" : "cctp",
    withdrawalRoute: "cctp",
  });
}

/** Circle CCTP 费用（human USDC）：`ready` = 0.2；`error` = 读失败（与 reader 拒收坏响应同口径）。 */
function cctpDepositFee() {
  if (mocks.cctpFee === "error") {
    return Promise.reject(new Error("Invalid Circle CCTP fee response"));
  }
  return Promise.resolve(new BigNumber("0.2"));
}

/** HyperUnit `/v2/estimate-fees` 报价表（已解码）：bitcoin 一档。 */
function unitVendorQuotes() {
  if (mocks.unitQuotes === "pending") return never<never>();
  return Promise.resolve({
    quotes: new Map([
      [
        "bitcoin",
        {
          depositFee: "0.00001",
          withdrawalFee: "0.00001",
          depositEta: "20m",
          withdrawalEta: "20m",
        },
      ],
    ]),
  });
}

/** HyperUnit `/gen` 作答（已解码）：pending 一直不回；unusable = status 非 OK、地址为空。 */
function unitGeneratedAddress() {
  const gen = mocks.unitGen;
  if (gen.kind === "pending") return never<never>();
  return Promise.resolve(
    gen.kind === "ok" ? { address: gen.address, status: "OK" } : { address: "", status: "ERROR" },
  );
}

/** master 句柄的 EIP-1193 provider：链 id 对齐 Arbitrum Sepolia，fee 读不到（交回钱包自估），其余交给用例。 */
const provider = {
  request: ({ method, params }: { method: string; params?: unknown }) => {
    if (method === "eth_chainId") return Promise.resolve(`0x${(421_614).toString(16)}`);
    if (method === "eth_getBlockByNumber") return Promise.reject(new Error("no block"));
    return mocks.walletRequest(method, params);
  },
};
const MASTER_WALLETS = {
  local: createTestSessionWallet(MASTER, "local", provider as never),
  phone: createTestSessionWallet(MASTER, "phone", provider as never),
};

// 平台 runtime 用壳的同一实例（夹具 network）；spot 元数据走 React Query，换用例清缓存。
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

beforeEach(() => {
  queryClient.clear();
  resetFundsStores();
  unitDepositAddressSession.clear();
  mocks.walletRequest.mockReset();
  mocks.walletRequest.mockImplementation(() => new Promise(() => undefined));
  mocks.balanceRoutes = [];
  mocks.routerBack.mockReset();
  mocks.network = "testnet";
  resetUsdtSwapDoubles();
});

// 纯函数拼树（不做 wrapper 组件）：React Compiler 会把读模块级 mocks 的 wrapper 记忆化。
function tree(node: ReactNode) {
  const custody = mocks.masterCustody;
  return (
    <TestAccountProvider
      account={MASTER}
      custody={custody}
      platform={platformRuntime}
      // Deposit Flow 的入账目的地按账户模式派生：真 `useAccountMode` 读 HL `userAbstraction` 替身。
      accountMode={{ info: { userAbstraction: () => Promise.resolve("default" as never) } }}
      overrides={custody === null ? {} : { masterWallet: MASTER_WALLETS[custody] }}
    >
      <TestFundsProvider
        queryClient={queryClient}
        io={{
          readWalletUsdcBalance: (route) => {
            mocks.balanceRoutes.push(route.id);
            return Promise.resolve(new BigNumber(mocks.balanceByRoute[route.id] ?? "0"));
          },
          readUsdcRouting: usdcRoutingWire,
          readCctpDepositFee: cctpDepositFee,
          readUnitVendorQuotes: unitVendorQuotes,
          readUnitGeneratedAddress: unitGeneratedAddress,
          readUnitOperations: () => Promise.resolve([]),
          readUsdtSwapQuote: (params) => mocks.usdtQuote(params),
          usdtSwapChain: {
            readUsdtBalance: () => mocks.usdtChain.readUsdtBalance(),
            readUsdcBalance: () => mocks.usdtChain.readUsdcBalance(),
            readAllowance: (spender) => mocks.usdtChain.readAllowance(spender),
            sendApprove: (spender, units) => mocks.usdtChain.sendApprove(spender, units),
            sendSwap: (transaction) => mocks.usdtChain.sendSwap(transaction),
            waitForReceipt: (hash) => mocks.usdtChain.waitForReceipt(hash),
          },
        }}
        depositSourceReceipts={{
          wait: () =>
            mocks.receiptStatus === "reverted"
              ? Promise.resolve("reverted")
              : new Promise(() => undefined),
        }}
      >
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(spotRuntimeSlot, createTestSpotRuntime({ tokens: mocks.spotTokens })),
            // 读源端口（useFundsAccountSources）的 perps 读与写后回读的 perps 腿走真 hook：充值方向不读账户摘要
            // （demand 恒 idle），空摆设的 fake runtime 即可。
            bindRuntime(perpsRuntimeSlot, createTestPerpsRuntime()),
          ]}
        >
          {node}
        </RuntimeRegistryProvider>
      </TestFundsProvider>
    </TestAccountProvider>
  );
}

/** 读源（io 替身 / runtime 读）经 React Query notifyManager（setTimeout 0）回推：给几拍真实时钟让读态稳定。 */
async function settle(rounds = 12) {
  for (let i = 0; i < rounds; i += 1) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  }
}

async function renderNode(node: ReactNode) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () => renderer.render(tree(node)));
  await settle();
  return renderer;
}

async function rerender(renderer: ReturnType<typeof createRoot>, node: ReactNode) {
  await act(async () => renderer.render(tree(node)));
  await settle();
}

async function typeAmount(container: TestInstance, value: string) {
  await act(async () => requireElement(container, "TextInput").props.onChangeText(value));
}

async function pressSubmit(container: TestInstance) {
  await act(async () => requireTestId(container, "deposit-submit").props.onPress());
  await settle();
}

/** 钱包收到的某个方法的请求参数（按调用顺序）。 */
function walletCalls(method: string): unknown[] {
  return mocks.walletRequest.mock.calls
    .filter(([called]) => called === method)
    .map(([, params]) => params);
}

const flowNetwork = () => platformRuntime.network.getCurrentNetwork();

/** 经真 store 把本账户的 Deposit Flow 推到某相位（生产由 `useDeposit` / 账本 / 回执检测写入）。 */
function seedDepositFlow(
  phase: "crediting" | "slow" | "credited",
  options: { routeId?: "cctp" | "hyperevm"; origin?: "wallet" | "receive-address" } = {},
) {
  const key = depositFlowKey(flowNetwork(), MASTER);
  const routeId = options.routeId ?? "cctp";
  const store = depositFlowStore.getState();
  store.begin(key, {
    amount: "10",
    asset: "USDC",
    sourceNetwork: routeId === "hyperevm" ? "hyperevm" : "arbitrum",
    routeId,
    origin: options.origin ?? "wallet",
    maxFeeUsdc: routeId === "cctp" ? "0.2" : "0",
    coreSystemAddress: null,
  });
  // slow = 入账中超过该 route 常规时长（cctp 阈值 3 分钟）。
  const submittedAt = phase === "slow" ? Date.now() - 10 * 60_000 : Date.now();
  store.dispatch(key, { type: "submitted", txHash: TX_HASH, submittedAt });
  if (phase === "credited") creditDepositFlow();
}

function creditDepositFlow() {
  depositFlowStore.getState().dispatch(depositFlowKey(flowNetwork(), MASTER), {
    type: "credited",
    credit: { ledgerHash: "0xledger", amount: "9.8", time: Date.now() },
  });
}

function storedDepositFlow() {
  return depositFlowStore.getState().flows[depositFlowKey(flowNetwork(), MASTER)];
}

/** 经真 store 摆一条本账户的 Withdrawal Flow；返回让它真实结束的那一步（生产由提现宿主 / 核实结论推进）。 */
function seedWithdrawalFlow(phase: "confirming" | "processing" | "arrived"): () => void {
  const key = withdrawalFlowKey(flowNetwork(), MASTER);
  const store = withdrawalFlowStore.getState();
  store.begin(key, {
    amount: "10",
    asset: "USDC",
    targetNetwork: "arbitrum",
    routeId: "cctp",
    master: MASTER,
    destination: MASTER,
    maxFeeUsdc: "0.2",
  });
  const now = Date.now();
  if (phase === "confirming") {
    store.dispatch(key, {
      type: "unconfirmed",
      signedNonce: "1",
      submittedAt: now,
      confirmingSince: now,
    });
    // 核实确认没发出 ⇒ Flow 结束。
    return () => withdrawalFlowStore.getState().dispatch(key, { type: "confirmedNotSent" });
  }
  store.dispatch(key, { type: "accepted", amount: "10", signedNonce: "1", submittedAt: now });
  const arrival = { txHash: TX_HASH, amount: "9.8", time: now, claimKey: `${TX_HASH}:0` };
  if (phase === "arrived") store.dispatch(key, { type: "arrived", arrival });
  return () => {
    // 到账后用户 Done ⇒ Flow 结束。
    if (phase === "processing")
      withdrawalFlowStore.getState().dispatch(key, { type: "arrived", arrival });
    withdrawalFlowStore.getState().dispatch(key, { type: "finished" });
  };
}

// 提交后的状态全读 `@sigla/funds` 的 Deposit Flow（ADR-0155，SIGLA-933）：到账按 HL 账本判定，
// 与 web 同一判据。mobile 阶段页 UI 未还原，沿用既有三段文字版。
describe("DepositPanel — 提交后状态读 Deposit Flow（SIGLA-933）", () => {
  beforeEach(() => {
    mocks.params = {};
    mocks.usdcRouting = "cctp";
    mocks.cctpFee = "ready";
    mocks.masterCustody = "phone";
  });

  it("没有 Flow ⇒ 铺表单", async () => {
    const renderer = await renderNode(<DepositPanel />);
    expect(requireTestId(renderer.container, "deposit-submit")).toBeTruthy();
    await act(async () => renderer.unmount());
  });

  it("signing ⇒ 仍是表单（签名进度由 CTA 的 Submitting… 承载）", async () => {
    const renderer = await renderNode(<DepositPanel />);
    await typeAmount(renderer.container, "10");
    // 钱包确认面不回（walletRequest 缺省一直 pending）：Flow 停在 signing。
    await pressSubmit(renderer.container);

    expect(storedDepositFlow()?.stage).toBe("signing");
    expect(requireTestId(renderer.container, "deposit-submit").props.disabled).toBe(true);
    expect(
      renderer.container.queryAll((element) => textContent(element) === "Waiting for credit…"),
    ).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  it("crediting ⇒ 等到账页，无收尾按钮", async () => {
    seedDepositFlow("crediting");
    const renderer = await renderNode(<DepositPanel />);

    expectText(renderer.container, "Waiting for credit…");
    expect(byTestId(renderer.container, "deposit-submit")).toBeUndefined();
    expect(renderer.container.queryAll((element) => element.type === "Button")).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  it("slow ⇒ 延迟说明 + Got it；Got it 走统一收尾退出本屏，未到账的 Flow 保留（finish 对其是 no-op）", async () => {
    seedDepositFlow("slow");
    const renderer = await renderNode(<DepositPanel />);

    expectText(renderer.container, "Deposit submitted");
    expectText(
      renderer.container,
      "Bridge credit may be delayed. Your balance will update automatically when it arrives.",
    );
    await act(async () => requireElement(renderer.container, "Button").props.onPress());
    expect(mocks.routerBack).toHaveBeenCalledOnce();
    expect(storedDepositFlow()?.stage).toBe("crediting");

    await act(async () => renderer.unmount());
  });

  it("slow 之后账本命中 ⇒ 自动转已到账页", async () => {
    seedDepositFlow("slow");
    const renderer = await renderNode(<DepositPanel />);
    expectText(renderer.container, "Deposit submitted");

    await act(async () => creditDepositFlow());
    await settle();
    expectText(renderer.container, "Deposit credited");

    await act(async () => renderer.unmount());
  });

  it("credited ⇒ 已到账页；Done 结束 Flow", async () => {
    seedDepositFlow("credited");
    const renderer = await renderNode(<DepositPanel />);

    expectText(renderer.container, "Deposit credited");
    expectText(renderer.container, "You can trade now.");
    await act(async () => requireElement(renderer.container, "Button").props.onPress());
    expect(storedDepositFlow()).toBeUndefined();
    expect(mocks.routerBack).toHaveBeenCalledOnce();

    await act(async () => renderer.unmount());
  });
});

describe("DepositScreen initial presentation", () => {
  beforeEach(() => {
    mocks.params = {};
    mocks.usdcRouting = "cctp";
    mocks.masterCustody = "phone";
  });

  it("push 页头只有返回 + Deposit 标题，无模式 tab，直接铺空 Deposit 表单", async () => {
    const renderer = await renderNode(<DepositScreen />);

    expectText(renderer.container, "Deposit");
    expect(renderer.container.queryAll((element) => element.type === "LineTabs")).toHaveLength(0);
    expect(requireElement(renderer.container, "Button").props).toMatchObject({
      disabled: true,
      testID: "deposit-submit",
    });
    // CTA 恒宣告动作（报错归金额框）；空输入不是错误，故此时金额框下无报错行。
    expectText(renderer.container, "Deposit USDC");
    expect(
      renderer.container.queryAll((element) => element.props.testID === "deposit-amount-error"),
    ).toHaveLength(0);

    await act(async () => renderer.unmount());
  });
});

describe("DepositPanel route wiring", () => {
  beforeEach(() => {
    mocks.balanceByRoute = { cctp: "38.8", "legacy-bridge": "8" };
    mocks.usdcRouting = "cctp";
    mocks.cctpFee = "ready";
    mocks.masterCustody = "phone";
  });

  it("HL 默认 route 即 legacy ⇒ 只剩一条路，网络卡锁定：不可点、无 chevron、标 🔒", async () => {
    mocks.usdcRouting = "legacy-bridge";
    const renderer = await renderNode(<DepositPanel />);

    const card = requireTestId(renderer.container, "deposit-network");
    expect(card.props.onPress).toBeUndefined();
    expect(card.queryAll((node) => node.props.name === "chevron-forward")).toHaveLength(0);
    expect(textContent(card)).toBe("Arbitrum SepoliaOnly network supported");

    await act(async () => renderer.unmount());
  });

  it("网络单选组用真实 route 原子切换 fee、余额、金额 policy、CTA、写状态与 executor", async () => {
    const renderer = await renderNode(<DepositPanel />);

    // 多条路收成一张卡，点开 ChoiceSheet：标题复用组 label，每项带一句说明，当前项选中。
    let sheet = await openNetworkSheet(renderer.container);
    expect(sheet.title).toBe("Deposit from network");
    expect(sheet.value).toBe("cctp");
    expect(sheet.options).toEqual([
      { value: "cctp", label: "Arbitrum Sepolia", description: "Native USDC from Arbitrum" },
      {
        value: "legacy-bridge",
        label: "Arbitrum Sepolia (Legacy Bridge)",
        description: "Via the legacy Arbitrum bridge",
      },
    ]);
    await act(async () => sheet.onSelect("cctp"));
    expect(nativeSheetFake.sheet("deposit-network-native-sheet").mounted).toBe(false);
    expect(mocks.balanceRoutes.at(-1)).toBe("cctp");

    await typeAmount(renderer.container, "10");
    expect(textContent(requireTestId(renderer.container, "deposit-fee"))).toBe("0.20 USDC");
    expect(textContent(requireTestId(renderer.container, "deposit-net"))).toBe("9.80 USDC");
    expectText(renderer.container, "Deposit 10 USDC");

    // 上一轮写失败留在表单上（钱包拒签）：用来观察换 route 是否清掉写状态。
    mocks.walletRequest.mockImplementationOnce(() =>
      Promise.reject(Object.assign(new Error("User rejected the request"), { code: 4001 })),
    );
    await pressSubmit(renderer.container);
    expectText(renderer.container, "Request rejected in your wallet");

    // 重选当前项只关 sheet：金额与写状态都不动。
    sheet = await openNetworkSheet(renderer.container);
    await act(async () => sheet.onSelect("cctp"));
    expect(requireElement(renderer.container, "TextInput").props.value).toBe("10");
    expectText(renderer.container, "Request rejected in your wallet");

    await pickNetwork(renderer.container, "legacy-bridge");
    await settle();
    expect(textContent(requireTestId(renderer.container, "deposit-network"))).toBe(
      "Arbitrum Sepolia (Legacy Bridge)",
    );
    expect((await openNetworkSheet(renderer.container)).value).toBe("legacy-bridge");
    expect(requireElement(renderer.container, "TextInput").props.value).toBe("");
    expect(mocks.balanceRoutes.at(-1)).toBe("legacy-bridge");
    // 换 route 作废上一轮写状态。
    expect(
      renderer.container.queryAll(
        (element) => textContent(element) === "Request rejected in your wallet",
      ),
    ).toHaveLength(0);

    await typeAmount(renderer.container, "5");
    expect(textContent(requireTestId(renderer.container, "deposit-fee"))).toBe("Free");
    expect(textContent(requireTestId(renderer.container, "deposit-net"))).toBe("5.00 USDC");
    expectText(renderer.container, "Deposit 5 USDC");

    // executor 跟着 route 走：Legacy = 对 Arbitrum USDC 发 `transfer(bridge, amount)`。
    await pressSubmit(renderer.container);
    const [tx] = walletCalls("eth_sendTransaction")[0] as [
      { from: string; to: string; data: `0x${string}` },
    ];
    expect(tx.from).toBe(MASTER);
    expect(tx.to).toBe("0x5555555555555555555555555555555555555555");
    const decoded = decodeFunctionData({ abi: erc20Abi, data: tx.data });
    expect(decoded.functionName).toBe("transfer");
    expect(decoded.args).toEqual(["0x6666666666666666666666666666666666666666", 5_000_000n]);

    await act(async () => renderer.unmount());
  });

  it("金额非法时报错贴在金额框下，CTA 只宣告动作并置灰", async () => {
    const renderer = await renderNode(<DepositPanel />);

    // CCTP 最低额 = route fee + 1 个协议单位。
    await typeAmount(renderer.container, "0.1");
    expect(textContent(requireTestId(renderer.container, "deposit-amount-error"))).toBe(
      "Minimum deposit: 0.4 USDC",
    );
    expectText(renderer.container, "Deposit USDC");
    expect(requireTestId(renderer.container, "deposit-submit").props.disabled).toBe(true);

    await typeAmount(renderer.container, "100");
    expect(textContent(requireTestId(renderer.container, "deposit-amount-error"))).toBe(
      "Insufficient wallet balance",
    );

    // 合法金额：报错行消失、CTA 放行——证明上面两条不是「恒报错」的假绿。
    await typeAmount(renderer.container, "10");
    expect(byTestId(renderer.container, "deposit-amount-error")).toBeUndefined();
    expect(requireTestId(renderer.container, "deposit-submit").props.disabled).toBe(false);

    await act(async () => renderer.unmount());
  });

  it("快捷比例 chip 按容量向下截尾填入，Max 填满钱包余额", async () => {
    const renderer = await renderNode(<DepositPanel />);

    expect(textContent(requireTestId(renderer.container, "deposit-amount-capacity"))).toBe(
      "38.80 USDC available",
    );

    await act(async () =>
      requireTestId(renderer.container, "deposit-amount-percent-25").props.onPress(),
    );
    expect(requireElement(renderer.container, "TextInput").props.value).toBe("9.7");

    await act(async () => requireTestId(renderer.container, "deposit-amount-max").props.onPress());
    expect(requireElement(renderer.container, "TextInput").props.value).toBe("38.8");

    await act(async () => renderer.unmount());
  });

  // 手动签钱包的收款地址 = 用户自己钱包地址，转进去不进 HL；零余额也只铺金额框，不引导「收款」（对齐 web external）。
  it("手动签钱包零余额：仍是金额框 + 置灰 CTA，无收款地址 / 二维码 / Receive address 入口", async () => {
    mocks.balanceByRoute["legacy-bridge"] = "0";
    const renderer = await renderNode(<DepositPanel />);

    await pickNetwork(renderer.container, "legacy-bridge");
    await settle();

    expect(requireTestId(renderer.container, "deposit-amount")).toBeTruthy();
    expect(requireTestId(renderer.container, "deposit-submit").props.disabled).toBe(true);
    expect(renderer.container.queryAll((c) => c.type === "QRCodeStyled")).toHaveLength(0);
    expect(
      renderer.container.queryAll((element) => textContent(element) === "Receive address"),
    ).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  // SIGLA-501：写失败此前直印 `deposit.error.message`（provider 自由文本）。现在恒显示分类后的稳定摘要，
  // 技术细节只在 Display Verbose Errors 为 ON 且命中闭合 allowlist 时作为次级详情追加（默认 OFF）。
  it("Deposit 写失败显示稳定摘要，provider 原文与其中的敏感内容不进 UI", async () => {
    mocks.walletRequest.mockImplementation(() =>
      Promise.reject(
        new Error(
          'RPC rejected request Authorization: Bearer top-secret-token signature=0xdeadbeef requestBody={"privateKey":"wallet-secret","amount":"5"}',
        ),
      ),
    );
    const renderer = await renderNode(<DepositPanel />);
    await typeAmount(renderer.container, "10");
    await pressSubmit(renderer.container);

    const rendered = textContent(renderer.container);
    expectText(renderer.container, "The funding request could not be completed.");
    expect(rendered).not.toContain("Bearer");
    expect(rendered).not.toContain("0xdeadbeef");
    expect(rendered).not.toContain("wallet-secret");
    expect(rendered).not.toContain("privateKey");
    // 默认 OFF：连命中 allowlist 的技术原因也不渲染。
    expect(
      renderer.container.queryAll((element) => element.props.testID === "deposit-error-detail"),
    ).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  it("用户在钱包拒签时给出可行动摘要，而不是兜底文案", async () => {
    mocks.walletRequest.mockImplementation(() =>
      Promise.reject(Object.assign(new Error("User rejected the request"), { code: 4001 })),
    );
    const renderer = await renderNode(<DepositPanel />);
    await typeAmount(renderer.container, "10");
    await pressSubmit(renderer.container);

    expectText(renderer.container, "Request rejected in your wallet");

    await act(async () => renderer.unmount());
  });
});

// SIGLA-871：Asset / Deposit network 两个下拉不再来自 `getFundingRoutes` 硬编码，而是 `@sigla/funds`
// capability 投影——vendor 授权 + 报价到位即多出发布的资产，壳内资产卡随之变化，不是钉死的 "USDC"。
describe("DepositPanel — Funding Capability 投影驱动（SIGLA-871）", () => {
  beforeEach(() => {
    mocks.balanceByRoute = { cctp: "38.8", "legacy-bridge": "8" };
    mocks.usdcRouting = "cctp";
    mocks.masterCustody = "phone";
    mocks.unitAuthorized = true;
    mocks.unitQuotes = "ready";
    mocks.unitGen = { kind: "pending" };
  });

  afterEach(() => {
    mocks.unitAuthorized = false;
  });

  it("资产卡 / CTA 随发布的 capability 变化，不是钉死的 USDC", async () => {
    const renderer = await renderNode(<DepositPanel />);

    // first-party USDC 恒先发布 ⇒ 默认 USDC 表单；Unit BTC 随报价发布成第二个资产。
    expect(textContent(requireTestId(renderer.container, "deposit-asset"))).toBe("USDC");
    await act(async () => requireTestId(renderer.container, "deposit-asset").props.onPress());
    const sheet = presentedBody(renderer.container, "FundingAssetSheet");
    if (sheet === undefined) throw new Error("asset sheet not presented");
    const props = sheet.props as {
      assetOptions: ReadonlyArray<{ symbol: string }>;
      onSelect: (symbol: string) => void;
    };
    expect(props.assetOptions.map((option) => option.symbol)).toEqual(["USDC", "BTC"]);
    await act(async () => props.onSelect("BTC"));
    await settle();

    expect(textContent(requireTestId(renderer.container, "deposit-asset"))).toBe("BTC");
    expect(
      renderer.container.queryAll((element) => textContent(element) === "Deposit USDC"),
    ).toHaveLength(0);
    expect(byTestId(renderer.container, "deposit-submit")).toBeUndefined();

    await act(async () => renderer.unmount());
  });
});

// SIGLA-874：mobile 复用 873 的 headless hook，走同一枚 `unit-deposit` capability 分叉出
// 独立地址卡，不套 USDC 的 embedded 自动桥（B1）流程；QR mobile 恒展示（不像 web 按钱包类型分叉）。
// capability 由真实 resolver 按 manifest（minimum 0.0003）+ Unit 报价（fee / ETA）发布。
const UNIT_BTC_CAPABILITY: FundingCapability = {
  id: "unit-deposit:BTC:bitcoin",
  kind: "unit-deposit",
  direction: "deposit",
  asset: "BTC",
  chain: { id: "bitcoin", label: "Bitcoin" },
  form: "address",
  minimum: "0.0003",
  fee: { amount: "0.00001", asset: "BTC" },
  eta: "20m",
  route: null,
  vendorAssetSymbol: "btc",
};

function unitBeforeEach() {
  mocks.usdcRouting = "cctp";
  mocks.masterCustody = "phone";
  mocks.params = {};
  mocks.unitAuthorized = true;
  mocks.unitQuotes = "ready";
  mocks.unitGen = { kind: "pending" };
}

describe("DepositPanel — Unit 充值地址（SIGLA-874）", () => {
  beforeEach(unitBeforeEach);
  afterEach(() => {
    mocks.unitAuthorized = false;
  });

  it("form=address 的 capability 走地址卡，不铺金额框 / USDC route 选择", async () => {
    const renderer = await renderNode(<DepositPanel requestedCoin="BTC" />);

    expect(requireTestId(renderer.container, "unit-deposit-address-card")).toBeTruthy();
    expect(byTestId(renderer.container, "deposit-amount")).toBeUndefined();
    expect(byTestId(renderer.container, "deposit-network")).toBeUndefined();
    expect(requireTestId(renderer.container, "unit-deposit-address-loading")).toBeTruthy();
    expect(textContent(requireTestId(renderer.container, "deposit-asset"))).toBe("BTC");

    await act(async () => renderer.unmount());
  });

  // SIGLA-922：切资产时版式不塌——源链锁定行恒在，loading 占住 QR 位 + 地址块，
  // 只依赖 capability 的 summary / 说明在地址回来前就已展示（地址到了只换内容不换高度）。
  it("loading ⇒ 源链锁定行 + QR 骨架 + summary 已展示，地址与 QR 未展示", async () => {
    const renderer = await renderNode(<DepositPanel requestedCoin="BTC" />);

    expect(textContent(requireTestId(renderer.container, "unit-deposit-network"))).toContain(
      "Bitcoin",
    );
    expect(requireElement(renderer.container, "Skeleton")).toBeTruthy();
    expect(renderer.container.queryAll((c) => c.type === "QRCodeStyled")).toHaveLength(0);
    expect(byTestId(renderer.container, "unit-deposit-address-copy")).toBeUndefined();
    expectText(renderer.container, "0.0003 BTC");
    expectText(renderer.container, "~20m");

    await act(async () => renderer.unmount());
  });

  it("ready ⇒ 展示地址 + 复制 + QR（mobile 恒 embedded，QR 恒展示）", async () => {
    mocks.unitGen = { kind: "ok", address: UNIT_ADDRESS };
    const renderer = await renderNode(<DepositPanel requestedCoin="BTC" />);

    expectText(renderer.container, UNIT_ADDRESS);
    expect(requireTestId(renderer.container, "unit-deposit-address-copy")).toBeTruthy();
    expect(requireElement(renderer.container, "QRCodeStyled")).toBeTruthy();

    await act(async () => renderer.unmount());
  });

  it("unavailable ⇒ 不展示地址", async () => {
    mocks.unitGen = { kind: "unusable" };
    const renderer = await renderNode(<DepositPanel requestedCoin="BTC" />);

    expect(requireTestId(renderer.container, "unit-deposit-address-unavailable")).toBeTruthy();
    expect(byTestId(renderer.container, "unit-deposit-address-copy")).toBeUndefined();
    // 不展示地址，也就不给围绕地址的最小额 / 费用说明。
    expect(renderer.container.queryAll((c) => textContent(c) === "0.0003 BTC")).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  it("地址会话内漂移（reason=changed）⇒ 不展示地址，给「地址变更」文案（SIGLA-1398 包 G）", async () => {
    // 先见过一个地址（会话内首个记录），重挂后 Unit 回了另一个地址 ⇒ 漂移。
    mocks.unitGen = { kind: "ok", address: UNIT_ADDRESS };
    const first = await renderNode(<DepositPanel requestedCoin="BTC" />);
    expectText(first.container, UNIT_ADDRESS);
    await act(async () => first.unmount());

    mocks.unitGen = { kind: "ok", address: UNIT_ADDRESS_DRIFTED };
    const renderer = await renderNode(<DepositPanel requestedCoin="BTC" />);

    expect(
      textContent(requireTestId(renderer.container, "unit-deposit-address-unavailable")),
    ).toContain("The deposit address changed");
    expect(byTestId(renderer.container, "unit-deposit-address-copy")).toBeUndefined();

    await act(async () => renderer.unmount());
  });
});

// SIGLA-915：底部 CTA 是导出动作「Share address」，不再是不绑任何 operation 的静态
// 「Waiting for deposit…」（ADR-0145 Addendum）；只有 ready 地址才有东西可导出。
describe("DepositPanel — Unit 底部 Share address（SIGLA-915）", () => {
  beforeEach(unitBeforeEach);
  afterEach(() => {
    mocks.unitAuthorized = false;
  });

  it.each([{ kind: "pending" as const }, { kind: "unusable" as const }])(
    "地址 $kind ⇒ Share address 置灰，且不再出现静态 Waiting 按钮",
    async (gen) => {
      mocks.unitGen = gen;
      const renderer = await renderNode(<DepositPanel requestedCoin="BTC" />);

      const share = requireTestId(renderer.container, "unit-deposit-share");
      expect(textContent(share)).toBe("Share address");
      expect(share.props.disabled).toBe(true);
      expect(
        renderer.container.queryAll((element) => textContent(element) === "Waiting for deposit…"),
      ).toHaveLength(0);

      await act(async () => renderer.unmount());
    },
  );

  it("地址 ready ⇒ 可点，点击把 capability + 该地址交给分享 sheet", async () => {
    mocks.unitGen = { kind: "ok", address: UNIT_ADDRESS };
    const renderer = await renderNode(<DepositPanel requestedCoin="BTC" />);

    const share = requireTestId(renderer.container, "unit-deposit-share");
    expect(share.props.disabled).toBe(false);
    await act(async () => (share.props.onPress as () => void)());

    const sheet = presentedBody(renderer.container, "UnitDepositShareSheet");
    if (sheet === undefined) throw new Error("share sheet not presented");
    expect(sheet.props).toEqual({ capability: UNIT_BTC_CAPABILITY, address: UNIT_ADDRESS });

    await act(async () => renderer.unmount());
  });
});

// SIGLA-887：`?asset=` 由交易页入口传当前币（perp coin / spot token 名），capability 不支持则回落 USDC。
describe("DepositScreen — ?asset= 预选（SIGLA-887）", () => {
  beforeEach(unitBeforeEach);
  afterEach(() => {
    mocks.unitAuthorized = false;
    mocks.unitQuotes = "ready";
    mocks.params = {};
  });

  it("不传 asset ⇒ 默认 USDC", async () => {
    const renderer = await renderNode(<DepositScreen />);

    expect(requireTestId(renderer.container, "deposit-submit")).toBeTruthy();
    expect(byTestId(renderer.container, "unit-deposit-address-card")).toBeUndefined();

    await act(async () => renderer.unmount());
  });

  // 夹具网络 = testnet：Unit BTC 的 spot wrapped token 在 testnet 叫 `UNIT`（SIGLA-924）。
  it.each(["BTC", "UNIT"])(
    "asset=%s ⇒ 预选 BTC（spot wrapped token 名按 manifest 反查）",
    async (asset) => {
      mocks.params = { asset };
      const renderer = await renderNode(<DepositScreen />);

      expect(requireTestId(renderer.container, "unit-deposit-address-card")).toBeTruthy();
      expect(byTestId(renderer.container, "deposit-submit")).toBeUndefined();

      await act(async () => renderer.unmount());
    },
  );

  it("asset 不受 capability 支持 ⇒ 回落 USDC 表单", async () => {
    mocks.params = { asset: "HYPE" };
    const renderer = await renderNode(<DepositScreen />);

    expectText(renderer.container, "Deposit USDC");
    expect(byTestId(renderer.container, "unit-deposit-address-card")).toBeUndefined();

    await act(async () => renderer.unmount());
  });

  it("vendor 报价在途时请求的资产尚未发布 ⇒ 等待，不先铺 USDC 表单", async () => {
    mocks.params = { asset: "BTC" };
    mocks.unitQuotes = "pending";
    const renderer = await renderNode(<DepositScreen />);

    expect(requireElement(renderer.container, "ActivityIndicator")).toBeTruthy();
    expect(byTestId(renderer.container, "deposit-submit")).toBeUndefined();

    await act(async () => renderer.unmount());
  });
});

// SIGLA-875：HyperEVM route 是 Spot USDC 元数据现构的第三条 route，不像 Unit 走 manifest。
const USDC_SPOT_TOKEN: SpotTokenMetadata = {
  name: "USDC",
  displayName: "USDC",
  szDecimals: 8,
  index: 0,
  tokenId: "0xusdc",
  weiDecimals: 8,
  evmContract: { address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", extraWeiDecimals: -2 },
  isHyperEvmNative: false,
};

describe("DepositPanel — HyperEVM route（SIGLA-875 / SIGLA-1800）", () => {
  beforeEach(() => {
    mocks.usdcRouting = "cctp";
    mocks.masterCustody = "phone";
    mocks.spotTokens = [USDC_SPOT_TOKEN];
    mocks.receiptStatus = "pending";
  });

  afterEach(() => {
    mocks.spotTokens = [];
    mocks.receiptStatus = "pending";
  });

  // phone 非静默但不能签链上交易 ⇒ offersHyperEvmRoute(deposit) 为假（SIGLA-1800）。
  // 现役 custody 都发不出这条 route（local 走 Arbitrum 自动桥）；Flow 阶段页仍可测。
  it("phone 会话：即使 Spot 解析出 USDC 也不发布 HyperEVM 选项", async () => {
    const renderer = await renderNode(<DepositPanel />);

    const sheet = await openNetworkSheet(renderer.container);
    expect(sheet.options.find((option) => option.value === "hyperevm")).toBeUndefined();

    await act(async () => renderer.unmount());
  });

  it("入账中：HyperEVM 文案按 route（秒级，不提桥）", async () => {
    seedDepositFlow("crediting", { routeId: "hyperevm" });
    const renderer = await renderNode(<DepositPanel />);

    expectText(
      renderer.container,
      "The transaction is onchain. Your balance will update automatically, usually within a few seconds.",
    );

    await act(async () => renderer.unmount());
  });

  it("来源 tx 回滚 ⇒ 失败页说明资金未动；Try again 结束 Flow 并留在本屏", async () => {
    // 入账中的 Flow 等来源链回执：回执 reverted ⇒ 真 Flow 转 reverted。
    mocks.receiptStatus = "reverted";
    seedDepositFlow("crediting", { routeId: "hyperevm" });
    const renderer = await renderNode(<DepositPanel />);

    expectText(renderer.container, "Deposit failed");
    expectText(renderer.container, "The transaction reverted on HyperEVM. No funds were moved.");
    // testnet HyperEVM 没有区块浏览器（funds `hyperEvmExplorer`）⇒ 不给 tx 链接；有浏览器的来源链见下一条。
    expect(byTestId(renderer.container, "deposit-flow-reverted-tx-link")).toBeUndefined();
    await act(async () =>
      requireTestId(renderer.container, "deposit-flow-try-again").props.onPress(),
    );
    await settle();
    expect(storedDepositFlow()).toBeUndefined();
    expect(mocks.routerBack).not.toHaveBeenCalled();
    expect(requireTestId(renderer.container, "deposit-submit")).toBeTruthy();

    await act(async () => renderer.unmount());
  });

  it("来源链有浏览器（Arbitrum Sepolia）⇒ 回滚页给 tx 链接", async () => {
    mocks.receiptStatus = "reverted";
    seedDepositFlow("crediting");
    const renderer = await renderNode(<DepositPanel />);

    expectText(renderer.container, "Deposit failed");
    expectText(
      renderer.container,
      "The transaction reverted on Arbitrum Sepolia. No funds were moved.",
    );
    expect(requireTestId(renderer.container, "deposit-flow-reverted-tx-link")).toBeTruthy();

    await act(async () => renderer.unmount());
  });
});

// SIGLA-880：mobile 复用 web（SIGLA-879）同一个 headless 编排 `useUsdtSwapDeposit`，走
// `usdt-swap` capability 分叉出兑换面。这里跑真 hook + 真 runner，只替身 LI.FI 报价（io `readUsdtSwapQuote`）
// 与 Arbitrum 链端口（io `usdtSwapChain`），deposit 腿走钱包 provider；各步失败相位由替身的拒 / 回执推出。
// 编排细节（quote 重取 / 失败分档 / 余额增量）的穷举见 contexts/funds 的 Runner 与 hook 测试。
// capability 由真实 resolver 发布：网络闸 + 放量白名单（含当前 master）打开时 manifest 的 USDT 条目才发布。
// LI.FI config 只在 mainnet 存在 ⇒ 本组用例夹具网络切 mainnet；deposit 腿走 Legacy route（最小额 = 5 USDC，单笔 transfer）。
const LIFI_DIAMOND = "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE" as Address;
const APPROVE_HASH = `0x${"a".repeat(64)}` as const;
const SWAP_HASH = `0x${"b".repeat(64)}` as const;
const walletRejected = () => Object.assign(new Error("User rejected the request"), { code: 4001 });

function swapQuote(
  fromAmountUnits: bigint,
  overrides: { toAmountUsdc?: string; toAmountMinUsdc?: string } = {},
) {
  return {
    fromAmountUnits,
    toAmountUsdc: "9.97",
    toAmountMinUsdc: "9.92",
    slippage: "0.005",
    approvalAddress: LIFI_DIAMOND,
    transaction: { to: LIFI_DIAMOND, data: "0x" as const, chainId: 42161, gas: null },
    ...overrides,
  };
}

/** 兑换替身缺省：钱包 20 USDT、未授权、approve / swap 钱包确认面一直不回、回执 success、swap 后 USDC +9.95。 */
function resetUsdtSwapDoubles() {
  mocks.usdtQuote.mockReset();
  mocks.usdtQuote.mockImplementation((params: { fromAmountUnits: bigint }) =>
    Promise.resolve(swapQuote(params.fromAmountUnits)),
  );
  const chain = mocks.usdtChain;
  chain.readUsdtBalance.mockReset();
  chain.readUsdtBalance.mockResolvedValue(new BigNumber(20));
  chain.readAllowance.mockReset();
  chain.readAllowance.mockResolvedValue(0n);
  chain.sendApprove.mockReset();
  chain.sendApprove.mockImplementation(() => new Promise(() => undefined));
  chain.sendSwap.mockReset();
  chain.sendSwap.mockImplementation(() => new Promise(() => undefined));
  chain.waitForReceipt.mockReset();
  chain.waitForReceipt.mockResolvedValue("success");
  chain.readUsdcBalance.mockReset();
  chain.readUsdcBalance
    .mockResolvedValueOnce(new BigNumber(0))
    .mockResolvedValue(new BigNumber("9.95"));
}

/** 已授权（跳过 approve）+ swap 上链成功：流程推进到 deposit 腿。 */
function swapSucceeds() {
  mocks.usdtChain.readAllowance.mockResolvedValue(10_000_000n);
  mocks.usdtChain.sendSwap.mockResolvedValue(SWAP_HASH);
}

/** deposit 腿（Legacy：钱包 `eth_sendTransaction`）按给定作答。 */
function depositAnswers(...answers: (() => Promise<unknown>)[]) {
  const queue = [...answers];
  mocks.walletRequest.mockImplementation((method: string) =>
    method === "eth_sendTransaction"
      ? (queue.shift() ?? (() => new Promise(() => undefined)))()
      : new Promise(() => undefined),
  );
}

/** 输 USDT 金额并等过报价防抖（hook 内 500ms，真时钟），再让报价读落地。 */
async function typeSwapAmount(container: TestInstance, value: string) {
  await act(async () =>
    requireTestId(container, "deposit-usdt-swap-amount").props.onChangeText(value),
  );
  await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
  await settle();
}

async function pressSwapSubmit(container: TestInstance) {
  await act(async () => requireTestId(container, "deposit-usdt-swap-submit").props.onPress());
  await settle();
}

async function renderSwapWithAmount(amount = "10") {
  const renderer = await renderNode(<DepositPanel requestedCoin="USDT" />);
  await typeSwapAmount(renderer.container, amount);
  return renderer;
}

describe("DepositPanel — USDT 兑换充值（SIGLA-880）", () => {
  beforeEach(() => {
    mocks.network = "mainnet";
    mocks.usdcRouting = "legacy-bridge";
    mocks.masterCustody = "phone";
    mocks.usdtSwapEnabled = true;
    mocks.usdtAllowlist = [MASTER];
  });

  afterEach(() => {
    mocks.network = "testnet";
    mocks.usdcRouting = "cctp";
    mocks.usdtSwapEnabled = false;
    mocks.usdtAllowlist = [MASTER];
  });

  it("发布门接线：master 地址喂给 capability 投影（网络闸 + 白名单由 funds 自读，见其测试）", async () => {
    // 网络闸关 ⇒ USDT 不发布，仍是 USDC 表单（fail closed）。
    mocks.usdtSwapEnabled = false;
    const closed = await renderNode(<DepositPanel requestedCoin="USDT" />);
    expect(byTestId(closed.container, "deposit-usdt-swap")).toBeUndefined();
    expect(requireTestId(closed.container, "deposit-submit")).toBeTruthy();
    await act(async () => closed.unmount());

    // 网络闸开、白名单不含当前 master ⇒ 仍不发布：证明投影拿到的是当前 master 地址。
    mocks.usdtSwapEnabled = true;
    mocks.usdtAllowlist = ["0x8888888888888888888888888888888888888888"];
    const other = await renderNode(<DepositPanel requestedCoin="USDT" />);
    expect(byTestId(other.container, "deposit-usdt-swap")).toBeUndefined();
    expect(requireTestId(other.container, "deposit-submit")).toBeTruthy();
    await act(async () => other.unmount());

    // 白名单含当前 master ⇒ 发布，预选到兑换面。
    mocks.usdtAllowlist = [MASTER];
    const renderer = await renderNode(<DepositPanel requestedCoin="USDT" />);
    expect(requireTestId(renderer.container, "deposit-usdt-swap")).toBeTruthy();

    await act(async () => renderer.unmount());
  });

  it("form=swap ⇒ 兑换面：锁定网络行 + 预计到手 / 最少到手 / 滑点，提交走 headless 编排", async () => {
    const renderer = await renderSwapWithAmount("10");

    expect(requireTestId(renderer.container, "deposit-usdt-swap")).toBeTruthy();
    expectText(renderer.container, "Arbitrum (Swap USDT for USDC)");
    expect(textContent(requireTestId(renderer.container, "deposit-usdt-swap-receive"))).toBe(
      "≈ 9.97 USDC",
    );
    expect(textContent(requireTestId(renderer.container, "deposit-usdt-swap-minimum"))).toBe(
      "9.92 USDC",
    );
    expect(textContent(requireTestId(renderer.container, "deposit-usdt-swap-slippage"))).toBe(
      "0.5%",
    );
    expect(
      textContent(requireTestId(renderer.container, "deposit-usdt-swap-amount-capacity")),
    ).toBe("20.00 USDT available");
    // USDC 表单的金额框 / 提交钮不出现，且 CCTP/Legacy 执行 hook 不被本分支驱动。
    expect(byTestId(renderer.container, "deposit-amount")).toBeUndefined();
    expect(byTestId(renderer.container, "deposit-submit")).toBeUndefined();
    // 未开始 ⇒ 不渲染步骤区。
    expect(byTestId(renderer.container, "deposit-usdt-swap-steps")).toBeUndefined();

    const submit = requireTestId(renderer.container, "deposit-usdt-swap-submit");
    expect(submit.props.disabled).toBe(false);
    expect(mocks.usdtChain.sendApprove).not.toHaveBeenCalled();
    await pressSwapSubmit(renderer.container);
    // 提交 = 编排启动：执行时重取 quote，未授权 ⇒ 对 LI.FI Diamond 只批本笔精确额度。
    expect(mocks.usdtQuote).toHaveBeenCalledTimes(2);
    expect(mocks.usdtChain.sendApprove).toHaveBeenCalledOnce();
    expect(mocks.usdtChain.sendApprove).toHaveBeenCalledWith(LIFI_DIAMOND, 10_000_000n);

    await act(async () => renderer.unmount());
  });

  it("金额输入进 headless：Max 按 USDT 精度填满余额，报价按同一个金额 / master 地址取", async () => {
    const renderer = await renderNode(<DepositPanel requestedCoin="USDT" />);

    await act(async () =>
      requireTestId(renderer.container, "deposit-usdt-swap-amount-max").props.onPress(),
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
    await settle();
    expect(requireTestId(renderer.container, "deposit-usdt-swap-amount").props.value).toBe("20");
    expect(mocks.usdtQuote).toHaveBeenLastCalledWith(
      expect.objectContaining({ fromAmountUnits: 20_000_000n, fromAddress: MASTER }),
    );

    await act(async () => renderer.unmount());
  });

  it("金额非法 ⇒ 报错贴金额框下，最小额取 capability", async () => {
    const renderer = await renderSwapWithAmount("4");

    expect(textContent(requireTestId(renderer.container, "deposit-usdt-swap-amount-error"))).toBe(
      "Minimum deposit is 5 USDT",
    );
    expect(requireTestId(renderer.container, "deposit-usdt-swap-submit").props.disabled).toBe(true);
    // 非法金额不白花 LI.FI 配额。
    expect(mocks.usdtQuote).not.toHaveBeenCalled();

    await act(async () => renderer.unmount());
  });

  it("预计产出低于 deposit 最小额 ⇒ 报错且不给提交", async () => {
    mocks.usdtQuote.mockImplementation((params: { fromAmountUnits: bigint }) =>
      Promise.resolve(
        swapQuote(params.fromAmountUnits, { toAmountUsdc: "4.95", toAmountMinUsdc: "4.9" }),
      ),
    );
    const renderer = await renderSwapWithAmount("5");

    expect(textContent(requireTestId(renderer.container, "deposit-usdt-swap-amount-error"))).toBe(
      "Estimated USDC after the swap is below the 5 USDC deposit minimum",
    );
    expect(requireTestId(renderer.container, "deposit-usdt-swap-submit").props.disabled).toBe(true);

    await act(async () => renderer.unmount());
  });

  it("quote 取数中 / 读不到 ⇒ 分别标注，且读不到时不给提交", async () => {
    mocks.usdtQuote.mockImplementation(() => new Promise(() => undefined));
    const renderer = await renderSwapWithAmount("10");
    expect(textContent(requireTestId(renderer.container, "deposit-usdt-swap-receive"))).toBe(
      "Fetching quote…",
    );
    await act(async () => renderer.unmount());

    queryClient.clear();
    mocks.usdtQuote.mockImplementation(() => Promise.reject(new Error("LI.FI unavailable")));
    const again = await renderSwapWithAmount("10");
    expect(textContent(requireTestId(again.container, "deposit-usdt-swap-receive"))).toBe(
      "Quote unavailable",
    );
    expect(textContent(requireTestId(again.container, "deposit-usdt-swap-minimum"))).toBe("—");
    expect(requireTestId(again.container, "deposit-usdt-swap-submit").props.disabled).toBe(true);
    await act(async () => again.unmount());
  });

  it("屏幕数据需求透传给 hook；deposit 腿上链由 headless 写 Flow（金额 = swap 后实测增量），不经壳回调接力", async () => {
    swapSucceeds();
    depositAnswers(() => Promise.resolve(TX_HASH));
    const renderer = await renderSwapWithAmount("10");
    // 屏在场 ⇒ hook 启用：钱包 USDT 余额读与报价都发出了。
    expect(mocks.usdtChain.readUsdtBalance).toHaveBeenCalled();
    expect(mocks.usdtQuote).toHaveBeenCalled();

    await pressSwapSubmit(renderer.container);

    // deposit 腿 = Legacy `transfer(bridge, 9.95 USDC)`：金额是钱包 USDC 实测增量，不是 quote 估算。
    const [tx] = walletCalls("eth_sendTransaction")[0] as [{ data: `0x${string}` }];
    expect(decodeFunctionData({ abi: erc20Abi, data: tx.data }).args).toEqual([
      "0x6666666666666666666666666666666666666666",
      9_950_000n,
    ]);
    expect(storedDepositFlow()).toMatchObject({
      stage: "crediting",
      amount: "9.95",
      routeId: "legacy-bridge",
      txHash: TX_HASH,
    });

    await act(async () => renderer.unmount());
  });

  it("逐步展示 approve / swap / deposit 状态；流程动过钱包后锁住资产切换", async () => {
    // 已授权 ⇒ approve 跳过；swap 钱包确认面一直不回 ⇒ 停在 swap pending。
    mocks.usdtChain.readAllowance.mockResolvedValue(10_000_000n);
    // 真实投影：first-party USDC 先发布、USDT 随后（两资产 ⇒ 资产卡可选）；入口预选 USDT。
    const renderer = await renderSwapWithAmount("10");
    await pressSwapSubmit(renderer.container);

    const status = (step: string) =>
      requireTestId(renderer.container, `deposit-usdt-swap-step-${step}`).props.accessibilityValue;
    expect(status("approve")).toEqual({ text: "skipped" });
    expect(status("swap")).toEqual({ text: "pending" });
    expect(status("deposit")).toEqual({ text: "idle" });
    expectText(renderer.container, "Already approved");
    expectText(renderer.container, "In progress…");
    expect(requireTestId(renderer.container, "deposit-asset").props.disabled).toBe(true);
    expect(requireTestId(renderer.container, "deposit-usdt-swap-submit").props.disabled).toBe(true);

    await act(async () => renderer.unmount());
  });

  it("未开始时资产可切换", async () => {
    // 真实投影：first-party USDC 先发布、USDT 随后（两资产 ⇒ 资产卡可选）；入口预选 USDT。
    const renderer = await renderNode(<DepositPanel requestedCoin="USDT" />);

    const card = requireTestId(renderer.container, "deposit-asset");
    expect(card.props.disabled).toBe(false);
    await act(async () => card.props.onPress());
    // 资产卡弹出自持的资产 sheet（SIGLA-890 · ADR-0233）；sheet 行本身的形态归 FundingAssetChoice.test。
    const sheet = presentedBody(renderer.container, "FundingAssetSheet");
    if (sheet === undefined) throw new Error("asset sheet not presented");
    const props = sheet.props as { title: string; onSelect: (symbol: string) => void };
    expect(props.title).toBe("Deposit asset");
    await act(async () => props.onSelect("USDC"));
    expect(nativeSheetFake.sheet("deposit-asset-native-sheet").mounted).toBe(false);
    // 切到 USDC ⇒ 兑换面卸载，回到 USDC 表单。
    expect(byTestId(renderer.container, "deposit-usdt-swap")).toBeUndefined();
    expect(requireTestId(renderer.container, "deposit-submit")).toBeTruthy();

    await act(async () => renderer.unmount());
  });

  it("approve 被拒 ⇒ 告知 USDT 未动 + 钱包拒签摘要，可整条重来", async () => {
    mocks.usdtChain.sendApprove.mockRejectedValue(walletRejected());
    const renderer = await renderSwapWithAmount("10");
    await pressSwapSubmit(renderer.container);

    expect(textContent(requireTestId(renderer.container, "deposit-usdt-swap-failure"))).toBe(
      "The approval didn't go through. Your USDT hasn't moved — you can try again.",
    );
    expect(textContent(requireTestId(renderer.container, "deposit-usdt-swap-error"))).toBe(
      "Request rejected in your wallet",
    );
    expect(requireTestId(renderer.container, "deposit-usdt-swap-submit").props.disabled).toBe(
      false,
    );
    expect(mocks.usdtChain.sendSwap).not.toHaveBeenCalled();

    await act(async () => renderer.unmount());
  });

  it("执行时 quote 漂移 ⇒ 说明零交易发出，让用户看新报价", async () => {
    const renderer = await renderSwapWithAmount("10");
    // 用户确认时看到最少 9.92；执行时重取的新 quote 预计只到 9.5 ⇒ 不签。
    mocks.usdtQuote.mockImplementationOnce((params: { fromAmountUnits: bigint }) =>
      Promise.resolve(
        swapQuote(params.fromAmountUnits, { toAmountUsdc: "9.5", toAmountMinUsdc: "9.45" }),
      ),
    );
    await pressSwapSubmit(renderer.container);

    // 三步都还 idle ⇒ 只出失败说明，不出步骤行。
    expect(byTestId(renderer.container, "deposit-usdt-swap-step-approve")).toBeUndefined();
    expect(textContent(requireTestId(renderer.container, "deposit-usdt-swap-failure"))).toBe(
      "The price moved beyond the quote you confirmed. No transaction was sent — review the new quote and try again.",
    );
    expect(byTestId(renderer.container, "deposit-usdt-swap-error")).toBeUndefined();
    // 零交易：连 allowance 都没读，更没发 approve / swap。
    expect(mocks.usdtChain.readAllowance).not.toHaveBeenCalled();
    expect(mocks.usdtChain.sendApprove).not.toHaveBeenCalled();
    expect(mocks.usdtChain.sendSwap).not.toHaveBeenCalled();

    await act(async () => renderer.unmount());
  });

  it("swap 结果未确认 ⇒ 提示先核钱包，不给整条重来", async () => {
    // approve 上链成功；swap 发送端报非拒签的未知错 ⇒ 可能已发出（unconfirmed）。
    mocks.usdtChain.sendApprove.mockResolvedValue(APPROVE_HASH);
    mocks.usdtChain.sendSwap.mockRejectedValue(new Error("bad hash"));
    const renderer = await renderSwapWithAmount("10");
    await pressSwapSubmit(renderer.container);

    expect(textContent(requireTestId(renderer.container, "deposit-usdt-swap-failure"))).toBe(
      "The swap was sent but couldn't be confirmed. Check your wallet before trying again — your funds may already be USDC.",
    );
    expect(requireTestId(renderer.container, "deposit-usdt-swap-submit").props.disabled).toBe(true);
    expect(byTestId(renderer.container, "deposit-usdt-swap-retry")).toBeUndefined();

    await act(async () => renderer.unmount());
  });

  it("deposit 可能已发出 ⇒ 让用户先核历史，不给重试也不给重兑换", async () => {
    swapSucceeds();
    // deposit 发送端报非拒签的未知错 ⇒ 可能已发出（unconfirmed）。
    depositAnswers(() => Promise.reject(new Error("network timeout")));
    const renderer = await renderSwapWithAmount("10");
    await pressSwapSubmit(renderer.container);

    expect(textContent(requireTestId(renderer.container, "deposit-usdt-swap-failure"))).toBe(
      "Swap completed — 9.95 USDC reached your wallet, but the deposit may already have been sent. Check your deposit history before depositing again.",
    );
    expect(byTestId(renderer.container, "deposit-usdt-swap-retry")).toBeUndefined();
    expect(requireTestId(renderer.container, "deposit-usdt-swap-submit").props.disabled).toBe(true);

    await act(async () => renderer.unmount());
  });

  it("swap 成功 deposit 失败 ⇒ 告知资金已是钱包 USDC，只给「重试充值」", async () => {
    swapSucceeds();
    // 第一次 deposit 拒签（确定没发出）；重试那次钱包确认面一直不回。
    depositAnswers(() => Promise.reject(walletRejected()));
    const renderer = await renderSwapWithAmount("10");
    await pressSwapSubmit(renderer.container);

    expect(textContent(requireTestId(renderer.container, "deposit-usdt-swap-failure"))).toBe(
      "Swap completed — 9.95 USDC is now in your wallet. Retry the deposit to move it to Hyperliquid.",
    );
    expect(textContent(requireTestId(renderer.container, "deposit-usdt-swap-error"))).toBe(
      "Request rejected in your wallet",
    );
    expect(byTestId(renderer.container, "deposit-usdt-swap-submit")).toBeUndefined();
    const quotesBeforeRetry = mocks.usdtQuote.mock.calls.length;

    await act(async () =>
      requireTestId(renderer.container, "deposit-usdt-swap-retry").props.onPress(),
    );
    await settle();
    // 重试只重发 deposit 腿（同一笔 9.95 USDC），不重取报价、不重兑换。
    expect(walletCalls("eth_sendTransaction")).toHaveLength(2);
    expect(mocks.usdtChain.sendSwap).toHaveBeenCalledOnce();
    expect(mocks.usdtQuote).toHaveBeenCalledTimes(quotesBeforeRetry);

    await act(async () => renderer.unmount());
  });
});

// SIGLA-888（ADR-0147 决策 3）：只在签名 / 广播期挡离开，等到账期放行。
// SIGLA-888（ADR-0147 决策 3）：只在签名 / 广播期挡离开，等到账期放行。
describe("DepositPanel — 离开护栏（SIGLA-888）", () => {
  // 本轮渲染里是否有任一面板要求挡离开（面板 + 子面板各调一次，任一 true 即挡）。
  const leaveBlocked = () =>
    mocks.usePreventRemove.mock.calls.some(([blocked]) => blocked === true);

  beforeEach(() => {
    mocks.usdcRouting = "cctp";
    mocks.cctpFee = "ready";
    mocks.masterCustody = "phone";
    mocks.spotTokens = [];
    mocks.usePreventRemove.mockClear();
  });

  it("USDC 充值：空闲不拦，签名 / 广播中挡离开", async () => {
    const renderer = await renderNode(<DepositPanel />);
    expect(leaveBlocked()).toBe(false);

    // 钱包确认面不回 ⇒ mutation 在途。
    await typeAmount(renderer.container, "10");
    await pressSubmit(renderer.container);
    expect(leaveBlocked()).toBe(true);

    await act(async () => renderer.unmount());
  });

  it("USDC 充值：tx 已上链、等 CCTP credit ⇒ 放行", async () => {
    seedDepositFlow("crediting");
    const renderer = await renderNode(<DepositPanel />);

    expectText(renderer.container, "Waiting for credit…");
    expect(leaveBlocked()).toBe(false);

    await act(async () => renderer.unmount());
  });

  it("USDT 兑换：流程 in-flight（任一步签名 / 广播）挡离开，某步失败停下后放行", async () => {
    mocks.network = "mainnet";
    mocks.usdtSwapEnabled = true;
    mocks.usdtAllowlist = [MASTER];
    // approve 钱包确认面挂着，由用例决定何时拒签。
    let rejectApprove: (error: unknown) => void = () => undefined;
    mocks.usdtChain.sendApprove.mockImplementation(
      () => new Promise((_, reject) => (rejectApprove = reject)),
    );
    const renderer = await renderSwapWithAmount("10");
    expect(leaveBlocked()).toBe(false);

    await pressSwapSubmit(renderer.container);
    expect(leaveBlocked()).toBe(true);

    // approve 拒签（确定没发出）⇒ 流程停下，放行。
    await act(async () => rejectApprove(walletRejected()));
    await settle();
    expect(textContent(requireTestId(renderer.container, "deposit-usdt-swap-failure"))).toBe(
      "The approval didn't go through. Your USDT hasn't moved — you can try again.",
    );
    mocks.usePreventRemove.mockClear();
    await rerender(renderer, <DepositPanel requestedCoin="USDT" />);
    expect(leaveBlocked()).toBe(false);

    await act(async () => renderer.unmount());
    mocks.usdtSwapEnabled = false;
  });

  // HyperEVM 表单路径在现役 custody 下不可达（SIGLA-1800）；挡离开改由 Flow / 其它写路径覆盖。

  it.each([
    ["bridging", true],
    ["submitted", false],
    ["need-funds", false],
    ["error", false],
  ] as const)("embedded 自动桥：phase=%s ⇒ 挡离开=%s", async (phase, blocked) => {
    mocks.masterCustody = "local";
    mocks.autoDepositPhase = phase;
    try {
      const renderer = await renderNode(<DepositPanel />);
      expect(leaveBlocked()).toBe(blocked);
      await act(async () => renderer.unmount());
    } finally {
      mocks.masterCustody = "phone";
      mocks.autoDepositPhase = "need-funds";
    }
  });
});

describe("DepositPanel — embedded 钱包 B1 地址 + 到账自动桥（SIGLA-920）", () => {
  beforeEach(() => {
    mocks.params = {};
    mocks.usdcRouting = "cctp";
    mocks.cctpFee = "ready";
    mocks.masterCustody = "local";
    mocks.autoDepositPhase = "need-funds";
    mocks.autoDepositError = null;
    mocks.autoDepositOptions = null;
    mocks.spotTokens = [];
  });

  afterEach(() => {
    mocks.masterCustody = "phone";
  });

  it("静默签名钱包：显地址 + Done，不铺金额框 / summary / Receive address 入口", async () => {
    const renderer = await renderNode(<DepositPanel />);

    expect(byTestId(renderer.container, "deposit-embedded-address")).toBeDefined();
    expectText(renderer.container, "0x7777777777777777777777777777777777777777");
    expect(byTestId(renderer.container, "deposit-embedded-done")).toBeDefined();
    expect(byTestId(renderer.container, "deposit-amount")).toBeUndefined();
    expect(byTestId(renderer.container, "deposit-submit")).toBeUndefined();
    expect(byTestId(renderer.container, "deposit-fee")).toBeUndefined();
    expect(
      renderer.container.queryAll((element) => textContent(element) === "Receive address"),
    ).toHaveLength(0);
    // need-funds 不出状态行：地址块本身即引导。
    expect(byTestId(renderer.container, "deposit-embedded-status")).toBeUndefined();

    await act(async () => renderer.unmount());
  });

  it("外部钱包：维持输金额手动签，不启动自动桥", async () => {
    mocks.masterCustody = "phone";
    const renderer = await renderNode(<DepositPanel />);

    expect(byTestId(renderer.container, "deposit-amount")).toBeDefined();
    expect(byTestId(renderer.container, "deposit-embedded-address")).toBeUndefined();
    expect(mocks.autoDepositOptions?.enabled).toBe(false);

    await act(async () => renderer.unmount());
  });

  it("Share address：最低额就绪 ⇒ 可点，把地址 + 与页面同源的警示上下文交给分享 sheet（SIGLA-916）", async () => {
    const renderer = await renderNode(<DepositPanel />);

    const share = requireTestId(renderer.container, "deposit-embedded-share");
    expect(textContent(share)).toBe("Share address");
    expect(share.props.disabled).toBe(false);
    await act(async () => (share.props.onPress as () => void)());

    const presented = presentedBody(renderer.container, "EmbeddedDepositShareSheet");
    if (presented === undefined) throw new Error("share sheet not presented");
    const sheet = presented as unknown as {
      props: { address: string; notice: Record<string, unknown> };
    };
    expect(sheet.props.address).toBe("0x7777777777777777777777777777777777777777");
    expect(sheet.props.notice).toMatchObject({
      asset: "USDC",
      chainLabel: "Arbitrum Sepolia",
      route: expect.objectContaining({ id: "cctp" }),
    });
    expect(sheet.props.notice.minUsdc).not.toBeNull();
    // 页面警示与分享警示同一份拼装：页面上印的就是 notice 推出的那句。
    expectText(
      renderer.container,
      `Important: This address only accepts native USDC on Arbitrum Sepolia (not USDC.e or other chains), and requires a small amount of ETH for gas. Minimum deposit is ${String(sheet.props.notice.minUsdc)} USDC.`,
    );

    await act(async () => renderer.unmount());
  });

  it("Share address：最低额未就绪 ⇒ 置灰（导出物不得缺最小额上下文）", async () => {
    // CCTP 费用读失败 ⇒ 拿不到最低额。
    mocks.cctpFee = "error";
    try {
      const renderer = await renderNode(<DepositPanel />);

      expect(requireTestId(renderer.container, "deposit-embedded-share").props.disabled).toBe(true);

      await act(async () => renderer.unmount());
    } finally {
      mocks.cctpFee = "ready";
    }
  });

  it("到账桥入 phase 渲染：need-gas 引导补 ETH 后确认，ready 亮「存入」由用户点按，bridging 宣告入账中", async () => {
    mocks.autoDepositPhase = "need-gas";
    const renderer = await renderNode(<DepositPanel />);
    expect(textContent(requireTestId(renderer.container, "deposit-embedded-status"))).toBe(
      "USDC received. Send a small amount of ETH to this address for gas, then confirm the deposit.",
    );
    expect(byTestId(renderer.container, "deposit-embedded-bridge")).toBeUndefined();

    mocks.autoDepositPhase = "ready";
    await rerender(renderer, <DepositPanel />);
    expect(textContent(requireTestId(renderer.container, "deposit-embedded-status"))).toBe(
      "12.5 USDC received. Confirm once to move it into your trading account.",
    );
    const bridge = requireTestId(renderer.container, "deposit-embedded-bridge");
    expect(textContent(bridge)).toBe("Deposit 12.5 USDC");
    expect(mocks.arrivalBridge).not.toHaveBeenCalled();
    await act(async () => (bridge.props as { onPress: () => void }).onPress());
    expect(mocks.arrivalBridge).toHaveBeenCalledTimes(1);

    mocks.autoDepositPhase = "bridging";
    await rerender(renderer, <DepositPanel />);
    expect(textContent(requireTestId(renderer.container, "deposit-embedded-status"))).toBe(
      "Depositing USDC into your trading account…",
    );

    await act(async () => renderer.unmount());
  });

  it("自动桥启用门：桥上链由 headless 写 Flow，不再经壳回调接力到账检测", async () => {
    const renderer = await renderNode(<DepositPanel />);

    expect(mocks.autoDepositOptions?.enabled).toBe(true);
    expect(mocks.autoDepositOptions).not.toHaveProperty("onSubmitted");

    await act(async () => renderer.unmount());
  });

  it.each([
    ["crediting", false],
    ["slow", false],
    ["credited", true],
  ] as const)(
    "上一笔 Flow phase=%s ⇒ 自动桥启用=%s（同一账户至多一条进行中的 Flow）",
    async (phase, enabled) => {
      seedDepositFlow(phase, { origin: "receive-address" });
      const renderer = await renderNode(<DepositPanel />);

      expect(mocks.autoDepositOptions?.enabled).toBe(enabled);

      await act(async () => renderer.unmount());
    },
  );

  it.each(["confirming", "processing", "arrived"] as const)(
    "提现 Flow 为 %s ⇒ 自动桥停用，Flow 结束后恢复（提现到账的 USDC 不得被桥回，ADR-0160 决策 5）",
    async (phase) => {
      const endFlow = seedWithdrawalFlow(phase);
      const renderer = await renderNode(<DepositPanel />);
      expect(mocks.autoDepositOptions?.enabled).toBe(false);

      await act(async () => endFlow());
      await settle();
      expect(mocks.autoDepositOptions?.enabled).toBe(true);

      await act(async () => renderer.unmount());
    },
  );

  it("自动桥发出后与 external 同一套到账展示：Flow 入账中 ⇒ Waiting for credit…", async () => {
    seedDepositFlow("crediting", { origin: "receive-address" });
    const renderer = await renderNode(<DepositPanel />);

    expectText(renderer.container, "Waiting for credit…");
    expect(byTestId(renderer.container, "deposit-embedded-address")).toBeUndefined();

    await act(async () => renderer.unmount());
  });

  it("route 仍是 Legacy 占位 ⇒ 不启动自动桥、不铺地址面", async () => {
    // HL usdcRouting 读一直不回 ⇒ route 停在 Legacy 占位。
    mocks.usdcRouting = "pending";
    const renderer = await renderNode(<DepositPanel />);

    expect(mocks.autoDepositOptions?.enabled).toBe(false);
    expect(byTestId(renderer.container, "deposit-embedded-address")).toBeUndefined();

    await act(async () => renderer.unmount());
  });

  it("HyperEVM route 不进 B1 网络选项（自动桥 gas 判据钉死 Arbitrum ETH）", async () => {
    mocks.spotTokens = [USDC_SPOT_TOKEN];
    const renderer = await renderNode(<DepositPanel />);

    const sheet = await openNetworkSheet(renderer.container);
    expect(sheet.options.map((option) => option.value)).not.toContain("hyperevm");

    await act(async () => renderer.unmount());
  });
});

// 签名方恒为 master 钱包（SIGLA-921）：HL bridge 按发送方入账，签名方若不是 master，资金会进错 HL 账户。
// master = 0x7777…。
describe("DepositPanel — 签名方 = master 钱包（SIGLA-921）", () => {
  beforeEach(() => {
    mocks.params = {};
    mocks.usdcRouting = "cctp";
    mocks.cctpFee = "ready";
    mocks.balanceByRoute = { cctp: "38.8", "legacy-bridge": "8" };
    mocks.masterCustody = "phone";
    mocks.autoDepositOptions = null;
  });

  afterEach(() => {
    mocks.masterCustody = "phone";
    mocks.usdtSwapEnabled = false;
  });

  it("外部 master ⇒ 手动签 CCTP 充值由 master 钱包签授权（from = master）", async () => {
    const renderer = await renderNode(<DepositPanel />);
    await typeAmount(renderer.container, "10");
    await pressSubmit(renderer.container);

    // CCTP：EIP-3009 `ReceiveWithAuthorization` 由 master 签，收款方 = CCTP extension。
    const [signer, payload] = walletCalls("eth_signTypedData_v4")[0] as [string, string];
    expect(signer).toBe(MASTER);
    const typed = JSON.parse(payload) as { message: { from: string; to: string; value: string } };
    expect(typed.message).toMatchObject({
      from: MASTER,
      to: "0x2222222222222222222222222222222222222222",
      value: "10000000",
    });

    await act(async () => renderer.unmount());
  });

  it("外部 master ⇒ USDT 兑换面板收到 master 钱包", async () => {
    mocks.network = "mainnet";
    mocks.usdtSwapEnabled = true;
    mocks.usdtAllowlist = [MASTER];
    const renderer = await renderSwapWithAmount("10");

    expect(requireTestId(renderer.container, "deposit-usdt-swap")).toBeTruthy();
    // 报价的 fromAddress = 兑换编排拿到的签名钱包地址（swap 收款方也钉死为它）。
    expect(mocks.usdtQuote).toHaveBeenLastCalledWith(
      expect.objectContaining({ fromAddress: MASTER }),
    );

    await act(async () => renderer.unmount());
  });

  it("embedded master ⇒ 自动桥收到 master 钱包，启用门不变", async () => {
    mocks.masterCustody = "local";
    const renderer = await renderNode(<DepositPanel />);

    expect(mocks.autoDepositOptions?.wallet?.address).toBe(MASTER);
    expect(mocks.autoDepositOptions?.enabled).toBe(true);

    await act(async () => renderer.unmount());
  });

  it("master 钱包未就绪 ⇒ 无签名钱包，CTA 置灰不崩、点了也不向任何钱包发请求", async () => {
    mocks.masterCustody = null;
    const renderer = await renderNode(<DepositPanel />);

    await typeAmount(renderer.container, "10");
    expect(requireTestId(renderer.container, "deposit-submit").props.disabled).toBe(true);
    await pressSubmit(renderer.container);
    expect(mocks.walletRequest).not.toHaveBeenCalled();

    await act(async () => renderer.unmount());
  });
});
