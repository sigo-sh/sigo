// 账户 sheet（取代原全屏 Accounts 页；ADR-0286 §3-1 2026-11-20 / ADR-0182 决策 3）：平铺列表 / 来源标签 /
// 账户多才出搜索 / 空态 / 点行在 sheet 关闭完成后切换 / 切换前置闸的呈现 / Add account 与上限 / ⋮ 进详情。
// 切换命令本身的编排与闸的裁决在 `@sigla/account` 整机测试里，这里只验 sheet 怎么调它、怎么呈现。
import { act, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AccountSwitchGate, AccountSwitchState, SavedAccount } from "@sigla/account";
import { SAVED_ACCOUNT_LIMIT } from "@sigla/account/testing";
import type { Address } from "@sigla/shared-kernel";

import type { AuthedWalletIdentity } from "../../../platform/auth/AuthGate";
import { releaseAccountScopedLeave } from "../../../platform/navigation/accountSwitchLeave";
import { nativeSheetFake } from "../../../ui/testing";
import { AccountsSheetHost, SEARCH_THRESHOLD, useAccountsSheet } from "./AccountsSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as Address;
const A0 = addr(0x1000); // 助记词 A index 0（= vaultId）
const A1 = addr(0x1001); // 助记词 A index 1
const B0 = addr(0x2000); // 助记词 B index 0
const IMPORTED = addr(0x3000);
const TREASURY = addr(0x4000);

const state = vi.hoisted(() => ({
  identity: undefined as AuthedWalletIdentity | undefined,
  accounts: [] as SavedAccount[],
  activeAddress: undefined as string | undefined,
  switchState: { phase: "idle" } as AccountSwitchState,
  gate: { kind: "open" } as AccountSwitchGate,
  switchTo: vi.fn<(address: string, options?: unknown) => Promise<string>>(),
  passGate: vi.fn<(options?: unknown) => void>(),
  push: vi.fn(),
  reportRejection: vi.fn(),
  hapticSelection: vi.fn(),
  returnHome: vi.fn(),
}));

vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => undefined },
  Platform: { OS: "ios" },
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ width: 393, height: 852 }),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 0 }),
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../../platform/haptics/haptics", () => ({ hapticSelection: state.hapticSelection }));
vi.mock("../../navigation/returnToChatsHome", () => ({ returnToChatsHome: state.returnHome }));
vi.mock("@lingui/react", () => {
  const translate = (descriptor: string | { id: string; message?: string }) =>
    typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id);
  return {
    useLingui: () => ({ _: translate, i18n: { _: translate } }),
    Trans: ({ message, id }: { message?: string; id: string }) => message ?? id,
  };
});
vi.mock("../../../platform/auth/AuthGate", () => ({
  useAuthedWalletIdentity: () => state.identity,
}));
vi.mock("../../../platform/auth/useActiveSavedAccount", () => ({
  useSavedAccounts: () => ({ accounts: state.accounts, activeAddress: state.activeAddress }),
}));
vi.mock("../../../platform/auth/accountSwitch", () => ({
  accountSwitcher: {
    switchTo: state.switchTo,
    passGate: state.passGate,
  },
  useAccountSwitchState: () => state.switchState,
  useAccountSwitchGate: () => state.gate,
}));
vi.mock("../../../platform/auth/activeAccountStore", () => ({
  loginMethodOfSource: () => "localWallet",
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "primary", foreground: "foreground", text3: "text3" }),
}));
vi.mock("../../portfolio/useReportAccountSwitchRejection", () => ({
  useReportAccountSwitchRejection: () => state.reportRejection,
}));
vi.mock("../../portfolio/StopChaseConfirmBody", () => ({ StopChaseConfirmBody: "StopChaseBody" }));
vi.mock("../../../ui", async () => {
  const { createElement } = await import("react");
  return {
    Icon: "Ionicons",
    Screen: "Screen",
    ...(await vi.importActual("../../../ui/primitives/card/Card")),
    ...(await vi.importActual("../../../ui/patterns/callout/Callout")),
    Spinner: "Spinner",
    Blockie: "Blockie",
    SheetScrollView: ({ children }: { children: ReactNode }) =>
      createElement("View", null, children),
    sheetBodyListMaxHeight: () => 500,
    Button: "Button",
    EmptyState: "EmptyState",
    IconButton: "IconButton",
    SearchField: "SearchField",
    Tag: "Tag",
    // 账户 sheet 与确认 sheet 都用真 `Sheet` + 原生替身（vitest alias），验呈现 → 结算 → 关闭完成后动作的接线。
    ...(await vi.importActual("../../../ui/infra/sheet/Sheet")),
    ...(await vi.importActual("../../../ui/infra/sheet/useSheet")),
    SheetHeader: "SheetHeader",
    useLongPressCopyAddress: () => ({ onLongPress: () => undefined, accessibilityHint: "hint" }),
  };
});

