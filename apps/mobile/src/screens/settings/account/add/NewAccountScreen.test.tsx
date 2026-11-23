// 新建账户页（SIGLA-1546 / ADR-0182 决策 3）：名字预填「Account N」可改、只有一粒助记词时不出归属选择、多粒时选归属、
// 满 10 个明确提示、提交经切换命令（归属 + 名字）、成功回到账户切换页。命令本身的派生 / 命名 / 不回填在 `@sigla/account` 整机测试里。
import { act } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SavedAccount } from "@sigla/account";
import { AccountSwitchError } from "@sigla/account/shell";
import type { Address } from "@sigla/shared-kernel";
import type { SeedWallet } from "@sigla/wallet";
import { KeyVaultError } from "@sigla/wallet/testing";

import { nativeSheetFake } from "../../../../ui/testing";
import { NewAccountScreen } from "./NewAccountScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as Address;
const A = addr(0x1000);
const B = addr(0x2000);

const state = vi.hoisted(() => ({
  accounts: [] as SavedAccount[],
  activeAddress: undefined as string | undefined,
  wallets: [] as unknown[],
  derive:
    vi.fn<
      (input: { vaultId: string; nickname?: string; withSignIn?: boolean }) => Promise<unknown>
    >(),
  signInAvailable: true,
  signIn: vi.fn<(address: string, mode: string) => Promise<unknown>>(),
  discard: vi.fn<() => Promise<void>>(),
  back: vi.fn(),
  dismissAll: vi.fn(),
  reportRejection: vi.fn(),
}));

vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => undefined },
  Platform: { OS: "ios" },
  ScrollView: "ScrollView",
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("expo-router", () => ({
  useRouter: () => ({ back: state.back, dismissAll: state.dismissAll }),
}));
vi.mock("@lingui/react", () => {
  const translate = (descriptor: string | { id: string; message?: string }) =>
    typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id);
  return {
    useLingui: () => ({ _: translate, i18n: { _: translate } }),
    // `<Plural>` 展开成 `<Trans>`：把复数值原样印出来，断言账户数。
    Trans: ({ values }: { values?: Record<string, unknown> }) =>
      `${String(Object.values(values ?? {})[0])} accounts`,
  };
});
vi.mock("../../../../platform/auth/accountSwitch", () => ({
  accountSwitcher: { deriveLocalAccount: state.derive },
}));
vi.mock("../../../../platform/users/signInAfterAccountCreation", () => ({
  accountCreationSignInAvailable: () => state.signInAvailable,
  signInAfterAccountCreation: state.signIn,
  discardAccountCreationSignIn: state.discard,
}));
vi.mock("../../../../platform/auth/useActiveSavedAccount", () => ({
  useSavedAccounts: () => ({ accounts: state.accounts, activeAddress: state.activeAddress }),
}));
vi.mock("../../../../platform/key-vault/localWallets", () => ({
  useLocalWallets: () => state.wallets,
}));
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primaryForeground: "primaryForeground", text3: "text3" }),
}));
vi.mock("../../../portfolio/useReportAccountSwitchRejection", () => ({
  useReportAccountSwitchRejection: () => state.reportRejection,
}));
vi.mock("../../../../ui", async () => ({
  sheetBodyListMaxHeight: (height: number) => height * 0.7,
  Icon: "Ionicons",
  Screen: "Screen",
  ...(await vi.importActual("../../../../ui/primitives/field-error/FieldError")),
  ...(await vi.importActual("../../../../ui/patterns/loading-panel/LoadingPanel")),
  BottomActionBar: "Footer",
  Button: "Button",
  RAD: { xl: 12 },
  Field: "Field",
  FormScrollView: "FormScrollView",
  Header: "Header",
  // 归属助记词选择 sheet 用真 `Sheet` + 原生替身（vitest alias）：验选中 = 确认、划走 = 原值不变。
  Card: "Card",
  SheetHeader: "SheetHeader",
  ...(await vi.importActual("../../../../ui/infra/sheet/Sheet")),
  ...(await vi.importActual("../../../../ui/infra/sheet/useSheet")),
  ...(await vi.importActual("../../../../ui/infra/sheet/SheetScrollView")),
}));

function phrase(vaultId: Address, name: string, count: number, createdAt: number): SeedWallet {
  return {
    kind: "seed",
    name,
    vaultId,
    accounts: Array.from({ length: count }, (_, index) => ({
      index,
      address: index === 0 ? vaultId : addr(Number(vaultId) + index),
    })),
    backup: "manualVerified",
    backupUpdatedAt: undefined,
    createdAt,
  };
}

function seedAccount(address: Address, vaultId: Address, index: number): SavedAccount {
  return {
    address,
    source: { kind: "localSeed", vaultId, index },
    nickname: `Account ${index + 1}`,
    addedAt: 1,
    lastUsedAt: 1,
    hidden: false,
  };
}

const mounted: ReturnType<typeof createRoot>[] = [];

async function render() {
  const renderer = createRoot();
  await act(async () => renderer.render(<NewAccountScreen />));
  mounted.push(renderer);
  return renderer;
}

