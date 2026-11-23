// SIGLA-504：原生提现纵切片的确定性覆盖。
//
// 反证的两条硬边界：①MAX / 校验 / executor 三处必须是**同一个** mode-aware 上限
// （`maxWithdrawableForMode` 的返回值），壳里不许出现第二份算法；②壳内没有 raw exchange /
// SDK 写调用，提交只经 `@sigla/funds` 的 published mutation。
//
// 不 mock 包根（ADR-0323 §5）：账户会话 / 账户模式走 `TestAccountProvider`；提现会话（capability 选择 / USDC
// 提现报价与写 / HyperEVM 提现 / Withdrawal Flow）、目的地制裁闸、上次地址、Unit 提现全部跑真 funds hook，外部 I/O
// 只在 `TestFundsProvider` 的 io 替身：usdcRouting、CoreDepositWallet 提现费、Unit 报价表与 `/gen`、HL info
// （`preTransferCheck`）与 exchange 写口（`usdClassTransfer` / `sendToEvmWithData` / `spotSend`）。Flow 相位经
// `@sigla/funds/testing` 的真 `withdrawalFlowStore` 推到位；写后回读跑真 `useRefreshAccountBalances`。
// Perps 摘要读走 perps fake runtime 的真 `useAccountSummary`（摆一份真 `AccountSummary`，上限方法挂 spy）。
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BigNumber from "bignumber.js";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TestAccountProvider } from "@sigla/account/testing";
import type { FundingRouteNetworkConfig, WithdrawDestinationNetwork } from "@sigla/funds";
import {
  rememberWithdrawDestination,
  resetFundsStores,
  TestFundsProvider,
  withdrawalFlowKey,
  withdrawalFlowStore,
} from "@sigla/funds/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import {
  AccountSummary,
  createTestPerpsRuntime,
  type TestPerpsRuntime,
} from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress, type Address, type NetworkConfig } from "@sigla/shared-kernel";
import { spotRuntimeSlot, type SpotBalanceFields, type SpotTokenMetadata } from "@sigla/spot";
import { createTestSpotRuntime, type TestSpotRuntime } from "@sigla/spot/testing";

import { bindPlatformRuntime, platformRuntime } from "../../../boot/platformRuntime";
import { WithdrawPanel } from "./WithdrawPanel";

// 面板里的 funds hook 读平台 runtime（ADR-0323 §3）：绑壳的同一实例（其 network 即本文件的 networkConfig 夹具）。
// Spot 读（元数据 / 余额 / 写后回读）走真 hook + fake runtime：tokens / 余额 / 读态取自 `mocks`；
// 元数据走 React Query，换用例清缓存。
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
let spotRuntime: TestSpotRuntime | undefined;

function createSpotRuntime(): TestSpotRuntime {
  const tokens = mocks.spotTokens as readonly SpotTokenMetadata[];
  const { isLoading, isError } = mocks.spotBalanceState;
  spotRuntime = createTestSpotRuntime(
    isLoading
      ? // 快照未到：余额读永不落地。
        { tokens, info: { spotClearinghouseState: () => new Promise<never>(() => undefined) } }
      : isError
        ? { tokens, accountError: new Error("spot state unavailable") }
        : { tokens, balances: mocks.spotBalances },
  );
  return spotRuntime;
}

// Perps 账户摘要：真 `useAccountSummary` 读 fake runtime 摆的 `AccountSummary`（perp withdrawable = 7）。
// 上限只认实体的 `maxWithdrawableForMode`：在这份实例上挂 spy，MAX 展示 / 校验 / 提交都必须落在它的返回值上。
// `summary: false` = HTTP 快照读失败且无 WS 帧（真 feed 连续失败达阈值才对外 isError）。
// 写后回读的 perps 腿落在摘要 feed 的 `refreshAll` 上，挂探针断言接线。
let perpsRuntime: TestPerpsRuntime;
let refreshPerpsSummary: ReturnType<typeof vi.spyOn>;

function createPerpsRuntime(): TestPerpsRuntime {
  if (!mocks.summary) {
    perpsRuntime = createTestPerpsRuntime();
    perpsRuntime.info.getAccountState = () => Promise.reject(new Error("summary unavailable"));
  } else {
    const summary = new AccountSummary({
      address: asAddress(MASTER),
      accountValue: "7",
      totalMarginUsed: "0",
      withdrawable: "7",
      positions: [],
    });
    vi.spyOn(summary, "maxWithdrawableForMode").mockImplementation((isUnified: boolean) =>
      mocks.maxWithdrawableForMode(isUnified),
    );
    perpsRuntime = createTestPerpsRuntime({ accountSummary: summary });
  }
  refreshPerpsSummary = vi.spyOn(perpsRuntime.account.summary, "refreshAll");
  return perpsRuntime;
}

/** HL `userAbstraction` 替身：真 `useAccountMode` 经 `TestAccountProvider` 的 account mode 仓库读它。 */
function userAbstraction(): Promise<never> {
  mocks.accountModeReads += 1;
  if (mocks.accountModeError) return Promise.reject(new Error("account mode unavailable"));
  // 未解析 = 一直不回。
  if (mocks.accountMode === undefined) return new Promise<never>(() => undefined);
  return Promise.resolve(mocks.accountMode as never);
}

/** HL `preTransferCheck` 替身：真制裁闸（`useWithdrawDestinationScreening`）按 `screeningStatus` 作答。 */
function preTransferCheck({ user, source }: { user: string; source: string }) {
  mocks.screeningCalls.push({ master: source, destination: user });
  const answer = { fee: "0", userExists: true, userHasSentTx: true };
  switch (mocks.screeningStatus) {
    case "checking":
      return new Promise<never>(() => undefined);
    case "unavailable":
      return Promise.reject(new Error("info unavailable"));
    case "sanctioned":
      return Promise.resolve({ ...answer, isSanctioned: true });
    default:
      return Promise.resolve({ ...answer, isSanctioned: false });
  }
}

// 纯函数拼树（不做 wrapper 组件）：React Compiler 会把读模块级 mocks 的 wrapper 记忆化。
// 账户会话绑壳的同一平台实例（夹具 network），funds 共用本文件的 QueryClient。
function withPlatformRuntime(node: ReactNode) {
  return (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindPlatformRuntime(),
          bindRuntime(spotRuntimeSlot, createSpotRuntime()),
          bindRuntime(perpsRuntimeSlot, createPerpsRuntime()),
        ]}
      >
        <TestAccountProvider
          platform={platformRuntime}
          account={MASTER}
          custody={mocks.custody}
          accountMode={{ info: { userAbstraction } }}
        >
          <TestFundsProvider
            queryClient={queryClient}
            io={{
              info: { preTransferCheck },
              exchange: {
                spotSend: mocks.spotSend,
                usdClassTransfer: mocks.usdClassTransfer,
                sendToEvmWithData: mocks.sendToEvmWithData,
              },
              readUsdcRouting: () =>
                Promise.resolve({ depositRoute: "cctp", withdrawalRoute: "cctp" }),
              readCctpWithdrawFee: () =>
                mocks.feeError !== null
                  ? Promise.reject(mocks.feeError)
                  : Promise.resolve(new BigNumber(mocks.cctpFee)),
              readUnitVendorQuotes: () => Promise.resolve({ quotes: new Map(mocks.unitQuotes) }),
              readUnitGeneratedAddress: unitGen,
            }}
            // 账本读一直不回：Flow 相位只由本文件经真 store 推进，核实 / 收据 watch 不抢先改判。
            ledger={{ read: () => new Promise(() => undefined) }}
          >
            {node}
          </TestFundsProvider>
        </TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

/** Unit `/gen` 反查（funds io 替身）：按 `mocks.unitGen` 作答，请求路径记进 `mocks.genRequests`。 */
function unitGen(
  apiUrl: string,
  request: {
    sourceChain: string;
    destinationChain: string;
    asset: string;
    destinationAddress: string;
  },
) {
  mocks.genRequests.push(
    `${apiUrl}/gen/${request.sourceChain}/${request.destinationChain}/${request.asset}/${request.destinationAddress}`,
  );
  const gen = mocks.unitGen;
  if (gen.status === "loading") return new Promise<never>(() => undefined);
  return Promise.resolve(
    gen.status === "ready"
      ? { address: gen.protocolAddress, status: "OK" }
      : { address: "", status: "error" },
  );
}

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const MASTER = "0x7777777777777777777777777777777777777777";

const mocks = vi.hoisted(() => ({
  identity: { status: "authenticated", address: "0x7777777777777777777777777777777777777777" } as {
    status: string;
    address?: string;
  },
  // master 托管形态（`TestAccountProvider`）：mobile 只有密钥金库钱包（ADR-0182）⇒ 缺省 local；
  // null = master 未就绪。任何托管形态 `canSpendOutsideApp` 都为假（ADR-0160）⇒ 目的地恒由用户填写。
  custody: "local" as "local" | "phone" | null,
  // 账户模式读（HL `userAbstraction` 替身）：undefined = 一直不回；error = 读失败；reads = 被读次数（Retry 断言）。
  accountMode: "default" as string | undefined,
  accountModeError: false,
  accountModeReads: 0,
  // 上限是 spy：MAX 展示 / 手输校验 / 提交必须全部落在它的返回值上。
  maxWithdrawableForMode: vi.fn((isUnified: boolean) =>
    isUnified ? new BigNumber("120.5") : new BigNumber("42.129999"),
  ),
  summary: true,
  // CoreDepositWallet 提现费（funds io 替身）：human USDC；feeError 非 null = 读失败。
  cctpFee: "0.2",
  feeError: null as Error | null,
  // HL exchange 写口（funds fake runtime 的 exchange 替身）：真 `useWithdraw` 经它提交 USDC 提现——
  // 分离账户缺口先 `usdClassTransfer`（spot→perp），CCTP 提现腿是 `sendToEvmWithData`。
  usdClassTransfer: vi.fn((_params: unknown): Promise<unknown> =>
    Promise.resolve({ status: "ok" }),
  ),
  sendToEvmWithData: vi.fn((_params: unknown): Promise<unknown> =>
    Promise.resolve({ status: "ok" }),
  ),
  routerBack: vi.fn(),
  // Unit vendor：授权开关（夹具网络的 `getFundingVendorAuthorization`）+ 报价表（funds io 替身，按 network key）。
  unitAuthorized: false,
  unitQuotes: [] as [
    string,
    { depositFee: string; withdrawalFee: string; depositEta: string; withdrawalEta: string },
  ][],
  // HyperEVM route 资产解析（SIGLA-875）：默认空，个别用例注入真实 USDC token 触发该 route 发布。
  spotTokens: [] as unknown[],
  // Unit 提现（SIGLA-877）：spot 余额行、`/gen` 反查态与 mutation 替身。
  spotBalances: [] as SpotBalanceFields[],
  // spot 余额快照读态（SIGLA-891）：空列表分不清未加载 / 读失败 / 真 0，靠这两位区分。
  spotBalanceState: { isLoading: false, isError: false },
  // Unit `/gen` 反查作答（真 `useUnitWithdrawAddress` 经 io 替身读它）与已发出的请求路径。
  unitGen: { status: "loading" } as
    | { status: "loading" }
    | { status: "unavailable" }
    | { status: "ready"; protocolAddress: string },
  genRequests: [] as string[],
  // HL exchange 写口 `spotSend`（funds fake runtime 的 exchange 替身）：真 `useUnitWithdraw` 经它提交。
  spotSend: vi.fn((_params: unknown): Promise<unknown> => Promise.resolve({ status: "ok" })),
  // 提现目的地址（ADR-0160）：上次地址走真 store（`rememberWithdrawDestination`），制裁闸走真 hook，
  // 这里只控制 HL `preTransferCheck` 的作答并记下查询；校验 `validateWithdrawDestination` 走真实实现。
  screeningStatus: "clear" as string,
  screeningCalls: [] as { master: string; destination: string }[],
  clipboard: vi.fn(() => Promise.resolve(true)),
  // 离开护栏（SIGLA-888）：真实 `useFundingLeaveGuard` 跑在各面板里，只替身导航那一层。
  usePreventRemove: vi.fn(),
}));