function saved(address: Address, source: SavedAccount["source"], nickname?: string): SavedAccount {
  return { address, source, nickname, addedAt: 1, lastUsedAt: 1, hidden: false };
}

const seedAccount = (address: Address, vault: Address, index: number, nickname: string) =>
  saved(address, { kind: "localSeed", vaultId: vault, index }, nickname);

const mounted: ReturnType<typeof createRoot>[] = [];

/** 持有者替身：一颗触发件开 sheet（`open()` 要等 sheet 关闭才结算，不 await），并把档位摆出来给断言读。 */
function Harness() {
  const controls = useAccountsSheet({ navigate: state.push });
  return (
    <View testID="harness" searchable={controls.searchable}>
      <Pressable testID="open-accounts" onPress={() => void controls.open()} />
      <AccountsSheetHost controls={controls} />
    </View>
  );
}

// 测试替身里 View / Pressable 是字符串宿主，额外 prop 原样落在节点上。
const View = "View" as unknown as (props: Record<string, unknown>) => ReactNode;
const Pressable = "Pressable" as unknown as (props: Record<string, unknown>) => ReactNode;

/** 让原生替身的 autoSettle（microtask）与关闭后的结算链跑完。 */
const settle = () =>
  act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });

/** 挂上持有者并弹出账户 sheet（`open()` 要等 sheet 关闭才结算，不 await）。 */
async function render() {
  const renderer = createRoot();
  await act(async () => renderer.render(<Harness />));
  mounted.push(renderer);
  await act(async () => need(renderer, "open-accounts").props.onPress());
  await settle();
  return renderer;
}

/** 点行 / 按钮，再等 sheet 关闭完成后的动作落地。 */
async function press(renderer: Renderer, testID: string) {
  await act(async () => need(renderer, testID).props.onPress());
  await settle();
}

afterEach(() => {
  releaseAccountScopedLeave();
  act(() => mounted.splice(0).forEach((renderer) => renderer.unmount()));
});

type Renderer = Awaited<ReturnType<typeof render>>;

const byId = (renderer: Renderer, testID: string): TestInstance | undefined =>
  renderer.container.queryAll((element) => element.props.testID === testID)[0];

const need = (renderer: Renderer, testID: string): TestInstance => {
  const found = byId(renderer, testID);
  if (found === undefined) throw new Error(`missing ${testID}`);
  return found;
};

function textsIn(node: TestInstance): string[] {
  return node
    .queryAll((element) => element.type === "Text")
    .map((element: TestInstance) => element.children.join(""));
}

beforeEach(() => {
  vi.clearAllMocks();
  state.identity = undefined;
  state.switchState = { phase: "idle" };
  state.gate = { kind: "open" };
  state.switchTo.mockResolvedValue("switched");
  state.accounts = [
    seedAccount(A1, A0, 1, "Trading"),
    seedAccount(A0, A0, 0, "Account 1"),
    seedAccount(B0, B0, 0, "Account 1"),
    saved(IMPORTED, { kind: "importedKey", vaultId: IMPORTED }, "Cold key"),
    saved(TREASURY, { kind: "importedKey", vaultId: TREASURY }, "Treasury"),
  ];
  state.activeAddress = A0;
});