afterEach(() => act(() => mounted.splice(0).forEach((renderer) => renderer.unmount())));

type Renderer = Awaited<ReturnType<typeof render>>;

const byId = (renderer: Renderer, testID: string): TestInstance | undefined =>
  renderer.container.queryAll((element) => element.props.testID === testID)[0];

const need = (renderer: Renderer, testID: string): TestInstance => {
  const found = byId(renderer, testID);
  if (found === undefined) throw new Error(`missing ${testID}`);
  return found;
};

const textsOf = (node: TestInstance): string =>
  node
    .queryAll((element) => element.type === "Text")
    .map((element: TestInstance) => element.children.join(""))
    .join("|");

beforeEach(() => {
  vi.clearAllMocks();
  state.wallets = [phrase(A, "Recovery phrase 1", 2, 1)];
  state.accounts = [seedAccount(A, A, 0), seedAccount(addr(0x1001), A, 1)];
  state.activeAddress = A;
  state.signInAvailable = true;
  state.signIn.mockReset().mockResolvedValue({ done: Promise.resolve() });
  state.discard.mockReset().mockResolvedValue(undefined);
  state.derive.mockResolvedValue({
    outcome: "added",
    address: addr(0x1002),
    index: 2,
    signInAuthorized: true,
  });
});

describe("NewAccountScreen 命名", () => {
  it("名字预填「Account N」= 将要派生的索引 + 1（当前最大索引 + 2）", async () => {
    state.wallets = [
      {
        ...phrase(A, "Recovery phrase 1", 1, 1),
        accounts: [
          { index: 0, address: A },
          { index: 4, address: addr(0x1004) },
        ],
      },
    ];
    const renderer = await render();

    expect(need(renderer, "new-account-name").props.value).toBe("Account 6");
  });

  it("直接确认 ⇒ 用预填名在这粒助记词下新建（带建号登录预授权），交出后台登录即回到首页", async () => {
    const renderer = await render();
    await act(async () => need(renderer, "new-account-create").props.onPress());

    expect(state.derive).toHaveBeenCalledExactlyOnceWith({
      vaultId: A,
      nickname: "Account 3",
      withSignIn: true,
    });
    expect(state.signIn).toHaveBeenCalledExactlyOnceWith(addr(0x1002), "granted");
    expect(state.dismissAll).toHaveBeenCalledTimes(1);
    // 预授权已交给后台登录收尾，这里不放弃
    expect(state.discard).not.toHaveBeenCalled();
  });

  it("后台登录还没结局 ⇒ 不等它，建号成功即回首页", async () => {
    state.signIn.mockResolvedValue({ done: new Promise(() => undefined) });
    const renderer = await render();
    await act(async () => need(renderer, "new-account-create").props.onPress());

    expect(state.dismissAll).toHaveBeenCalledTimes(1);
  });

  it("本平台 / 网络未开放建号登录 ⇒ 不要预授权、不登录，账户照建（Chats 门兜底）", async () => {
    state.signInAvailable = false;
    state.derive.mockResolvedValue({
      outcome: "added",
      address: addr(0x1002),
      index: 2,
      signInAuthorized: false,
    });
    const renderer = await render();
    await act(async () => need(renderer, "new-account-create").props.onPress());

    expect(state.derive).toHaveBeenCalledExactlyOnceWith({
      vaultId: A,
      nickname: "Account 3",
      withSignIn: false,
    });
    expect(state.signIn).not.toHaveBeenCalled();
    expect(state.dismissAll).toHaveBeenCalledTimes(1);
  });

  it("改名 ⇒ 用改过的名字", async () => {
    const renderer = await render();
    await act(async () => need(renderer, "new-account-name").props.onChangeText("Savings"));
    await act(async () => need(renderer, "new-account-create").props.onPress());

    expect(state.derive).toHaveBeenCalledWith({
      vaultId: A,
      nickname: "Savings",
      withSignIn: true,
    });
  });

  it("清空名字 ⇒ Create 置灰", async () => {
    const renderer = await render();
    await act(async () => need(renderer, "new-account-name").props.onClear());

    expect(need(renderer, "new-account-name").props.value).toBe("");
    expect(need(renderer, "new-account-create").props.disabled).toBe(true);
  });
});