const networkConfig = vi.hoisted(
  () =>
    ({
      getCurrentNetwork: () => "testnet",
      getChainId: () => 421_614,
      getRpcUrl: () => "https://rpc.example",
      getUsdcDecimals: () => 6,
      getMinDepositUsdc: () => "5",
      getCircleUsdcAddress: () => "0x1111111111111111111111111111111111111111",
      getCctpExtensionAddress: () => "0x2222222222222222222222222222222222222222",
      getCctpMessageTransmitterAddress: () => "0x8888888888888888888888888888888888888888",
      getCctpForwarderAddress: () => "0x3333333333333333333333333333333333333333",
      getCoreDepositWalletAddress: () => "0x4444444444444444444444444444444444444444",
      getHyperEvmUsdcAddress: () => "0x5555555555555555555555555555555555555555",
      getHyperEvmRpcUrl: () => "https://hyperevm.example",
      getHyperEvmChainId: () => 998,
      getLegacyUsdcAddress: () => "0x5555555555555555555555555555555555555555",
      getLegacyBridgeAddress: () => "0x6666666666666666666666666666666666666666",
      isCctpFundingEnabled: () => true,
      // 夹具即 testnet：Core↔EVM transfer mainnet fail closed（SIGLA-418）在这里放行，
      // 让本文件的 HyperEVM route 用例（见文末）能真的解析出资产。
      isCoreEvmTransferEnabled: () => true,
      // Funding Capability 投影必读的 vendor 授权开关（SIGLA-871）；生产恒 false，Unit 用例按需打开。
      getFundingVendorAuthorization: () => ({ unit: mocks.unitAuthorized, usdtSwap: false }),
      // 夹具即 testnet：Unit 提现网络闸放行（mainnet fail closed 见 NetworkConfig.test）。
      isUnitWithdrawEnabled: () => true,
      getFundingLaunchAssets: () => null,
      // USDT 兑换充值发布门（SIGLA-880）：选择 hook 两方向共用、恒读；夹具即 testnet ⇒ 关。
      isUsdtSwapEnabled: () => false,
      getUsdtSwapAllowlist: () => [],
      // Withdrawal Flow 视图的 HL 交易 / 历史链接。
      getExplorerTxUrl: (hash: string) => `https://explorer.example/tx/${hash}`,
      getExplorerAddressUrl: (address: string) => `https://explorer.example/address/${address}`,
    }) satisfies FundingRouteNetworkConfig & {
      getFundingVendorAuthorization: () => { unit: boolean; usdtSwap: boolean };
      isCoreEvmTransferEnabled: () => boolean;
      isUnitWithdrawEnabled: () => boolean;
      getFundingLaunchAssets: () => readonly string[] | null;
      isUsdtSwapEnabled: () => boolean;
      getUsdtSwapAllowlist: () => readonly string[] | null;
      getHyperEvmUsdcAddress: () => `0x${string}`;
      getExplorerTxUrl: (hash: string) => string;
      getExplorerAddressUrl: (address: string) => string;
      // 提现目的地址校验读当前网络的协议合约（ADR-0160）。
    } & WithdrawDestinationNetwork,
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
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("expo-clipboard", () => ({ setStringAsync: mocks.clipboard }));
vi.mock("expo-router", () => ({ useRouter: () => ({ back: mocks.routerBack }) }));
vi.mock("expo-router/react-navigation", () => ({
  usePreventRemove: mocks.usePreventRemove,
  useNavigation: () => ({ setOptions: vi.fn() }),
}));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, index) => `${text}${part}${String(values[index] ?? "")}`, ""),
    i18n: {
      _: (
        descriptor: string | { id: string; message?: string; values?: Record<string, unknown> },
      ) =>
        typeof descriptor === "string"
          ? descriptor
          : (descriptor.message ?? descriptor.id).replace(/\{(\w+)\}/g, (_, key: string) =>
              String(descriptor.values?.[key] ?? `{${key}}`),
            ),
    },
  }),
}));
vi.mock("@lingui/react", () => {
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
    useLingui: () => ({
      _: translate,
      t: (strings: TemplateStringsArray, ...values: unknown[]) =>
        strings.reduce((text, part, index) => `${text}${part}${String(values[index] ?? "")}`, ""),
      i18n: { _: translate },
    }),
  };
});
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
vi.mock("../../../platform/auth/readIdentityContext", () => ({
  useReadIdentity: () => mocks.identity,
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({
    primary: "primary",
    primaryForeground: "primaryForeground",
    text3: "text3",
  }),
}));
vi.mock("../../../platform/errors/PresentationErrorText", () => ({
  PresentationErrorText: ({ summary, testID }: { summary: string; testID?: string }) =>
    createElement("Text", { testID }, summary),
}));
vi.mock("../../../ui", async () => ({
  Icon: "Ionicons",
  ...(await vi.importActual("../../../ui/foundation/fixedColors")),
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
  Field: "TextInput",
  FormScrollView: "ScrollView",
  KEYBOARD_BOTTOM_OFFSET: 16,
}));
vi.mock("../../settings/account/setup/LoginGate", () => ({ LoginGate: "LoginGate" }));
// 资产 sheet 行的形态归 FundingAssetChoice.test；这里只取卡交出的 `onSelect` 换资产。
vi.mock("../FundingAssetSheet", () => ({ FundingAssetSheet: "FundingAssetSheet" }));

function textContent(instance: TestInstance): string {
  return instance.children
    .map((child) => (typeof child === "string" ? child : textContent(child)))
    .join("");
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

/** 卡自持的原生 sheet 在树里呈现出的 body（替身只在呈现期间挂载 children）。 */
function presentedBody(container: TestInstance, type: string): TestInstance | undefined {
  return container.queryAll((element) => element.type === type)[0];
}

function hasText(container: TestInstance, text: string): boolean {
  return container.queryAll((element) => textContent(element) === text).length > 0;
}

// 本轮渲染里是否有任一面板要求挡离开（面板 + 子面板各调一次，任一 true 即挡）。
function leaveBlocked(): boolean {
  return mocks.usePreventRemove.mock.calls.some(([blocked]) => blocked === true);
}

async function render(requestedCoin: string | null = null) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () =>
    renderer.render(withPlatformRuntime(<WithdrawPanel requestedCoin={requestedCoin} />)),
  );
  // spot 元数据（React Query）与余额首拉（账户 feed 合帧）是异步落地的：给几拍真实时钟让读态稳定。
  for (let i = 0; i < 5; i += 1) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  }
  return renderer;
}

/** USDC 表单的金额框（目的地输入框之外的那个 TextInput）。 */
function amountInput(container: TestInstance): TestInstance {
  const input = container.queryAll(
    (candidate) =>
      candidate.type === "TextInput" && candidate.props.testID !== "withdraw-destination-input",
  )[0];
  if (!input) throw new Error("Missing amount input");
  return input;
}

async function type(renderer: { container: TestInstance }, value: string) {
  await act(async () => amountInput(renderer.container).props.onChangeText(value));
}

/** 让 React Query / 异步读（制裁闸、`/gen`、提交 mutation）落地。 */
async function settle(ms = 10) {
  await act(() => new Promise((resolve) => setTimeout(resolve, ms)));
}

/** 记下「上次用过的提现目的地址」（真 store，按夹具网络 + master 分键）。 */
function rememberLast(destination: string) {
  rememberWithdrawDestination(
    platformRuntime.network.getCurrentNetwork(),
    MASTER as Address,
    destination as Address,
  );
}

// 目的地恒由用户填写（ADR-0160）：目的地以外的用例缺省预填一个上次用过的合法地址（制裁闸 clear），
// 让金额 / 上限 / 提交断言不必每条都先填目的地；目的地本身的用例在其 describe 里清掉它。
const REMEMBERED_DESTINATION = "0xcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd";

beforeEach(() => {
  resetFundsStores();
  rememberLast(REMEMBERED_DESTINATION);
  mocks.identity = { status: "authenticated", address: MASTER };
  mocks.custody = "local";
  mocks.screeningStatus = "clear";
  mocks.screeningCalls = [];
  mocks.clipboard.mockClear();
  mocks.accountMode = "default";
  mocks.accountModeError = false;
  mocks.accountModeReads = 0;
  mocks.maxWithdrawableForMode = vi.fn((isUnified: boolean) =>
    isUnified ? new BigNumber("120.5") : new BigNumber("42.129999"),
  );
  mocks.summary = true;
  mocks.cctpFee = "0.2";
  mocks.feeError = null;
  mocks.usdClassTransfer.mockReset();
  mocks.usdClassTransfer.mockResolvedValue({ status: "ok" });
  mocks.sendToEvmWithData.mockReset();
  mocks.sendToEvmWithData.mockResolvedValue({ status: "ok" });
  mocks.routerBack = vi.fn();
  mocks.unitAuthorized = false;
  mocks.unitQuotes = [];
  // HyperEVM route 资产解析（SIGLA-875）：默认空 tokens 让 `useHyperEvmUsdcAsset` 稳定回 null。
  queryClient.clear();
  spotRuntime = undefined;
  mocks.spotTokens = [];
  mocks.spotBalances = [];
  mocks.spotBalanceState = { isLoading: false, isError: false };
  mocks.unitGen = { status: "loading" };
  mocks.genRequests = [];
  mocks.spotSend.mockReset();
  mocks.spotSend.mockResolvedValue({ status: "ok" });
  mocks.usePreventRemove.mockClear();
});

/** HL 明确拒绝（回包 `status: "err"`）：真写路径据此判「确定没提交」。 */
function hyperliquidRejection(message: string): Error {
  return Object.assign(new Error(message), { response: { status: "err", response: message } });
}

type FlowIntent = Parameters<ReturnType<typeof withdrawalFlowStore.getState>["begin"]>[1];
type FlowEvent = Parameters<ReturnType<typeof withdrawalFlowStore.getState>["dispatch"]>[1];

function flowKeyOf(master: string = MASTER): string {
  return withdrawalFlowKey(platformRuntime.network.getCurrentNetwork(), master);
}

/** master 名下当前 Flow（真 store）；无 = undefined。 */
function storedFlow(master: string = MASTER) {
  return withdrawalFlowStore.getState().flows[flowKeyOf(master)];
}

/** 经真 store 把 Withdrawal Flow 推到某一相位：`begin` 意图后依次 `dispatch` 事件（生产由提交编排写入）。 */
function seedFlow(intent: Partial<FlowIntent>, ...events: FlowEvent[]) {
  const full: FlowIntent = {
    amount: "10",
    asset: "USDC",
    targetNetwork: "arbitrum",
    routeId: "cctp",
    master: MASTER,
    destination: MASTER,
    maxFeeUsdc: "0.2",
    ...intent,
  };
  const key = flowKeyOf(full.master);
  withdrawalFlowStore.getState().begin(key, full);
  for (const event of events) withdrawalFlowStore.getState().dispatch(key, event);
}