const manyAccounts = () =>
  Array.from({ length: SEARCH_THRESHOLD + 1 }, (_, index) =>
    seedAccount(addr(0x5000 + index), addr(0x5000), index, `Extra ${index}`),
  );

describe("账户 sheet 平铺列表（ADR-0182 决策 3）", () => {
  it("全部账户平铺、保持加入顺序；没有组头", async () => {
    const renderer = await render();

    const rowIds = renderer.container
      .queryAll((element) => String(element.props.testID ?? "").startsWith("accounts-row-"))
      .map((element: TestInstance) => element.props.testID);
    expect(rowIds).toEqual([
      `accounts-row-${A1}`,
      `accounts-row-${A0}`,
      `accounts-row-${B0}`,
      `accounts-row-${IMPORTED}`,
      `accounts-row-${TREASURY}`,
    ]);
    expect(textsIn(need(renderer, "accounts-sheet"))).not.toContain("Other accounts");
  });

  it("行上标来源：导入私钥「Private key」，助记词派生不标", async () => {
    const renderer = await render();
    const tagsOf = (address: Address) =>
      need(renderer, `accounts-row-${address}`)
        .queryAll((element) => element.type === "Tag")
        .map((element: TestInstance) => element.children.join(""));

    expect(tagsOf(IMPORTED)).toEqual(["Private key"]);
    expect(tagsOf(A0)).toEqual([]);
  });

  it("行 = 名字 + 短地址 + 当前勾，不显示余额", async () => {
    const renderer = await render();

    const active = need(renderer, `accounts-row-${A0}`);
    expect(textsIn(active).join("|")).toContain("0x0000…1000");
    expect(
      active.queryAll(
        (element) => element.type === "Ionicons" && element.props.name === "checkmark",
      ),
    ).toHaveLength(1);
    expect(textsIn(need(renderer, "accounts-sheet")).some((text) => text.includes("$"))).toBe(
      false,
    );
  });
});

describe("账户 sheet 隐藏账户（SIGLA-1547，ADR-0182 决策 4）", () => {
  it("隐藏账户不进列表", async () => {
    state.accounts = state.accounts.map((account) =>
      account.address === A1 ? { ...account, hidden: true } : account,
    );
    const renderer = await render();

    expect(byId(renderer, `accounts-row-${A1}`)).toBeUndefined();
    expect(byId(renderer, `accounts-row-${A0}`)).toBeDefined();
  });

  it("隐藏账户仍占已保存账户上限", async () => {
    state.accounts = Array.from({ length: SAVED_ACCOUNT_LIMIT }, (_, index) => ({
      ...seedAccount(addr(0x9000 + index), A0, index, `Account ${index + 1}`),
      hidden: index > 0,
    }));
    state.activeAddress = addr(0x9000);
    const renderer = await render();

    expect(need(renderer, "accounts-add-account").props.disabled).toBe(true);
  });
});

