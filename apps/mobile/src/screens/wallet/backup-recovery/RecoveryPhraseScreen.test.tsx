// 助记词详情（SIGLA-1548）：改名、显示助记词 / 备份入口、组内账户（含隐藏）与就地取消隐藏、删除入口（列表会空时禁用）。
// 取消隐藏 / 删除的规则在 `@sigla/account` 整机测试里；删除屏本身（前置手抄抽查 + user presence）沿用 `DeleteWalletScreen`。
import { act, createElement, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SavedAccount } from "@sigla/account";
import type { Address } from "@sigla/shared-kernel";
import type { LocalWallet, SeedWallet } from "@sigla/wallet";

import { RecoveryPhraseScreen } from "./RecoveryPhraseScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as Address;
const PHRASE = addr(0x1000);
const OTHER_PHRASE = addr(0x2000);

const state = vi.hoisted(() => ({
  vaultId: undefined as string | undefined,
  accounts: [] as SavedAccount[],
  wallets: undefined as readonly LocalWallet[] | undefined,
  push: vi.fn(),
  back: vi.fn(),
  unhide: vi.fn<(address: string) => Promise<void>>(),
  rename: vi.fn<(vaultId: string, name: string) => Promise<{ ok: boolean }>>(),
  notify: vi.fn(),
}));

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("expo-router", () => ({
  useRouter: () => ({ push: state.push, back: state.back }),
  useLocalSearchParams: () => ({ vaultId: state.vaultId }),
}));
vi.mock("@lingui/react", () => {
  const translate = (descriptor: string | { id: string; message?: string }) =>
    typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id);
  return {
    useLingui: () => ({ _: translate, i18n: { _: translate } }),
    Trans: ({ message, id }: { message?: string; id: string }) => message ?? id,
  };
});
vi.mock("../../../platform/auth/useActiveSavedAccount", () => ({
  useSavedAccounts: () => ({ accounts: state.accounts, activeAddress: undefined }),
}));
vi.mock("../../../platform/auth/accountSwitch", () => ({
  accountSwitcher: { unhide: state.unhide },
}));
vi.mock("../../../platform/key-vault/localWallets", () => ({
  useLocalWallets: () => state.wallets,
  localWalletCommands: { renameWallet: state.rename },
}));
vi.mock("../../../platform/feedback/feedback", () => ({ notify: state.notify }));
vi.mock("../../settings/account/useAccountDisplayName", () => ({
  useAccountDisplayName: () => (account: SavedAccount) => account.nickname ?? "Account",
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "text3" }),
}));
vi.mock("../../../ui", () => ({
  Icon: "Ionicons",
  Screen: "Screen",
  Blockie: "Blockie",
  Button: "Button",
  Header: "Header",
  Input: "Input",
  SettingsGroup: "SettingsGroup",
  // 行尾控件渲染进树（改名框挂在这里）
  SettingsRow: (props: { control?: ReactNode }) =>
    createElement("SettingsRow", props, props.control),
  Tag: "Tag",
}));

function derived(n: number, vault: Address, index: number, hidden = false): SavedAccount {
  return {
    address: addr(n),
    source: { kind: "localSeed", vaultId: vault, index },
    nickname: `Account ${index + 1}`,
    addedAt: 1,
    lastUsedAt: 1,
    hidden,
  };
}

function seedWallet(vault: Address, backup: SeedWallet["backup"]): SeedWallet {
  return {
    kind: "seed",
    name: "Savings",
    vaultId: vault,
    accounts: [{ index: 0, address: vault }],
    backup,
    backupUpdatedAt: undefined,
    createdAt: 1,
  };
}

async function render() {
  const renderer = createRoot();
  await act(async () => renderer.render(<RecoveryPhraseScreen />));
  return renderer;
}
type Renderer = Awaited<ReturnType<typeof render>>;

const byId = (renderer: Renderer, testID: string): TestInstance | undefined =>
  renderer.container.queryAll((element) => element.props.testID === testID)[0];

const need = (renderer: Renderer, testID: string): TestInstance => {
  const found = byId(renderer, testID);
  if (found === undefined) throw new Error(`missing ${testID}`);
  return found;
};

const text = (node: TestInstance): string =>
  node.children.map((child) => (typeof child === "string" ? child : text(child))).join("");