describe("NewAccountScreen 归属助记词", () => {
  it("只有一粒助记词 ⇒ 不显示归属选择", async () => {
    const renderer = await render();

    expect(byId(renderer, "new-account-phrase")).toBeUndefined();
  });

  it("多粒 ⇒ 显示归属（默认活跃账户所在的那粒）与其账户数；名字按它预填", async () => {
    state.wallets = [phrase(A, "Recovery phrase 1", 2, 1), phrase(B, "Savings", 4, 2)];
    state.accounts = [...state.accounts, seedAccount(B, B, 0)];
    state.activeAddress = B;
    const renderer = await render();

    const picker = need(renderer, "new-account-phrase");
    expect(textsOf(picker)).toContain("Savings");
    expect(textsOf(picker)).toContain("4 accounts");
    expect(need(renderer, "new-account-name").props.value).toBe("Account 5");
  });

  it("换归属 ⇒ 预填名跟着变，提交落在选中的那粒下", async () => {
    state.wallets = [phrase(A, "Recovery phrase 1", 2, 1), phrase(B, "Recovery phrase 2", 4, 2)];
    const renderer = await render();
    await act(async () => need(renderer, "new-account-phrase").props.onPress());

    expect(need(renderer, `new-account-phrase-${A}`).props.selected).toBe(true);
    await act(async () => need(renderer, `new-account-phrase-${B}`).props.onPress());

    expect(nativeSheetFake.sheet("new-account-phrase-picker").mounted).toBe(false);
    expect(need(renderer, "new-account-name").props.value).toBe("Account 5");
    await act(async () => need(renderer, "new-account-create").props.onPress());
    expect(state.derive).toHaveBeenCalledWith({
      vaultId: B,
      nickname: "Account 5",
      withSignIn: true,
    });
  });

  it("改过名字后再换归属 ⇒ 名字保留用户填的", async () => {
    state.wallets = [phrase(A, "Recovery phrase 1", 2, 1), phrase(B, "Recovery phrase 2", 4, 2)];
    const renderer = await render();
    await act(async () => need(renderer, "new-account-name").props.onChangeText("Hedge"));
    await act(async () => need(renderer, "new-account-phrase").props.onPress());
    await act(async () => need(renderer, `new-account-phrase-${B}`).props.onPress());

    expect(need(renderer, "new-account-name").props.value).toBe("Hedge");
  });

  it("划走归属选择 sheet ⇒ 按取消结算，归属与预填名不变", async () => {
    state.wallets = [phrase(A, "Recovery phrase 1", 2, 1), phrase(B, "Recovery phrase 2", 4, 2)];
    const renderer = await render();
    await act(async () => need(renderer, "new-account-phrase").props.onPress());
    await act(async () => nativeSheetFake.sheet("new-account-phrase-picker").userDismiss());

    expect(need(renderer, "new-account-name").props.value).toBe("Account 3");
    await act(async () => need(renderer, "new-account-create").props.onPress());
    expect(state.derive).toHaveBeenCalledWith({
      vaultId: A,
      nickname: "Account 3",
      withSignIn: true,
    });
  });
});

describe("NewAccountScreen 上限与失败", () => {
  it("选中的助记词已满 10 个（含隐藏）⇒ 明确提示并禁用 Create", async () => {
    state.wallets = [phrase(A, "Recovery phrase 1", 10, 1)];
    const renderer = await render();

    expect(need(renderer, "new-account-phraseFull").children.join("")).toContain(
      "accounts, including hidden ones",
    );
    expect(need(renderer, "new-account-create").props.disabled).toBe(true);
  });

  it("命令回报该助记词已满（竞态）⇒ 同一提示，留在本页", async () => {
    state.derive.mockResolvedValue({ outcome: "rejected", reason: "accountLimitReached" });
    const renderer = await render();
    await act(async () => need(renderer, "new-account-create").props.onPress());

    expect(byId(renderer, "new-account-phraseFull")).toBeDefined();
    expect(state.dismissAll).not.toHaveBeenCalled();
  });

  it("全机已满 ⇒ 说明原因", async () => {
    state.derive.mockResolvedValue({ outcome: "limitReached" });
    const renderer = await render();
    await act(async () => need(renderer, "new-account-create").props.onPress());

    expect(byId(renderer, "new-account-limitReached")).toBeDefined();
  });

  it("要了预授权但没建成（满额 / 被拒 / 抛错）⇒ 放弃预授权，不登录", async () => {
    state.derive.mockResolvedValueOnce({ outcome: "limitReached" });
    const renderer = await render();
    await act(async () => need(renderer, "new-account-create").props.onPress());
    expect(state.discard).toHaveBeenCalledTimes(1);

    state.derive.mockRejectedValueOnce(new Error("vault"));
    await act(async () => need(renderer, "new-account-create").props.onPress());
    expect(state.discard).toHaveBeenCalledTimes(2);
    expect(state.signIn).not.toHaveBeenCalled();
  });

  it("切换闸拒绝 ⇒ 统一提示；系统认证面上取消 ⇒ 什么都不说", async () => {
    const rejection = new AccountSwitchError("writeInFlight");
    state.derive.mockRejectedValueOnce(rejection);
    const renderer = await render();
    await act(async () => need(renderer, "new-account-create").props.onPress());
    expect(state.reportRejection).toHaveBeenCalledWith(rejection);

    state.derive.mockRejectedValueOnce(new KeyVaultError("ERR_VAULT_USER_CANCELED", "canceled"));
    await act(async () => need(renderer, "new-account-create").props.onPress());
    expect(byId(renderer, "new-account-failed")).toBeUndefined();
    expect(state.dismissAll).not.toHaveBeenCalled();
  });

  it("金库失败 ⇒ 屏内说明，可重试", async () => {
    state.derive.mockRejectedValue(new Error("vault"));
    const renderer = await render();
    await act(async () => need(renderer, "new-account-create").props.onPress());

    expect(byId(renderer, "new-account-failed")).toBeDefined();
  });
});