describe("账户 sheet 搜索", () => {
  const search = async (renderer: Renderer, text: string) =>
    act(async () => need(renderer, "accounts-search").props.onChangeText(text));

  it(`账户不多于 ${SEARCH_THRESHOLD} 个不出搜索框，sheet 走 content 档`, async () => {
    const renderer = await render();

    expect(byId(renderer, "accounts-search")).toBeUndefined();
    expect(need(renderer, "harness").props.searchable).toBe(false);
  });

  describe(`多于 ${SEARCH_THRESHOLD} 个`, () => {
    beforeEach(() => {
      state.accounts = [...state.accounts, ...manyAccounts()];
    });

    it("出搜索框，sheet 升 large 档", async () => {
      const renderer = await render();

      expect(byId(renderer, "accounts-search")).toBeDefined();
      expect(need(renderer, "harness").props.searchable).toBe(true);
    });

    it("按名字过滤（大小写无关）", async () => {
      const renderer = await render();
      await search(renderer, "TREAS");

      expect(byId(renderer, `accounts-row-${TREASURY}`)).toBeDefined();
      expect(byId(renderer, `accounts-row-${A0}`)).toBeUndefined();
    });

    it("按地址过滤", async () => {
      const renderer = await render();
      await search(renderer, B0);

      expect(byId(renderer, `accounts-row-${B0}`)).toBeDefined();
      expect(byId(renderer, `accounts-row-${A0}`)).toBeUndefined();
    });

    it("同名账户（不同助记词的 Account 1）都命中", async () => {
      const renderer = await render();
      await search(renderer, "account 1");

      expect(byId(renderer, `accounts-row-${A0}`)).toBeDefined();
      expect(byId(renderer, `accounts-row-${B0}`)).toBeDefined();
      expect(byId(renderer, `accounts-row-${A1}`)).toBeUndefined();
    });

    it("隐藏账户搜不到；无匹配 ⇒ 空态", async () => {
      state.accounts = state.accounts.map((account) =>
        account.address === A1 ? { ...account, hidden: true } : account,
      );
      const renderer = await render();
      await search(renderer, "Trading");

      expect(byId(renderer, `accounts-row-${A1}`)).toBeUndefined();
      expect(byId(renderer, "accounts-empty")).toBeDefined();
    });
  });
});