beforeEach(() => {
  vi.clearAllMocks();
  state.vaultId = PHRASE;
  state.accounts = [
    derived(0x12, PHRASE, 1, true),
    derived(0x11, PHRASE, 0),
    derived(0x21, OTHER_PHRASE, 0),
  ];
  state.wallets = [seedWallet(PHRASE, "manualVerified"), seedWallet(OTHER_PHRASE, "unbacked")];
  state.unhide.mockResolvedValue(undefined);
  state.rename.mockResolvedValue({ ok: true });
});

describe("RecoveryPhraseScreen", () => {
  it("列出这粒助记词下全部账户（含隐藏、按索引），隐藏账户就地取消隐藏", async () => {
    const renderer = await render();

    const rows = renderer.container
      .queryAll((element) => String(element.props.testID).startsWith("phrase-account-0x"))
      .map((row) => row.props.testID as string);
    expect(rows).toEqual([`phrase-account-${addr(0x11)}`, `phrase-account-${addr(0x12)}`]);
    expect(byId(renderer, `phrase-account-unhide-${addr(0x11)}`)).toBeUndefined();
    expect(text(need(renderer, `phrase-account-${addr(0x12)}`))).toContain("Hidden");

    await act(async () => need(renderer, `phrase-account-unhide-${addr(0x12)}`).props.onPress());
    expect(state.unhide).toHaveBeenCalledWith(addr(0x12));
  });

  it("可见账户点进账户详情；隐藏账户整行不可点", async () => {
    const renderer = await render();

    act(() => need(renderer, `phrase-account-${addr(0x11)}`).props.onPress());
    expect(state.push).toHaveBeenLastCalledWith({
      pathname: "/account-detail",
      params: { address: addr(0x11) },
    });
    expect(need(renderer, `phrase-account-${addr(0x12)}`).props.disabled).toBe(true);
  });

  it("显示助记词进原生展示页、备份进备份屏；保护说明按备份态", async () => {
    const renderer = await render();

    expect(text(need(renderer, "phrase-detail-protection"))).toBe(
      "Protected by your written copy.",
    );
    act(() => need(renderer, "phrase-detail-show").props.onPress());
    expect(state.push).toHaveBeenLastCalledWith({
      pathname: "/wallet/export",
      params: { vaultId: PHRASE },
    });
    act(() => need(renderer, "phrase-detail-backup").props.onPress());
    expect(state.push).toHaveBeenLastCalledWith({
      pathname: "/wallet/backup",
      params: { vaultId: PHRASE, returnTo: "previous" },
    });
  });

  it("删除整粒助记词进删除屏；名下账户就是全部账户时禁用并提示", async () => {
    const renderer = await render();
    act(() => need(renderer, "phrase-detail-remove").props.onPress());
    expect(state.push).toHaveBeenLastCalledWith({
      pathname: "/wallet/delete",
      params: { vaultId: PHRASE },
    });
    expect(byId(renderer, "phrase-detail-remove-last")).toBeUndefined();

    state.accounts = [derived(0x11, PHRASE, 0), derived(0x12, PHRASE, 1, true)];
    const onlyPhrase = await render();
    expect(need(onlyPhrase, "phrase-detail-remove").props.disabled).toBe(true);
    expect(byId(onlyPhrase, "phrase-detail-remove-last")).toBeDefined();
  });

  it("改名：点名字就地编辑，提交经 wallet 命令落盘；空 / 未改不提交", async () => {
    const renderer = await render();
    const editName = () =>
      act(() => {
        const name = renderer.container.queryAll(
          (element) => element.props.accessibilityLabel === "Rename recovery phrase",
        )[0];
        name?.props.onPress();
      });

    editName();
    act(() => need(renderer, "phrase-detail-name-input").props.onChangeText("  Cold storage "));
    await act(async () => need(renderer, "phrase-detail-name-input").props.onBlur());
    expect(state.rename).toHaveBeenCalledWith(PHRASE, "Cold storage");

    editName();
    act(() => need(renderer, "phrase-detail-name-input").props.onChangeText("   "));
    await act(async () => need(renderer, "phrase-detail-name-input").props.onBlur());
    expect(state.rename).toHaveBeenCalledTimes(1);
  });

  it("钱包不在本机 ⇒ 说明文案", async () => {
    state.vaultId = addr(0x9999);
    const renderer = await render();

    expect(byId(renderer, "phrase-detail-missing")).toBeDefined();
  });
});