/** HL 已接受（`accepted`）：`agoMs` = 距今多久提交（推过较慢 / 结束跟踪阈值用）。 */
function accepted(amount = "10", agoMs = 0): FlowEvent {
  return { type: "accepted", amount, signedNonce: "1", submittedAt: Date.now() - agoMs };
}

/** 提交结果未知（`unconfirmed`）：`agoMs` = 距今多久进入核实。 */
function unconfirmed(agoMs = 0): FlowEvent {
  const at = Date.now() - agoMs;
  return { type: "unconfirmed", signedNonce: "1", submittedAt: at, confirmingSince: at };
}

const ARRIVAL_TX = `0x${"ab".repeat(32)}` as const;

function arrival(amount: string) {
  return { txHash: ARRIVAL_TX, amount, time: Date.now(), claimKey: `claim-${amount}` };
}

/** 可控的未决 promise：模拟签名 / 提交在途，再按需落地。 */
function deferred() {
  let resolve!: (value: unknown) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<unknown>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** USDC 表单填金额后点提交，等写口落地。 */
async function submitAmount(renderer: { container: TestInstance }, amount: string) {
  await type(renderer, amount);
  await act(async () => requireTestId(renderer.container, "withdraw-submit").props.onPress());
  await settle();
}

/** 资产卡拉起资产 sheet 并选中某资产（真 `changeAsset`）。 */
async function pickAsset(container: TestInstance, symbol: string) {
  await act(async () => requireTestId(container, "withdraw-asset").props.onPress());
  const sheet = presentedBody(container, "FundingAssetSheet");
  if (sheet === undefined) throw new Error("asset sheet not presented");
  await act(async () => (sheet.props as { onSelect: (value: string) => void }).onSelect(symbol));
  await settle();
}

/** Unit BTC 报价（testnet 真 manifest 的 `bitcoin` 档）：授权打开后真 resolver 据此发布 Unit BTC 提现。 */
const BITCOIN_QUOTE: (typeof mocks.unitQuotes)[number] = [
  "bitcoin",
  { depositFee: "0.00001", withdrawalFee: "0.00001", depositEta: "14m", withdrawalEta: "14m" },
];

describe("WithdrawPanel — mode-aware 可提上限", () => {
  it.each([
    ["unifiedAccount", true, "120.50", "120.5"],
    ["portfolioMargin", true, "120.50", "120.5"],
    ["default", false, "42.12", "42.129999"],
  ])(
    "%s：可用额展示与 Max 填入都来自 maxWithdrawableForMode(%s)，壳不重算",
    async (mode, isUnified, display, filled) => {
      mocks.accountMode = mode;
      const renderer = await render();

      expect(mocks.maxWithdrawableForMode).toHaveBeenCalledWith(isUnified);
      const capacity = requireTestId(renderer.container, "withdraw-amount-capacity");
      expect(textContent(capacity)).toBe(`${display} USDC available`);

      await act(async () =>
        requireTestId(renderer.container, "withdraw-amount-max").props.onPress(),
      );
      expect(amountInput(renderer.container).props.value).toBe(filled);

      await act(async () => requireTestId(renderer.container, "withdraw-submit").props.onPress());
      await settle();
      // 真执行器按同一上限校验后才上 wire：提交的就是 MAX 填入的额（超上限会在签名前被拒，见下一条）。
      expect(mocks.sendToEvmWithData).toHaveBeenCalledTimes(1);
      expect(mocks.sendToEvmWithData.mock.calls[0]?.[0]).toMatchObject({
        amount: filled,
        // 统一账户从 spot 直接扣；分离账户先把缺口划进 perp 再从 perp 提。
        sourceDex: isUnified ? "spot" : "",
      });
      if (isUnified) {
        expect(mocks.usdClassTransfer).not.toHaveBeenCalled();
      } else {
        // 缺口 = 上限 − perp withdrawable（7）：执行器拿到的上限与 MAX 展示是同一个值，不是壳另算的一份。
        expect(mocks.usdClassTransfer).toHaveBeenCalledWith({
          amount: new BigNumber(filled).minus(7).toFixed(),
          toPerp: true,
        });
      }

      await act(async () => renderer.unmount());
    },
  );

  it("超出安全上限一个最小协议单位：签名前拒绝，不发 mutate", async () => {
    const renderer = await render();
    await type(renderer, "42.130000");

    expect(textContent(requireTestId(renderer.container, "withdraw-amount-error"))).toBe(
      "Insufficient balance",
    );
    expect(requireTestId(renderer.container, "withdraw-submit").props.disabled).toBe(true);
    await act(async () => requireTestId(renderer.container, "withdraw-submit").props.onPress());
    await settle();
    expect(mocks.usdClassTransfer).not.toHaveBeenCalled();
    expect(mocks.sendToEvmWithData).not.toHaveBeenCalled();

    // 恰好等于上限则放行——证明上面那条不是「恒不可提交」的假绿。
    await type(renderer, "42.129999");
    expect(requireTestId(renderer.container, "withdraw-submit").props.disabled).toBe(false);

    await act(async () => renderer.unmount());
  });

  it("合法零余额显示为 0，不退化成 loading / error", async () => {
    mocks.maxWithdrawableForMode = vi.fn(() => new BigNumber(0));
    const renderer = await render();

    expect(textContent(requireTestId(renderer.container, "withdraw-amount-capacity"))).toBe(
      "0.00 USDC available",
    );
    expect(byTestId(renderer.container, "withdraw-balance-unavailable")).toBeUndefined();

    await act(async () => renderer.unmount());
  });
});

describe("WithdrawPanel — 输入与最低额", () => {
  it.each([
    // CTA 恒宣告动作：金额缺失 / 非法只置灰，原因由金额框下的报错行承担（D6）。
    ["", "Withdraw USDC"],
    ["1.5", "Withdraw 1.3 USDC to Arbitrum Sepolia"],
  ])("金额 %s → CTA %s", async (amount, cta) => {
    const renderer = await render();
    if (amount !== "") await type(renderer, amount);
    expect(hasText(renderer.container, cta)).toBe(true);
    await act(async () => renderer.unmount());
  });

  it.each(["1..2", "-5", "12a", "1.2.3"])("非法输入 %s 被拒绝，保留上一版", async (bad) => {
    const renderer = await render();
    await type(renderer, "1.2");
    await type(renderer, bad);
    expect(amountInput(renderer.container).props.value).toBe("1.2");
    await act(async () => renderer.unmount());
  });

  it("低于 route 最低额 → 金额框下印真实最低额，且不可提交", async () => {
    const renderer = await render();
    await type(renderer, "0.1");

    // CCTP 最低额 = route fee + 1 个协议单位。
    expect(textContent(requireTestId(renderer.container, "withdraw-amount-error"))).toBe(
      "Minimum withdrawal: 0.4 USDC",
    );
    expect(requireTestId(renderer.container, "withdraw-submit").props.disabled).toBe(true);

    await act(async () => renderer.unmount());
  });

  it("route fee 取不到时 fail closed：显示费用错误且不可提交", async () => {
    mocks.feeError = new Error("fee down");
    const renderer = await render();
    await type(renderer, "10");

    expect(byTestId(renderer.container, "withdraw-fee-error")).toBeDefined();
    expect(requireTestId(renderer.container, "withdraw-submit").props.disabled).toBe(true);
    await act(async () => requireTestId(renderer.container, "withdraw-submit").props.onPress());
    await settle();
    expect(mocks.usdClassTransfer).not.toHaveBeenCalled();
    expect(mocks.sendToEvmWithData).not.toHaveBeenCalled();

    await act(async () => renderer.unmount());
  });
});

describe("WithdrawPanel — route 锁定（ADR-0145 决策 4）", () => {
  it("withdraw 恒只用 usdcRouting 给的默认 route，不出可选的第二项——网络行锁定展示", async () => {
    // 用「确定没提交」那一档（HL 明确拒绝）：unknown 会走整屏状态，本例要验的是表单内的错误。
    mocks.sendToEvmWithData.mockRejectedValueOnce(hyperliquidRejection("previous failure"));
    const renderer = await render();
    // 不超 perp withdrawable（7）⇒ 单腿：直接 CCTP 提现。
    await submitAmount(renderer, "5");
    // 夹具 usdcRouting 给 withdrawalRoute: "cctp" ⇒ executor 走的就是 CCTP 腿（`sendToEvmWithData`），用户不手选。
    expect(mocks.sendToEvmWithData).toHaveBeenCalledTimes(1);
    expect(mocks.sendToEvmWithData.mock.calls[0]?.[0]).toMatchObject({
      token: "USDC",
      destinationRecipient: REMEMBERED_DESTINATION,
    });
    expect(byTestId(renderer.container, "withdraw-error")).toBeDefined();

    // 单一 route ⇒ FundingNetworkChoice 退回锁定展示，不给 legacy 这个第二项可点。
    // 同一张卡但不可点：不是 Pressable、无 chevron，只标 🔒。
    const card = requireTestId(renderer.container, "withdraw-network");
    expect(card.props.onPress).toBeUndefined();
    expect(card.queryAll((node) => node.props.name === "chevron-forward").length).toBe(0);
    expect(hasText(renderer.container, "Only network supported")).toBe(true);
    expect(hasText(renderer.container, "Arbitrum Sepolia (Legacy Bridge)")).toBe(false);

    await act(async () => renderer.unmount());
  });
});

describe("WithdrawPanel — 非写状态", () => {
  // AuthGate 三分支判定下（SIGLA-824），unconfigured 与 unauthenticated 同归 guest 分支的 `kind`，
  // 但按 `reason` 再分叉：unconfigured 出诊断文案，不与「确已登出」共用会点了也签不了的 LoginGate。
  it("未配置登录 → 明确说明，不铺表单，不出 LoginGate", async () => {
    mocks.identity = { status: "unconfigured" };
    const renderer = await render();
    expect(
      hasText(renderer.container, "Sign-in is not configured, so withdrawals are unavailable."),
    ).toBe(true);
    expect(renderer.container.queryAll((e) => e.type === "LoginGate")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("未登录 → LoginGate", async () => {
    mocks.identity = { status: "unauthenticated" };
    const renderer = await render();
    expect(requireElement(renderer.container, "LoginGate")).toBeTruthy();
    await act(async () => renderer.unmount());
  });

  it("master wallet 准备中 → 不猜地址、不铺表单", async () => {
    mocks.custody = null;
    const renderer = await render();
    expect(hasText(renderer.container, "Preparing wallet…")).toBe(true);
    expect(byTestId(renderer.container, "withdraw-submit")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("账户模式未解析 → 不猜默认模式、不放行签名", async () => {
    mocks.accountMode = undefined;
    const renderer = await render();
    expect(byTestId(renderer.container, "withdraw-submit")).toBeUndefined();
    expect(mocks.maxWithdrawableForMode).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("账户模式读失败 → 明确状态 + 可恢复的 Retry", async () => {
    mocks.accountModeError = true;
    const renderer = await render();

    expect(byTestId(renderer.container, "withdraw-mode-unavailable")).toBeDefined();
    // Retry = 真 `useAccountMode` 重读一次 HL `userAbstraction`。
    const readsBefore = mocks.accountModeReads;
    await act(async () => requireElement(renderer.container, "Button").props.onPress());
    await settle();
    expect(mocks.accountModeReads).toBe(readsBefore + 1);

    await act(async () => renderer.unmount());
  });

  it("余额读失败 → 明确状态，不铺一张 max=0 的死表单", async () => {
    mocks.summary = false;
    const renderer = await render();
    // 真 feed 连续失败 3 次才对外 isError（首拉已失败一次）：经写后回读入口补两次，免得真等退避。
    for (let i = 0; i < 2; i += 1) {
      await act(() => perpsRuntime.account.summary.refreshAll().catch(() => undefined));
    }
    // 判错状态位按 rAF 合帧落地：等过一帧。
    await settle(50);
    expect(byTestId(renderer.container, "withdraw-balance-unavailable")).toBeDefined();
    expect(byTestId(renderer.container, "withdraw-submit")).toBeUndefined();
    await act(async () => renderer.unmount());
  });
});

describe("WithdrawPanel — 提交与三态反馈", () => {
  it("pending 期间禁止重复提交，并按真实执行计划印一签 / 两签", async () => {
    // 10 > perp withdrawable（7）⇒ 真执行计划两签：先 spot→perp 划转，再 CCTP 提现；两腿都先挂住。
    const transfer = deferred();
    mocks.usdClassTransfer.mockReturnValueOnce(transfer.promise);
    mocks.sendToEvmWithData.mockReturnValueOnce(new Promise(() => undefined));
    const renderer = await render();
    await submitAmount(renderer, "10");

    expect(hasText(renderer.container, "Transferring balance… (step 1 of 2)")).toBe(true);
    expect(requireTestId(renderer.container, "withdraw-submit").props.disabled).toBe(true);
    await act(async () => requireTestId(renderer.container, "withdraw-submit").props.onPress());
    await settle();
    expect(mocks.usdClassTransfer).toHaveBeenCalledTimes(1);

    // 第一腿落地 ⇒ 执行器推进到第二签。
    await act(async () => transfer.resolve({ status: "ok" }));
    await settle();
    expect(hasText(renderer.container, "Confirming withdrawal… (step 2 of 2)")).toBe(true);
    expect(mocks.sendToEvmWithData).toHaveBeenCalledTimes(1);

    await act(async () => renderer.unmount());
  });

  it("离开护栏：签名 / 提交期挡离开，提交回执后放行（SIGLA-888）", async () => {
    const leg = deferred();
    mocks.sendToEvmWithData.mockReturnValueOnce(leg.promise);
    const renderer = await render();
    await submitAmount(renderer, "5");
    expect(leaveBlocked()).toBe(true);

    // HL 接受 ⇒ Flow 进入处理中、mutation 不再在途；回执后的这一轮渲染放行离开。
    await act(async () => leg.resolve({ status: "ok" }));
    await settle();
    expect(storedFlow()?.stage).toBe("processing");
    mocks.usePreventRemove.mockClear();
    await act(async () => renderer.render(withPlatformRuntime(<WithdrawPanel />)));
    expect(leaveBlocked()).toBe(false);

    await act(async () => renderer.unmount());
  });

  // 回读挂在提现 mutation 上、成功与失败都触发（分离账户第一腿落地后第二腿才失败时，不刷就重试会
  // 拿旧 withdrawable 重复划转）——时机由 contexts/funds 的 useWithdraw 测试钉住；这里只断言接线。
  it("提交走会话守卫后上 wire，写后回读 = portfolio 的账户余额回读", async () => {
    const renderer = await render();
    await submitAmount(renderer, "10");

    expect(mocks.sendToEvmWithData).toHaveBeenCalledTimes(1);
    // 真 `useRefreshAccountBalances`：perps 腿刷 account 读（spot 腿 / 资金历史见 contexts/portfolio 测试）。
    expect(refreshPerpsSummary).toHaveBeenCalledTimes(1);

    await act(async () => renderer.unmount());
  });

  it.each([
    [Object.assign(new Error("User rejected"), { code: 4001 }), "Request rejected in your wallet"],
    // HL 明确拒绝：摘要即 HL 的拒绝原因。
    [hyperliquidRejection("Insufficient balance"), "Insufficient balance"],
  ])("确定没提交的失败保留可行动摘要，表单仍在（可安全重试）", async (cause, summary) => {
    mocks.sendToEvmWithData.mockRejectedValueOnce(cause);
    const renderer = await render();
    await submitAmount(renderer, "5");

    expect(textContent(requireTestId(renderer.container, "withdraw-error"))).toBe(summary);
    expect(byTestId(renderer.container, "withdraw-submit")).toBeDefined();
    expect(byTestId(renderer.container, "withdraw-flow-confirming")).toBeUndefined();
    // 确定没提交 ⇒ Flow 结束，不进核实。
    expect(storedFlow()).toBeUndefined();

    await act(async () => renderer.unmount());
  });

  it("核实确认没发出 ⇒ 表单说「Nothing was sent」、带回上次金额，可直接重试", async () => {
    // 无 HL 回包的传输层失败 = 结果未知 ⇒ Flow 进核实（确认中页）。
    mocks.sendToEvmWithData.mockRejectedValueOnce(new Error("network down"));
    const renderer = await render();
    await submitAmount(renderer, "10");
    expect(byTestId(renderer.container, "withdraw-flow-confirming")).toBeDefined();

    // 核实窗口过后的账本读确认没有本次出账 ⇒ Flow 结束、记下「没发出」。
    await act(async () =>
      withdrawalFlowStore.getState().applyLedgerEntries(flowKeyOf(), [], Date.now() + 600_000),
    );
    await settle();

    expect(byTestId(renderer.container, "withdraw-not-sent")).toBeDefined();
    expect(amountInput(renderer.container).props.value).toBe("10");
    expect(requireTestId(renderer.container, "withdraw-submit").props.disabled).toBe(false);

    await act(async () => renderer.unmount());
  });
});

// Withdrawal Flow 阶段页（ADR-0156 / ADR-0159）：Flow 属于账户、所有 route 共用；阶段与派生全由
// `useWithdrawalFlow` 给出，壳只按阶段切页。签名中仍由表单 CTA 承载（与 mobile 充值同口径）。
// 相位经真 `withdrawalFlowStore` 推到位（时间阈值靠提交时刻回拨）。
describe("WithdrawPanel — Withdrawal Flow 阶段页", () => {
  it("按 master 地址读 Flow", async () => {
    // 别的账户名下的 Flow 不影响本 master。
    seedFlow({ master: "0x9999999999999999999999999999999999999999" }, accepted());
    const other = await render();
    expect(byTestId(other.container, "withdraw-flow-processing")).toBeUndefined();
    expect(byTestId(other.container, "withdraw-submit")).toBeDefined();
    await act(async () => other.unmount());

    seedFlow({}, accepted());
    const renderer = await render();
    expect(byTestId(renderer.container, "withdraw-flow-processing")).toBeDefined();
    await act(async () => renderer.unmount());
  });

  it("签名中仍是表单（CTA 承载进度），不切阶段页", async () => {
    mocks.sendToEvmWithData.mockReturnValueOnce(new Promise(() => undefined));
    const renderer = await render();
    await submitAmount(renderer, "5");

    expect(storedFlow()?.stage).toBe("signing");
    expect(byTestId(renderer.container, "withdraw-submit")).toBeDefined();
    expect(byTestId(renderer.container, "withdraw-flow-processing")).toBeUndefined();

    await act(async () => renderer.unmount());
  });

  it("处理中：不铺表单，写明目标链与常规时长；Close 只离开不结束 Flow", async () => {
    seedFlow({}, accepted(), { type: "ledgerConfirmed", ledgerHash: "0xabc", ledgerFee: null });
    const renderer = await render();

    expect(byTestId(renderer.container, "withdraw-submit")).toBeUndefined();
    expect(byTestId(renderer.container, "withdraw-flow-processing")).toBeDefined();
    expect(hasText(renderer.container, "Moving to Arbitrum Sepolia")).toBe(true);
    expect(hasText(renderer.container, "Usually within a minute")).toBe(true);
    expect(byTestId(renderer.container, "withdraw-flow-hl-tx-link")).toBeDefined();

    await act(async () => requireTestId(renderer.container, "withdraw-flow-close").props.onPress());
    expect(mocks.routerBack).toHaveBeenCalled();
    expect(storedFlow()?.stage).toBe("processing");

    await act(async () => renderer.unmount());
  });

  it("HyperEVM 处理中：目标链 = HyperEVM、秒级档位", async () => {
    seedFlow({ routeId: "hyperevm", targetNetwork: "hyperevm" }, accepted());
    const renderer = await render();

    expect(hasText(renderer.container, "Moving to HyperEVM")).toBe(true);
    expect(hasText(renderer.container, "Usually a few seconds")).toBe(true);

    await act(async () => renderer.unmount());
  });

  it("较慢：警示文案 + 有浏览器时给目的地址链接", async () => {
    // CCTP 较慢阈值 5 分钟；Arbitrum Sepolia 有浏览器 ⇒ 给目的地址链接。
    seedFlow({}, accepted("10", 300_002));
    const renderer = await render();

    expect(byTestId(renderer.container, "withdraw-flow-slow")).toBeDefined();
    expect(hasText(renderer.container, "Taking longer than usual")).toBe(true);
    expect(byTestId(renderer.container, "withdraw-flow-explorer-link")).toBeDefined();

    await act(async () => renderer.unmount());
  });

  it("较慢未过结束阈值：不给 Stop tracking", async () => {
    seedFlow({}, accepted("10", 400_000));
    const renderer = await render();

    expect(byTestId(renderer.container, "withdraw-flow-slow")).toBeDefined();
    expect(byTestId(renderer.container, "withdraw-flow-end-tracking")).toBeUndefined();
    expect(byTestId(renderer.container, "withdraw-flow-end-tracking-hint")).toBeUndefined();

    await act(async () => renderer.unmount());
  });

  it("较慢超过结束阈值：HL 历史核对提示 + Stop tracking；点击结束 Flow 留在本屏，回到表单可再提现", async () => {
    // CCTP 结束跟踪阈值 30 分钟。
    seedFlow({}, accepted("10", 1_800_002));
    const renderer = await render();

    expect(byTestId(renderer.container, "withdraw-flow-slow")).toBeDefined();
    expect(byTestId(renderer.container, "withdraw-flow-end-tracking-hint")).toBeDefined();
    expect(
      byTestId(renderer.container, "withdraw-flow-end-tracking-hl-history-link"),
    ).toBeDefined();
    await act(async () =>
      requireTestId(renderer.container, "withdraw-flow-end-tracking").props.onPress(),
    );
    await settle();
    // 真 hook 结束跟踪即删 Flow（不是「已到账」的 finish），留在本屏、铺回表单。
    expect(storedFlow()).toBeUndefined();
    expect(mocks.routerBack).not.toHaveBeenCalled();
    expect(byTestId(renderer.container, "withdraw-flow-slow")).toBeUndefined();
    expect(byTestId(renderer.container, "withdraw-submit")).toBeDefined();

    await act(async () => renderer.unmount());
  });

  it("确认中（结果未知）：不铺表单、不给重试，说明在核实", async () => {
    seedFlow({}, unconfirmed());
    const renderer = await render();

    expect(byTestId(renderer.container, "withdraw-flow-confirming")).toBeDefined();
    expect(byTestId(renderer.container, "withdraw-submit")).toBeUndefined();
    expect(hasText(renderer.container, "Confirming your withdrawal…")).toBe(true);

    await act(async () => renderer.unmount());
  });

  it("无法确认提交：给 HL 历史链接，只有 Close（不放行重提）", async () => {
    // CCTP 核实窗口 60s + 宽限 30s 过后仍无结论 ⇒ unverified（submission）。
    seedFlow({}, unconfirmed(90_002));
    const renderer = await render();

    expect(byTestId(renderer.container, "withdraw-flow-unverified")).toBeDefined();
    expect(byTestId(renderer.container, "withdraw-flow-hl-history-link")).toBeDefined();
    expect(byTestId(renderer.container, "withdraw-submit")).toBeUndefined();

    await act(async () => renderer.unmount());
  });

  it("HyperEVM 到账复查翻转：不宣称已到账，Done 结束 Flow", async () => {
    seedFlow({ routeId: "hyperevm", targetNetwork: "hyperevm" }, accepted(), {
      type: "arrivalHeld",
      arrival: arrival("10"),
    });
    const renderer = await render();

    expect(byTestId(renderer.container, "withdraw-flow-unverified-arrival")).toBeDefined();
    expect(byTestId(renderer.container, "withdraw-flow-arrived")).toBeUndefined();
    await act(async () =>
      requireTestId(renderer.container, "withdraw-flow-unverified-arrival-done").props.onPress(),
    );
    expect(storedFlow()).toBeUndefined();
    expect(mocks.routerBack).toHaveBeenCalled();

    await act(async () => renderer.unmount());
  });

  it("已到账：回执（金额 / 带币种手续费 / 实到）；Done 结束 Flow 并离开，Withdraw more 结束 Flow 留在本屏", async () => {
    const seedArrived = () =>
      seedFlow(
        { routeId: "hyperevm", targetNetwork: "hyperevm", amount: "2" },
        accepted("2"),
        {
          type: "ledgerConfirmed",
          ledgerHash: "0xabc",
          ledgerFee: { amount: "0.00002", asset: "HYPE" },
        },
        { type: "arrived", arrival: arrival("2") },
      );
    seedArrived();
    const renderer = await render();

    expect(byTestId(renderer.container, "withdraw-flow-arrived")).toBeDefined();
    expect(textContent(requireTestId(renderer.container, "withdraw-flow-receipt-amount"))).toBe(
      "2 USDC",
    );
    expect(textContent(requireTestId(renderer.container, "withdraw-flow-receipt-fee"))).toBe(
      "0.00002 HYPE",
    );
    expect(textContent(requireTestId(renderer.container, "withdraw-flow-receipt-received"))).toBe(
      "2 USDC",
    );

    await act(async () =>
      requireTestId(renderer.container, "withdraw-flow-withdraw-more").props.onPress(),
    );
    await settle();
    // Withdraw more：结束 Flow、留在本屏回到空表单（上一轮进行态已清）。
    expect(storedFlow()).toBeUndefined();
    expect(mocks.routerBack).not.toHaveBeenCalled();
    expect(byTestId(renderer.container, "withdraw-submit")).toBeDefined();
    expect(byTestId(renderer.container, "withdraw-error")).toBeUndefined();

    // 再到账一笔：Done 结束 Flow 并离开。
    await act(async () => seedArrived());
    await settle();
    await act(async () => requireTestId(renderer.container, "withdraw-flow-done").props.onPress());
    expect(storedFlow()).toBeUndefined();
    expect(mocks.routerBack).toHaveBeenCalled();

    await act(async () => renderer.unmount());
  });
});

// 壳边界的静态反证：提现的 wire 形状、签名与 nonce 全在 `@sigla/funds`，壳里一个字都不许有。
describe("WithdrawPanel — 壳内无 raw 写调用", () => {
  it.each(["WithdrawPanel.tsx", "WithdrawForm.tsx"])("%s 不出现 exchange / 签名原语", (file) => {
    const source = readFileSync(join(import.meta.dirname, file), "utf8");
    for (const forbidden of [
      "withdraw3",
      "sendToEvmWithData",
      "usdClassTransfer",
      "createExchangeClient",
      "createFundsExchange",
      "signTypedData",
      "nonce",
    ]) {
      expect(source).not.toContain(forbidden);
    }
  });
});

// SIGLA-871：Asset / Withdrawal network 两个下拉不再来自 `getFundingRoutes` 硬编码，而是
// `@sigla/funds` capability 投影——真 resolver 按授权门 + 报价表发布 Unit BTC，证明壳内渲染确实随发布的
// capability 变化，不是钉死的 "USDC" 字符串。
describe("WithdrawPanel — Funding Capability 投影驱动（SIGLA-871）", () => {
  it("资产行 / 表单 / 网络行随发布的 capability 变化，不是钉死的 USDC", async () => {
    // 授权关 ⇒ 只发布 first-party USDC：资产卡是定值、不可点开选择。
    const closed = await render();
    expect(textContent(requireTestId(closed.container, "withdraw-asset"))).toContain("USDC");
    expect(requireTestId(closed.container, "withdraw-asset").props.onPress).toBeUndefined();
    await act(async () => closed.unmount());

    // 授权开 + 报价表有 bitcoin ⇒ 真 resolver 发布 Unit BTC 提现；选中后资产行 / 表单 / 网络行全随之切换。
    mocks.unitAuthorized = true;
    mocks.unitQuotes = [BITCOIN_QUOTE];
    const renderer = await render();
    expect(textContent(requireTestId(renderer.container, "withdraw-asset"))).toContain("USDC");
    await pickAsset(renderer.container, "BTC");

    expect(textContent(requireTestId(renderer.container, "withdraw-asset"))).toContain("BTC");
    expect(byTestId(renderer.container, "withdraw-submit")).toBeUndefined();
    expect(byTestId(renderer.container, "unit-withdraw-amount-input")).toBeDefined();
    expect(textContent(requireTestId(renderer.container, "unit-withdraw-network"))).toContain(
      "Bitcoin",
    );

    await act(async () => renderer.unmount());
  });
});

// SIGLA-875：HyperEVM route 是 Spot USDC 元数据现构的第三条 route（不受 ADR-0145 决策 4
// 「withdraw 恒只回默认单项」约束——该决策只管 CCTP/Legacy 二选一）。注入真实 USDC token
// 走真实 getFundingRoutes/resolveFundingCapabilities，断言网络行多出 HyperEVM 选项，
// 选中后切到专属面板而不是 mode-aware 的 CCTP/Legacy 提现表单。
const USDC_SPOT_TOKEN = {
  name: "USDC",
  index: 0,
  tokenId: "0xusdc",
  weiDecimals: 8,
  evmContract: { address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", extraWeiDecimals: -2 },
  isHyperEvmNative: false,
};

// 现役托管形态（local / phone）`canSpendOutsideApp` 恒假（ADR-0160）⇒ HyperEVM 提现 route 在任何会话里都不发布，
// 专属面板（HyperEvmWithdrawPanel）在本屏不可达；内嵌钱包那一条见「提现目的地址」里的 🔴 用例。
describe("WithdrawPanel — HyperEVM route（SIGLA-875）", () => {
  beforeEach(() => {
    mocks.spotTokens = [USDC_SPOT_TOKEN];
  });

  it("配对手机（phone）：Spot 解析出 USDC 也不发布 HyperEVM 选项，网络行锁定", async () => {
    mocks.custody = "phone";
    const renderer = await render();

    expect(requireTestId(renderer.container, "withdraw-network").props.onPress).toBeUndefined();
    expect(hasText(renderer.container, "HyperEVM")).toBe(false);
    expect(byTestId(renderer.container, "withdraw-hyperevm-submit")).toBeUndefined();

    await act(async () => renderer.unmount());
  });
});

// 换执行口径的重置规则归会话（`changeRoute` / `changeAsset` 共用 `dismiss`）。mobile 提现只发布一条 USDC route
// （ADR-0145 决策 4；HyperEVM route 对现役托管形态不发布，ADR-0160），网络行恒锁定、换不了 route——
// 故用真 resolver 发布的第二资产（Unit BTC）换资产驱动同一组重置。
describe("WithdrawPanel — 换资产重置", () => {
  beforeEach(() => {
    mocks.unitAuthorized = true;
    mocks.unitQuotes = [BITCOIN_QUOTE];
  });

  it("进行中换资产不 reset 该 mutation（否则摘掉观察者、收不到拒签 / 闸错误）", async () => {
    const leg = deferred();
    mocks.sendToEvmWithData.mockReturnValueOnce(leg.promise);
    const renderer = await render();
    await submitAmount(renderer, "5");
    expect(leaveBlocked()).toBe(true);

    await pickAsset(renderer.container, "BTC");
    await pickAsset(renderer.container, "USDC");
    // 换回来仍在途（没被 reset）：CTA 仍禁用。
    expect(requireTestId(renderer.container, "withdraw-submit").props.disabled).toBe(true);

    // 在途那一笔之后被钱包拒签：观察者仍挂着，错误照常落到表单。
    await act(async () => leg.reject(Object.assign(new Error("User rejected"), { code: 4001 })));
    await settle();
    expect(textContent(requireTestId(renderer.container, "withdraw-error"))).toBe(
      "Request rejected in your wallet",
    );

    await act(async () => renderer.unmount());
  });

  it("换资产清掉 mutation 的进行态与「没发出」结论", async () => {
    mocks.sendToEvmWithData.mockRejectedValueOnce(
      Object.assign(new Error("User rejected"), { code: 4001 }),
    );
    const renderer = await render();
    await submitAmount(renderer, "5");
    expect(byTestId(renderer.container, "withdraw-error")).toBeDefined();

    await pickAsset(renderer.container, "BTC");
    await pickAsset(renderer.container, "USDC");
    expect(byTestId(renderer.container, "withdraw-error")).toBeUndefined();

    // 「没发出」结论同样被清：结果未知 → 核实确认没发出 → 换资产后不再提示。
    mocks.sendToEvmWithData.mockRejectedValueOnce(new Error("network down"));
    await submitAmount(renderer, "5");
    await act(async () =>
      withdrawalFlowStore.getState().applyLedgerEntries(flowKeyOf(), [], Date.now() + 600_000),
    );
    await settle();
    expect(byTestId(renderer.container, "withdraw-not-sent")).toBeDefined();
    await pickAsset(renderer.container, "BTC");
    await pickAsset(renderer.container, "USDC");
    expect(byTestId(renderer.container, "withdraw-not-sent")).toBeUndefined();
    expect(withdrawalFlowStore.getState().notSentKeys[flowKeyOf()]).toBeUndefined();

    await act(async () => renderer.unmount());
  });
});

describe("WithdrawPanel — Unit 资产提现（SIGLA-877）", () => {
  // Unit BTC 提现由真 resolver 发布：授权门开 + 报价表有 `bitcoin`；最小额 0.0003 取 manifest、费用 / ETA 取报价。
  // 夹具网络 = testnet：Unit 的 BTC wrapped token 在 testnet 叫 `UNIT`（SIGLA-924），入口按它预选 BTC。
  const UNIT_COIN = "UNIT";
  // 夹具网络 = testnet ⇒ BIP-173 testnet 向量（tb1）。
  const VALID_BTC_DESTINATION = "tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx";
  const PROTOCOL_ADDRESS = "0x9999999999999999999999999999999999999999";

  beforeEach(() => {
    mocks.unitAuthorized = true;
    mocks.unitQuotes = [BITCOIN_QUOTE];
    mocks.spotTokens = [
      {
        name: "UNIT",
        index: 1129,
        tokenId: "0x5314ecc85ee6059955409e0da8d2bd31",
        weiDecimals: 8,
        isHyperEvmNative: false,
      },
    ];
    mocks.spotBalances = [
      {
        coin: "UNIT",
        token: 1129,
        total: "0.05",
        hold: "0.01",
        entryNtl: "0",
      },
    ];
  });

  async function typeInto(renderer: { container: TestInstance }, testID: string, value: string) {
    await act(async () => requireTestId(renderer.container, testID).props.onChangeText(value));
  }

  async function press(renderer: { container: TestInstance }, testID: string) {
    await act(async () => requireTestId(renderer.container, testID).props.onPress());
  }

  async function fillValidAndContinue(renderer: { container: TestInstance }) {
    await typeInto(renderer, "unit-withdraw-destination", VALID_BTC_DESTINATION);
    await typeInto(renderer, "unit-withdraw-amount-input", "0.01");
    await press(renderer, "unit-withdraw-continue");
  }

  // SIGLA-887：`/withdraw?asset=` 预选；spot wrapped token 名按**当前网络** manifest 反查显示符号
  // （testnet 的 Unit BTC 叫 `UNIT`，SIGLA-924）。
  it.each([
    [null, "USDC"],
    ["UNIT", "BTC"],
    ["DOGE", "USDC"],
  ] as const)("requestedCoin=%s ⇒ 选中 %s（不支持回落 USDC）", async (requestedCoin, expected) => {
    // 真投影：first-party USDC 先发布、Unit BTC 随后。
    const renderer = await render(requestedCoin);

    if (expected === "BTC") {
      expect(byTestId(renderer.container, "unit-withdraw-amount-input")).toBeDefined();
      expect(byTestId(renderer.container, "withdraw-submit")).toBeUndefined();
    } else {
      expect(byTestId(renderer.container, "withdraw-submit")).toBeDefined();
      expect(byTestId(renderer.container, "unit-withdraw-amount-input")).toBeUndefined();
    }

    await act(async () => renderer.unmount());
  });

  it("capability 为 unit-withdraw 时走 Unit 面：可用额 = spot total − hold，最小额 / 费用来自 capability", async () => {
    const renderer = await render(UNIT_COIN);

    expect(byTestId(renderer.container, "withdraw-submit")).toBeUndefined();
    expect(textContent(requireTestId(renderer.container, "unit-withdraw-amount-capacity"))).toBe(
      "0.04000000 BTC available",
    );
    expect(textContent(requireTestId(renderer.container, "unit-withdraw-minimum"))).toBe(
      "0.0003 BTC",
    );
    expect(textContent(requireTestId(renderer.container, "unit-withdraw-fee"))).toBe(
      "~0.00001 BTC",
    );
    // 与 USDC 读态门解耦：账户模式读失败不该连带挡住 Unit 提现。
    await act(async () => renderer.unmount());
    queryClient.clear();
    mocks.accountModeError = true;
    const again = await render(UNIT_COIN);
    expect(byTestId(again.container, "unit-withdraw-continue")).toBeDefined();

    await act(async () => again.unmount());
  });

  it("锁定网络行 = capability 目的链（对齐 web / HL 官方）", async () => {
    const renderer = await render(UNIT_COIN);

    expect(textContent(requireTestId(renderer.container, "unit-withdraw-network"))).toContain(
      "Bitcoin",
    );
    expect(byTestId(renderer.container, "unit-withdraw-destination-notice")).toBeUndefined();

    await act(async () => renderer.unmount());
  });

  it("ZEC 提现提示只收 transparent 地址（HL 官方同句）", async () => {
    // 报价表只有 zcash ⇒ 真 resolver 只发布 Unit ZEC（testnet wrapped token `XZEC`）。
    mocks.unitQuotes = [["zcash", { ...BITCOIN_QUOTE[1] }]];
    mocks.spotTokens = [
      {
        name: "XZEC",
        index: 1526,
        tokenId: "0xc8e8047efa1400eb0b7b9bbee16b759d",
        weiDecimals: 8,
        isHyperEvmNative: false,
      },
    ];
    const renderer = await render("XZEC");

    expect(textContent(requireTestId(renderer.container, "unit-withdraw-destination-notice"))).toBe(
      "ZEC will be sent to a transparent address only. Ensure your wallet supports transparent Zcash transactions.",
    );

    await act(async () => renderer.unmount());
  });

  // SIGLA-924：同名 token 可并存（testnet 的 `UZEC` / `UVIRT` 是别的 token），只认 tokenId。
  it("只有同名不同 tokenId 的 token ⇒ 不可用态，绝不拿它组 wire", async () => {
    mocks.spotTokens = [
      {
        name: "UNIT",
        index: 42,
        tokenId: "0x00000000000000000000000000000042",
        weiDecimals: 8,
        isHyperEvmNative: false,
      },
    ];
    const renderer = await render(UNIT_COIN);

    expect(byTestId(renderer.container, "unit-withdraw-asset-unsupported")).toBeDefined();
    expect(byTestId(renderer.container, "unit-withdraw-continue")).toBeUndefined();

    await act(async () => renderer.unmount());
  });

  it("本网络 Spot 元数据里没有该 wrapped token ⇒ 明确不可用态，不铺表单、不印误导的最小额错误", async () => {
    mocks.spotTokens = [
      { name: "USOL", index: 1279, tokenId: "0x57ead23624b114018cc0e49d01cc7b6b", weiDecimals: 8 },
    ];
    const renderer = await render(UNIT_COIN);

    expect(textContent(requireTestId(renderer.container, "unit-withdraw-asset-unsupported"))).toBe(
      "BTC withdrawals are not available on this network yet.",
    );
    expect(byTestId(renderer.container, "unit-withdraw-continue")).toBeUndefined();
    expect(byTestId(renderer.container, "unit-withdraw-amount-input")).toBeUndefined();
    // 资产行仍在，用户可换到本网络可用的资产。
    expect(byTestId(renderer.container, "withdraw-asset")).toBeDefined();

    await act(async () => renderer.unmount());
  });

  // SIGLA-891：余额快照未就绪 ≠ 余额 0——不印假 0 available、不报超余额、Continue 禁用。
  it("余额快照加载中：不显示 capacity、不报超余额、Continue 禁用；快照到达后恢复", async () => {
    mocks.spotBalances = [];
    mocks.spotBalanceState = { isLoading: true, isError: false };
    const renderer = await render(UNIT_COIN);
    await typeInto(renderer, "unit-withdraw-destination", VALID_BTC_DESTINATION);
    await typeInto(renderer, "unit-withdraw-amount-input", "0.01");

    expect(byTestId(renderer.container, "unit-withdraw-amount-capacity")).toBeUndefined();
    expect(byTestId(renderer.container, "unit-withdraw-amount-max")).toBeUndefined();
    expect(byTestId(renderer.container, "unit-withdraw-balance-loading")).toBeDefined();
    expect(byTestId(renderer.container, "unit-withdraw-amount-error")).toBeUndefined();
    expect(requireTestId(renderer.container, "unit-withdraw-continue").props.disabled).toBe(true);
    await act(async () => renderer.unmount());

    // 同一输入，快照到达（真实余额）即放行——证明上面不是「恒禁用」的假绿。
    mocks.spotBalances = [
      {
        coin: "UNIT",
        token: 1129,
        total: "0.05",
        hold: "0.01",
        entryNtl: "0",
      },
    ];
    mocks.spotBalanceState = { isLoading: false, isError: false };
    const ready = await render(UNIT_COIN);
    await typeInto(ready, "unit-withdraw-destination", VALID_BTC_DESTINATION);
    await typeInto(ready, "unit-withdraw-amount-input", "0.01");
    expect(byTestId(ready.container, "unit-withdraw-balance-loading")).toBeUndefined();
    expect(requireTestId(ready.container, "unit-withdraw-continue").props.disabled).toBe(false);
    await act(async () => ready.unmount());
  });

  it("余额读失败：给可重试的不可用态，不铺金额表单；Retry 刷 spot 账户", async () => {
    mocks.spotBalances = [];
    mocks.spotBalanceState = { isLoading: false, isError: true };
    const renderer = await render(UNIT_COIN);
    // 账户 feed 连败 3 次（1s / 2s 退避）才发布 isError：按真实时钟等到读失败态落地。
    for (
      let i = 0;
      i < 60 && !byTestId(renderer.container, "unit-withdraw-balance-unavailable");
      i += 1
    ) {
      await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    }

    expect(
      textContent(requireTestId(renderer.container, "unit-withdraw-balance-unavailable")),
    ).toBe("Your balances could not be loaded, so withdrawals are paused. Try again.");
    expect(byTestId(renderer.container, "unit-withdraw-amount-capacity")).toBeUndefined();
    expect(byTestId(renderer.container, "unit-withdraw-continue")).toBeUndefined();
    // 资产行仍在，用户可换资产。
    expect(byTestId(renderer.container, "withdraw-asset")).toBeDefined();

    // Retry = 真 `useRefreshSpotAccount` 经账户 feed 回读 HTTP 快照。
    if (spotRuntime === undefined) throw new Error("spot runtime not bound");
    const refresh = vi.spyOn(spotRuntime.account, "getSpotAccountState");
    await press(renderer, "unit-withdraw-balance-retry");
    expect(refresh).toHaveBeenCalledTimes(1);

    await act(async () => renderer.unmount());
  }, 15_000);

  it("真 0（快照已到、无该 token 持仓）仍显示 0 available 并报超余额", async () => {
    mocks.spotBalances = [];
    mocks.spotBalanceState = { isLoading: false, isError: false };
    const renderer = await render(UNIT_COIN);
    await typeInto(renderer, "unit-withdraw-destination", VALID_BTC_DESTINATION);
    await typeInto(renderer, "unit-withdraw-amount-input", "0.01");

    expect(textContent(requireTestId(renderer.container, "unit-withdraw-amount-capacity"))).toBe(
      "0.00000000 BTC available",
    );
    expect(textContent(requireTestId(renderer.container, "unit-withdraw-amount-error"))).toBe(
      "Amount exceeds your available balance",
    );
    expect(requireTestId(renderer.container, "unit-withdraw-continue").props.disabled).toBe(true);

    await act(async () => renderer.unmount());
  });

  it.each([
    ["EVM 地址填进 BTC 链", "0x1111111111111111111111111111111111111111"],
    ["mainnet bc1 地址填进 testnet", "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4"],
    ["bech32 校验和错一位", "tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsy"],
  ])("目的地址格式非法（%s）：行内报错、Continue 禁用、不反查 `/gen`", async (_, destination) => {
    const renderer = await render(UNIT_COIN);
    await typeInto(renderer, "unit-withdraw-destination", destination);
    await typeInto(renderer, "unit-withdraw-amount-input", "0.01");

    expect(textContent(requireTestId(renderer.container, "unit-withdraw-destination-error"))).toBe(
      "Enter a valid Bitcoin address",
    );
    expect(requireTestId(renderer.container, "unit-withdraw-continue").props.disabled).toBe(true);
    await press(renderer, "unit-withdraw-continue");
    expect(byTestId(renderer.container, "unit-withdraw-confirm")).toBeUndefined();
    await settle();
    expect(mocks.genRequests).toEqual([]);

    // 同一金额换成合法地址即放行——证明上面不是「恒禁用」的假绿。
    await typeInto(renderer, "unit-withdraw-destination", VALID_BTC_DESTINATION);
    expect(byTestId(renderer.container, "unit-withdraw-destination-error")).toBeUndefined();
    expect(requireTestId(renderer.container, "unit-withdraw-continue").props.disabled).toBe(false);

    await act(async () => renderer.unmount());
  });

  it("金额超出 spot 可用额：行内报错、Continue 禁用", async () => {
    const renderer = await render(UNIT_COIN);
    await typeInto(renderer, "unit-withdraw-destination", VALID_BTC_DESTINATION);
    await typeInto(renderer, "unit-withdraw-amount-input", "0.04000001");

    expect(textContent(requireTestId(renderer.container, "unit-withdraw-amount-error"))).toBe(
      "Amount exceeds your available balance",
    );
    expect(requireTestId(renderer.container, "unit-withdraw-continue").props.disabled).toBe(true);

    await act(async () => renderer.unmount());
  });

  it("低于 capability 最小额（含量化后为 0 的超精度输入）：行内报最小额、Continue 禁用", async () => {
    const renderer = await render(UNIT_COIN);
    await typeInto(renderer, "unit-withdraw-destination", VALID_BTC_DESTINATION);
    for (const amount of ["0.00029999", "0.000000001"]) {
      await typeInto(renderer, "unit-withdraw-amount-input", amount);
      expect(textContent(requireTestId(renderer.container, "unit-withdraw-amount-error"))).toBe(
        "Minimum withdrawal is 0.0003 BTC",
      );
      expect(requireTestId(renderer.container, "unit-withdraw-continue").props.disabled).toBe(true);
    }
    // 恰好等于最小额放行。
    await typeInto(renderer, "unit-withdraw-amount-input", "0.0003");
    expect(requireTestId(renderer.container, "unit-withdraw-continue").props.disabled).toBe(false);

    await act(async () => renderer.unmount());
  });

  /** Continue 后 `/gen` 反查落地。 */
  async function continueAndResolve(renderer: { container: TestInstance }) {
    await fillValidAndContinue(renderer);
    await settle();
  }

  /** 确认页点提交，等 `spotSend` 那一笔落地。 */
  async function confirmSubmit(renderer: { container: TestInstance }) {
    await press(renderer, "unit-withdraw-confirm-submit");
    await settle();
  }

  it("确认页复核的是签名金额：超出 token 精度的尾巴向下量化后展示并提交", async () => {
    mocks.unitGen = { status: "ready", protocolAddress: PROTOCOL_ADDRESS };
    const renderer = await render(UNIT_COIN);
    await typeInto(renderer, "unit-withdraw-destination", VALID_BTC_DESTINATION);
    await typeInto(renderer, "unit-withdraw-amount-input", "0.012345678");
    await press(renderer, "unit-withdraw-continue");
    await settle();

    expect(textContent(requireTestId(renderer.container, "unit-withdraw-confirm-amount"))).toBe(
      "0.01234567 BTC",
    );
    await confirmSubmit(renderer);
    expect(mocks.spotSend.mock.calls[0]?.[0]).toMatchObject({ amount: "0.01234567" });

    await act(async () => renderer.unmount());
  });

  it("Continue 后才对着已校验的目的地址反查 `/gen`，loading 期间提交禁用", async () => {
    mocks.unitGen = { status: "loading" };
    const renderer = await render(UNIT_COIN);
    await typeInto(renderer, "unit-withdraw-destination", ` ${VALID_BTC_DESTINATION} `);
    await typeInto(renderer, "unit-withdraw-amount-input", "0.01");
    await settle();
    expect(mocks.genRequests).toEqual([]);

    await press(renderer, "unit-withdraw-continue");
    await settle();
    // 反查的是去首尾空白后的目的地址：源链 hyperliquid → 目的链 bitcoin、资产 btc。
    expect(mocks.genRequests).toHaveLength(1);
    expect(mocks.genRequests[0]).toMatch(
      new RegExp(`/gen/hyperliquid/bitcoin/btc/${VALID_BTC_DESTINATION}$`),
    );
    expect(byTestId(renderer.container, "unit-withdraw-address-loading")).toBeDefined();
    expect(requireTestId(renderer.container, "unit-withdraw-confirm-submit").props.disabled).toBe(
      true,
    );

    await act(async () => renderer.unmount());
  });

  it("`/gen` 不可用（status 非 OK / 地址为空 / 读失败，ADR-0146）⇒ 不可用提示、提交禁用且零 wire", async () => {
    mocks.unitGen = { status: "unavailable" };
    const renderer = await render(UNIT_COIN);
    await continueAndResolve(renderer);

    expect(byTestId(renderer.container, "unit-withdraw-address-unavailable")).toBeDefined();
    const submit = requireTestId(renderer.container, "unit-withdraw-confirm-submit");
    expect(submit.props.disabled).toBe(true);
    await act(async () => submit.props.onPress());
    await settle();
    expect(mocks.spotSend).not.toHaveBeenCalled();

    await act(async () => renderer.unmount());
  });

  it("拿到 protocol address ⇒ 确认页复核资产 / 数量 / 目的链 / 目的地址，点确认才提交，spotSend 目标 = `/gen` 返回值", async () => {
    mocks.unitGen = { status: "ready", protocolAddress: PROTOCOL_ADDRESS };
    const renderer = await render(UNIT_COIN);
    await continueAndResolve(renderer);

    expect(textContent(requireTestId(renderer.container, "unit-withdraw-confirm-asset"))).toBe(
      "BTC",
    );
    expect(textContent(requireTestId(renderer.container, "unit-withdraw-confirm-amount"))).toBe(
      "0.01 BTC",
    );
    expect(textContent(requireTestId(renderer.container, "unit-withdraw-confirm-chain"))).toBe(
      "Bitcoin",
    );
    expect(textContent(requireTestId(renderer.container, "unit-withdraw-confirm-address"))).toBe(
      VALID_BTC_DESTINATION,
    );
    // 确认页停住：到这里为止没有任何签名。
    expect(mocks.spotSend).not.toHaveBeenCalled();

    await confirmSubmit(renderer);
    expect(mocks.spotSend).toHaveBeenCalledTimes(1);
    expect(mocks.spotSend.mock.calls[0]?.[0]).toMatchObject({
      destination: PROTOCOL_ADDRESS,
      amount: "0.01",
    });

    await act(async () => renderer.unmount());
  });

  it("pending 期间确认与返回都禁用，防重复签名", async () => {
    mocks.unitGen = { status: "ready", protocolAddress: PROTOCOL_ADDRESS };
    // 签名 / 提交一直不回 = pending。
    mocks.spotSend.mockReturnValue(new Promise(() => undefined));
    const renderer = await render(UNIT_COIN);
    await continueAndResolve(renderer);
    await confirmSubmit(renderer);

    expect(requireTestId(renderer.container, "unit-withdraw-confirm-submit").props.disabled).toBe(
      true,
    );
    expect(requireTestId(renderer.container, "unit-withdraw-back").props.disabled).toBe(true);
    await confirmSubmit(renderer);
    expect(mocks.spotSend).toHaveBeenCalledTimes(1);
    // 签名 / 提交期：右滑与页头返回同样失效（SIGLA-888）。
    expect(leaveBlocked()).toBe(true);

    await act(async () => renderer.unmount());
  });

  it("Back 回输入段并重置提交态，已填内容保留", async () => {
    mocks.unitGen = { status: "ready", protocolAddress: PROTOCOL_ADDRESS };
    mocks.spotSend.mockRejectedValueOnce(hyperliquidRejection("Insufficient balance"));
    const renderer = await render(UNIT_COIN);
    await continueAndResolve(renderer);
    await confirmSubmit(renderer);
    expect(byTestId(renderer.container, "unit-withdraw-error")).toBeDefined();

    await press(renderer, "unit-withdraw-back");

    expect(requireTestId(renderer.container, "unit-withdraw-destination").props.value).toBe(
      VALID_BTC_DESTINATION,
    );
    // 提交态已重置：再进确认页不再带着上一次的失败。
    await press(renderer, "unit-withdraw-continue");
    await settle();
    expect(byTestId(renderer.container, "unit-withdraw-error")).toBeUndefined();

    await act(async () => renderer.unmount());
  });

  it("notSubmitted 失败：原地印错误、允许重试", async () => {
    mocks.unitGen = { status: "ready", protocolAddress: PROTOCOL_ADDRESS };
    // HL 明确拒绝 = 确定没提交。
    mocks.spotSend.mockRejectedValueOnce(hyperliquidRejection("Insufficient balance"));
    const renderer = await render(UNIT_COIN);
    await continueAndResolve(renderer);
    await confirmSubmit(renderer);

    expect(byTestId(renderer.container, "unit-withdraw-error")).toBeDefined();
    expect(byTestId(renderer.container, "unit-withdraw-unknown")).toBeUndefined();
    expect(requireTestId(renderer.container, "unit-withdraw-confirm-submit").props.disabled).toBe(
      false,
    );

    await act(async () => renderer.unmount());
  });

  it("结果未知 ⇒ 阻断态，要求先核历史，不给「再试一次」", async () => {
    mocks.unitGen = { status: "ready", protocolAddress: PROTOCOL_ADDRESS };
    // 无 HL 回包的传输层失败 = 结果未知。
    mocks.spotSend.mockRejectedValueOnce(new Error("network down"));
    const renderer = await render(UNIT_COIN);
    await continueAndResolve(renderer);
    await confirmSubmit(renderer);

    expect(byTestId(renderer.container, "unit-withdraw-unknown")).toBeDefined();
    expect(byTestId(renderer.container, "unit-withdraw-confirm-submit")).toBeUndefined();
    await press(renderer, "unit-withdraw-unknown-done");
    expect(mocks.routerBack).toHaveBeenCalled();

    await act(async () => renderer.unmount());
  });

  it("成功 = 已提交给 Unit，不冒充外链到账；Done 关屏", async () => {
    mocks.unitGen = { status: "ready", protocolAddress: PROTOCOL_ADDRESS };
    const renderer = await render(UNIT_COIN);
    await continueAndResolve(renderer);
    await confirmSubmit(renderer);

    expect(byTestId(renderer.container, "unit-withdraw-submitted")).toBeDefined();
    // 已提交、等 Unit 到账 ⇒ 可离开，不拦（SIGLA-888）。
    mocks.usePreventRemove.mockClear();
    await act(async () =>
      renderer.render(withPlatformRuntime(<WithdrawPanel requestedCoin={UNIT_COIN} />)),
    );
    expect(leaveBlocked()).toBe(false);
    await press(renderer, "unit-withdraw-done");
    expect(mocks.routerBack).toHaveBeenCalled();

    await act(async () => renderer.unmount());
  });
});

// ADR-0160：目的地按托管形态分叉。能在 App 外动用的钱包固定为已连钱包——现役托管形态（local / phone）都不是，
// 故恒由用户在 Arbitrum route 上自填。校验走真实 `validateWithdrawDestination`，制裁闸 / 上次地址走真 hook
// （HL `preTransferCheck` 替身 + 真 store）。
describe("WithdrawPanel — 提现目的地址（ADR-0160，SIGLA-959）", () => {
  const OTHER = "0x9999999999999999999999999999999999999999";
  const LAST = "0xabababababababababababababababababababab";

  // 本 describe 从「无上次地址」起步（清掉顶层缺省预填）；托管形态缺省即 local。
  beforeEach(() => resetFundsStores());

  /** 填目的地址并让制裁闸（真 hook，异步 info 查询）落地。 */
  async function typeDestination(renderer: { container: TestInstance }, value: string) {
    await act(async () =>
      requireTestId(renderer.container, "withdraw-destination-input").props.onChangeText(value),
    );
    await settle();
  }

  const typeAmount = type;

  function submitDisabled(renderer: { container: TestInstance }): boolean {
    return requireTestId(renderer.container, "withdraw-submit").props.disabled === true;
  }

  async function submit(renderer: { container: TestInstance }) {
    await act(async () => requireTestId(renderer.container, "withdraw-submit").props.onPress());
    await settle();
  }

  /** 真执行器上 wire 的 CCTP 收款地址（`sendToEvmWithData.destinationRecipient`）。 */
  function submittedDestination(): unknown {
    const params = mocks.sendToEvmWithData.mock.calls.at(-1)?.[0] as
      { destinationRecipient?: unknown } | undefined;
    return params?.destinationRecipient;
  }

  function nothingSubmitted() {
    expect(mocks.usdClassTransfer).not.toHaveBeenCalled();
    expect(mocks.sendToEvmWithData).not.toHaveBeenCalled();
  }

  it("配对手机（phone）同样不固定目的地：出输入框、不称「Connected wallet」", async () => {
    mocks.custody = "phone";
    const renderer = await render();

    expect(requireTestId(renderer.container, "withdraw-destination-input").props.value).toBe("");
    expect(byTestId(renderer.container, "withdraw-destination-caption")).toBeUndefined();
    expect(
      renderer.container.queryAll((element) => /connected wallet/i.test(textContent(element))),
    ).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  describe("内嵌钱包", () => {
    it("无系统默认值：空框 + 说明，不显示目的地卡，填了金额也不可提交", async () => {
      const renderer = await render();

      expect(requireTestId(renderer.container, "withdraw-destination-input").props.value).toBe("");
      expect(
        hasText(
          renderer.container,
          "Enter the wallet address that should receive the funds on Arbitrum Sepolia.",
        ),
      ).toBe(true);
      expect(byTestId(renderer.container, "withdraw-destination")).toBeUndefined();
      expect(
        hasText(
          renderer.container,
          "USDC is sent over Arbitrum Sepolia to the destination address you entered and should arrive in about 5 minutes. A 0.2 USDC fee is deducted from the amount you withdraw.",
        ),
      ).toBe(true);

      await typeAmount(renderer, "10");
      expect(submitDisabled(renderer)).toBe(true);
      await submit(renderer);
      nothingSubmitted();

      await act(async () => renderer.unmount());
    });

    it.each([
      [
        "格式非法",
        "0x1234",
        "Enter a valid address (0x followed by 40 hex characters). Check for typos.",
      ],
      [
        "校验和不符的大小写混排",
        // EIP-55 规范样例末位翻成大写。
        "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD",
        "Enter a valid address (0x followed by 40 hex characters). Check for typos.",
      ],
      [
        "零地址",
        "0x0000000000000000000000000000000000000000",
        "This is the zero address. Funds sent here are lost.",
      ],
      [
        "HyperCore system address",
        "0x2000000000000000000000000000000000000001",
        "This is a Hyperliquid system address, not a wallet. Funds sent here are lost.",
      ],
      [
        "bridge 合约",
        "0x6666666666666666666666666666666666666666",
        "This is a bridge contract, not a wallet. Funds sent here are lost.",
      ],
      [
        "USDC 合约",
        "0x1111111111111111111111111111111111111111",
        "This is the USDC token contract, not a wallet. Funds sent here are lost.",
      ],
    ])("%s：行内报错、不查制裁、不可提交", async (_, destination, message) => {
      const renderer = await render();
      await typeAmount(renderer, "10");
      await typeDestination(renderer, destination);

      expect(textContent(requireTestId(renderer.container, "withdraw-destination-error"))).toBe(
        message,
      );
      // 校验不过的地址不进制裁闸。
      expect(mocks.screeningCalls).toEqual([]);
      expect(byTestId(renderer.container, "withdraw-destination")).toBeUndefined();
      expect(submitDisabled(renderer)).toBe(true);

      await act(async () => renderer.unmount());
    });

    it("有效地址 + 制裁闸 clear：显示完整地址、可提交，destination = 用户填写的地址（去首尾空白）", async () => {
      const renderer = await render();
      await typeAmount(renderer, "10");
      await typeDestination(renderer, `  ${OTHER} `);

      expect(mocks.screeningCalls.at(-1)).toEqual({ master: MASTER, destination: OTHER });
      expect(byTestId(renderer.container, "withdraw-destination-error")).toBeUndefined();
      expect(textContent(requireTestId(renderer.container, "withdraw-destination"))).toBe(OTHER);
      expect(byTestId(renderer.container, "withdraw-destination-caption")).toBeUndefined();
      expect(submitDisabled(renderer)).toBe(false);

      await submit(renderer);
      expect(submittedDestination()).toBe(OTHER);

      await act(async () => renderer.unmount());
    });

    it("填的是自己的 master：硬拦截（会被自动桥回），显示原因、不可提交", async () => {
      const renderer = await render();
      await typeAmount(renderer, "10");
      await typeDestination(renderer, MASTER);

      expect(textContent(requireTestId(renderer.container, "withdraw-destination-error"))).toBe(
        "Withdrawing to yourself is not allowed because it would automatically trigger a deposit. Please enter a different address.",
      );
      expect(byTestId(renderer.container, "withdraw-destination-own-master")).toBeUndefined();
      expect(mocks.screeningCalls).toEqual([]);
      expect(submitDisabled(renderer)).toBe(true);

      await act(async () => renderer.unmount());
    });

    it("制裁闸 checking：CTA 转 loading 且不可点", async () => {
      mocks.screeningStatus = "checking";
      const renderer = await render();
      await typeAmount(renderer, "10");
      await typeDestination(renderer, OTHER);

      expect(byTestId(renderer.container, "withdraw-destination-checking")).toBeDefined();
      expect(submitDisabled(renderer)).toBe(true);
      const cta = requireTestId(renderer.container, "withdraw-submit");
      expect(cta.props.loading).toBe(true);
      await submit(renderer);
      nothingSubmitted();

      await act(async () => renderer.unmount());
    });

    it("制裁命中：拦截并说明，不可提交", async () => {
      mocks.screeningStatus = "sanctioned";
      const renderer = await render();
      await typeAmount(renderer, "10");
      await typeDestination(renderer, OTHER);

      expect(
        textContent(requireTestId(renderer.container, "withdraw-destination-sanctioned")),
      ).toBe("This address can't receive withdrawals.");
      expect(byTestId(renderer.container, "withdraw-destination-unavailable")).toBeUndefined();
      expect(submitDisabled(renderer)).toBe(true);

      await act(async () => renderer.unmount());
    });

    it("制裁结论读不到：与「受制裁」分开的文案 + 重试入口调 recheck，不可提交", async () => {
      mocks.screeningStatus = "unavailable";
      const renderer = await render();
      await typeAmount(renderer, "10");
      await typeDestination(renderer, OTHER);
      // 制裁闸自带一次重试（约 1s 退避）：等到失败结论落地。
      for (
        let i = 0;
        i < 40 && !byTestId(renderer.container, "withdraw-destination-unavailable");
        i += 1
      ) {
        await settle(100);
      }

      expect(byTestId(renderer.container, "withdraw-destination-sanctioned")).toBeUndefined();
      expect(
        textContent(requireTestId(renderer.container, "withdraw-destination-unavailable")),
      ).toBe("We couldn't verify this address right now, so it can't be used yet. Try again.");
      expect(submitDisabled(renderer)).toBe(true);

      // recheck = 真 hook 重查一次 HL `preTransferCheck`。
      const callsBefore = mocks.screeningCalls.length;
      await act(async () =>
        requireTestId(renderer.container, "withdraw-destination-recheck").props.onPress(),
      );
      await settle();
      expect(mocks.screeningCalls).toHaveLength(callsBefore + 1);
      expect(mocks.screeningCalls.at(-1)).toEqual({ master: MASTER, destination: OTHER });

      await act(async () => renderer.unmount());
    });

    it("预填上次用过的地址，可直接提交", async () => {
      rememberLast(LAST);
      const renderer = await render();
      await typeAmount(renderer, "10");

      expect(requireTestId(renderer.container, "withdraw-destination-input").props.value).toBe(
        LAST,
      );
      await submit(renderer);
      expect(submittedDestination()).toBe(LAST);

      await act(async () => renderer.unmount());
    });

    it("上次地址异步恢复晚到：不覆盖用户已输入（含清空）的内容", async () => {
      const renderer = await render();
      await typeDestination(renderer, OTHER);
      await act(async () => rememberLast(LAST));
      await act(async () => renderer.render(withPlatformRuntime(<WithdrawPanel />)));
      expect(requireTestId(renderer.container, "withdraw-destination-input").props.value).toBe(
        OTHER,
      );

      await typeDestination(renderer, "");
      await act(async () => renderer.render(withPlatformRuntime(<WithdrawPanel />)));
      expect(requireTestId(renderer.container, "withdraw-destination-input").props.value).toBe("");

      await act(async () => renderer.unmount());
    });

    it("拒签 / 核实没发出后回到表单：带回上次提交的地址（优先于上次记住的地址）", async () => {
      rememberLast(LAST);
      // 结果未知 ⇒ 表单让位确认中页；核实确认没发出 ⇒ 表单重挂，目的地取上次提交的变量而非记住的地址。
      mocks.sendToEvmWithData.mockRejectedValueOnce(new Error("network down"));
      const renderer = await render();
      await typeAmount(renderer, "10");
      await typeDestination(renderer, OTHER);
      await submit(renderer);
      expect(byTestId(renderer.container, "withdraw-flow-confirming")).toBeDefined();
      await act(async () =>
        withdrawalFlowStore.getState().applyLedgerEntries(flowKeyOf(), [], Date.now() + 600_000),
      );
      await settle();

      expect(byTestId(renderer.container, "withdraw-not-sent")).toBeDefined();
      expect(requireTestId(renderer.container, "withdraw-destination-input").props.value).toBe(
        OTHER,
      );

      await act(async () => renderer.unmount());
    });
  });

  it("🔴 内嵌钱包不发布 HyperEVM route——提到自己的 HyperEVM 地址无 gas、App 无转回即搁浅", async () => {
    mocks.spotTokens = [USDC_SPOT_TOKEN];
    mocks.custody = "local";
    const renderer = await render();

    // 只剩默认 Arbitrum route ⇒ 网络行是定值、不可点开选择。
    expect(requireTestId(renderer.container, "withdraw-network").props.onPress).toBeUndefined();
    expect(hasText(renderer.container, "HyperEVM")).toBe(false);

    await act(async () => renderer.unmount());
  });

  it("回执：完整目的地址（不缩写）+ 复制", async () => {
    seedFlow({ destination: OTHER }, accepted(), { type: "arrived", arrival: arrival("9.8") });
    const renderer = await render();

    expect(
      textContent(requireTestId(renderer.container, "withdraw-flow-receipt-destination")),
    ).toBe(OTHER);
    await act(async () =>
      requireTestId(renderer.container, "withdraw-flow-receipt-destination-copy").props.onPress(),
    );
    expect(mocks.clipboard).toHaveBeenCalledWith(OTHER);

    await act(async () => renderer.unmount());
  });
});