describe("账户 sheet 切换与添加", () => {
  it("点非活跃账户 ⇒ sheet 关闭完成后经切换命令切过去，成功给一次 selection 触感", async () => {
    const renderer = await render();
    await press(renderer, `accounts-row-${B0}`);

    expect(state.switchTo).toHaveBeenCalledWith(B0, { stopChaseSessions: false });
    expect(nativeSheetFake.sheet("accounts-native-sheet").mounted).toBe(false);
    expect(state.hapticSelection).toHaveBeenCalledTimes(1);
    expect(state.returnHome).toHaveBeenCalledTimes(1);
  });

  it("已是活跃账户（切换命令回 alreadyActive）不震", async () => {
    state.switchTo.mockResolvedValue("alreadyActive");
    const renderer = await render();
    await press(renderer, `accounts-row-${B0}`);

    expect(state.hapticSelection).not.toHaveBeenCalled();
    expect(state.returnHome).not.toHaveBeenCalled();
  });

  it("点活跃账户 ⇒ 只收起 sheet，不走切换命令", async () => {
    const renderer = await render();
    await press(renderer, `accounts-row-${A0}`);

    expect(state.switchTo).not.toHaveBeenCalled();
    expect(nativeSheetFake.sheet("accounts-native-sheet").mounted).toBe(false);
  });

  it("切换失败 ⇒ 交给统一反馈", async () => {
    const failure = new Error("refresh rejected");
    state.switchTo.mockRejectedValue(failure);
    const renderer = await render();
    await press(renderer, `accounts-row-${B0}`);

    expect(state.reportRejection).toHaveBeenCalledWith(failure);
    expect(state.hapticSelection).not.toHaveBeenCalled();
    expect(state.returnHome).not.toHaveBeenCalled();
  });

  it("⋮ ⇒ sheet 关闭后进该账户详情", async () => {
    const renderer = await render();
    await press(renderer, `accounts-details-${B0}`);

    expect(state.push).toHaveBeenCalledWith({
      pathname: "/account-detail",
      params: { address: B0 },
    });
    expect(state.switchTo).not.toHaveBeenCalled();
  });

  it("切换中：全部行与 Add account 不可点，目标行转圈", async () => {
    state.switchState = { phase: "switching", from: A0, to: B0 };
    const renderer = await render();

    expect(need(renderer, `accounts-row-${B0}`).props.accessibilityState).toMatchObject({
      busy: true,
    });
    expect(need(renderer, `accounts-row-${B0}`).props.disabled).toBe(true);
    expect(need(renderer, "accounts-add-account").props.disabled).toBe(true);
  });

  it("有在途写动作 ⇒ 行与 Add account 全禁用并说明原因", async () => {
    state.gate = { kind: "blocked", reason: "writeInFlight" };
    const renderer = await render();

    expect(need(renderer, `accounts-row-${B0}`).props.disabled).toBe(true);
    expect(need(renderer, "accounts-add-account").props.disabled).toBe(true);
    expect(byId(renderer, "accounts-blocked")).toBeDefined();
  });

  it("有活跃 Chase ⇒ 账户 sheet 关闭后拉确认 sheet，确认后才带 stopChaseSessions 切换", async () => {
    state.gate = { kind: "confirmStopChase", chaseCount: 2 };
    const renderer = await render();
    await press(renderer, `accounts-row-${B0}`);

    expect(state.switchTo).not.toHaveBeenCalled();
    expect(nativeSheetFake.sheet("accounts-native-sheet").mounted).toBe(false);
    const body = renderer.container.queryAll((element) => element.type === "StopChaseBody")[0];
    expect(body?.props).toMatchObject({ chaseCount: 2 });
    await act(async () => (body?.props as { onConfirm: () => void }).onConfirm());
    await settle();
    expect(state.switchTo).toHaveBeenCalledWith(B0, { stopChaseSessions: true });
    expect(nativeSheetFake.sheet("stop-chase").mounted).toBe(false);
    expect(state.returnHome).toHaveBeenCalledTimes(1);
  });

  it("确认 sheet 被取消 ⇒ 什么都不动", async () => {
    state.gate = { kind: "confirmStopChase", chaseCount: 1 };
    const renderer = await render();
    await press(renderer, `accounts-row-${B0}`);
    const body = renderer.container.queryAll((element) => element.type === "StopChaseBody")[0];
    await act(async () => (body?.props as { onCancel: () => void }).onCancel());
    await settle();

    expect(state.switchTo).not.toHaveBeenCalled();
  });

  it("底部唯一入口「Add account」⇒ 过闸、push 二级页", async () => {
    const renderer = await render();
    expect(need(renderer, "accounts-add-account").children.join("")).toBe("Add account");
    await press(renderer, "accounts-add-account");

    expect(state.passGate).toHaveBeenCalledWith({ stopChaseSessions: false });
    expect(state.push).toHaveBeenCalledWith("/wallet/add");
  });

  it("有活跃 Chase ⇒ Add account 先拉确认 sheet，确认后带 stopChaseSessions 过闸再进二级页", async () => {
    state.gate = { kind: "confirmStopChase", chaseCount: 1 };
    const renderer = await render();
    await press(renderer, "accounts-add-account");

    expect(state.push).not.toHaveBeenCalled();
    const body = renderer.container.queryAll((element) => element.type === "StopChaseBody")[0];
    await act(async () => (body?.props as { onConfirm: () => void }).onConfirm());
    await settle();
    expect(state.passGate).toHaveBeenCalledWith({ stopChaseSessions: true });
    expect(state.push).toHaveBeenCalledWith("/wallet/add");
  });

  it("过闸被拒 ⇒ 报原因、不跳转", async () => {
    const rejection = new Error("busy");
    state.passGate.mockImplementation(() => {
      throw rejection;
    });
    const renderer = await render();
    await press(renderer, "accounts-add-account");

    expect(state.reportRejection).toHaveBeenCalledWith(rejection);
    expect(state.push).not.toHaveBeenCalled();
  });

  it("满 SAVED_ACCOUNT_LIMIT 条 ⇒ Add account 置灰并说明原因", async () => {
    state.accounts = Array.from({ length: SAVED_ACCOUNT_LIMIT }, (_, index) =>
      saved(
        addr(0x9000 + index),
        { kind: "importedKey", vaultId: addr(0x9000 + index) },
        `Key ${index}`,
      ),
    );
    const renderer = await render();

    expect(need(renderer, "accounts-add-account").props.disabled).toBe(true);
    expect(textsIn(need(renderer, "accounts-sheet"))).toEqual(
      expect.arrayContaining([expect.stringContaining("You can save up to")]),
    );
  });
});
