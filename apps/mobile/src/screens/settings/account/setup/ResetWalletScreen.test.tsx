// 重置钱包页（SIGLA-1531）：逐项清单怎么呈现、勾选知情文案分流、按钮门禁、调用切换命令的参数与收尾（弹回根 + 拉起首次使用 sheet）、
// 用户取消认证 / 部分清理失败 / 闸关的呈现。重置本身的编排与结局在 `@sigla/account` 的 switcher 整机测试里。
import { act } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AccountSwitchGate, SavedAccount } from "@sigla/account";
import type { Address } from "@sigla/shared-kernel";
import type { ImportedKeyWallet, LocalWallet, SeedWallet } from "@sigla/wallet";
import { KeyVaultError } from "@sigla/wallet/testing";

import { ResetWalletScreen } from "./ResetWalletScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as Address;
const SEED = addr(0x1000);
const UNBACKED = addr(0x2000);
const KEY = addr(0x3000);

const state = vi.hoisted(() => ({
  accounts: [] as SavedAccount[],
  wallets: undefined as readonly LocalWallet[] | undefined,
  gate: { kind: "open" } as AccountSwitchGate,
  reset: vi.fn<(options?: unknown) => Promise<void>>(),
  push: vi.fn(),
  back: vi.fn(),
  dismissAll: vi.fn(),
  requestLogin: vi.fn(() => Promise.resolve({ status: "cancelled" as const })),
  notify: vi.fn(),
  reportRejection: vi.fn(),
}));

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("expo-router", () => ({
  useRouter: () => ({ push: state.push, back: state.back, dismissAll: state.dismissAll }),
}));
vi.mock("@lingui/react", () => {
  const translate = (descriptor: string | { id: string; message?: string }) =>
    typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id);
  return {
    useLingui: () => ({ _: translate, i18n: { _: translate } }),
    Trans: ({ message, id }: { message?: string; id: string }) => message ?? id,
  };
});
vi.mock("../../../../platform/auth/accountSwitch", () => ({
  accountSwitcher: { resetLocalWallets: state.reset },
  useAccountSwitchGate: () => state.gate,
}));
vi.mock("../../../../platform/auth/useActiveSavedAccount", () => ({
  useSavedAccounts: () => ({ accounts: state.accounts, activeAddress: undefined }),
}));
vi.mock("../useAccountDisplayName", () => ({
  useAccountDisplayName: () => (account: SavedAccount) => account.nickname ?? "Account",
}));
vi.mock("../../../../platform/feedback/feedback", () => ({ notify: state.notify }));
vi.mock("../../../../platform/key-vault/localWallets", () => ({
  useLocalWallets: () => state.wallets,
}));
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({
    foreground: "foreground",
    text3: "text3",
    long: "long",
    warning: "warning",
  }),
}));
vi.mock("../../../portfolio/useReportAccountSwitchRejection", () => ({
  useReportAccountSwitchRejection: () => state.reportRejection,
}));
vi.mock("../../../../platform/trading-write-intent/accountGate", () => ({
  useAccountGate: () => ({ requestLogin: state.requestLogin, requestTradingAccess: vi.fn() }),
}));
vi.mock("../../../../ui", async () => ({
  Icon: "Ionicons",
  Screen: "Screen",
  ...(await vi.importActual("../../../../ui/primitives/card/Card")),
  ...(await vi.importActual("../../../../ui/primitives/field-error/FieldError")),
  ...(await vi.importActual("../../../../ui/patterns/loading-panel/LoadingPanel")),
  ...(await vi.importActual("../../../../ui/patterns/state-panel/StatePanel")),
  BottomActionBar: "Footer",
  Spinner: "Spinner",
  Button: "Button",
  Checkbox: "Checkbox",
  Header: "Header",
  Tag: "Tag",
}));

function saved(address: Address, source: SavedAccount["source"], nickname?: string): SavedAccount {
  return { address, source, nickname, addedAt: 1, lastUsedAt: 1, hidden: false };
}

function seedWallet(vault: Address, name: string, backup: SeedWallet["backup"]): SeedWallet {
  return {
    kind: "seed",
    name,
    vaultId: vault,
    accounts: [{ index: 0, address: vault }],
    backup,
    backupUpdatedAt: undefined,
    createdAt: Number(BigInt(vault) % 1000n),
  };
}

const keyWallet = (vault: Address, backup: ImportedKeyWallet["backup"]): ImportedKeyWallet => ({
  kind: "importedKey",
  vaultId: vault,
  backup,
  backupUpdatedAt: undefined,
  createdAt: 3,
});

async function render() {
  const renderer = createRoot();
  await act(async () => renderer.render(<ResetWalletScreen />));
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

const textsIn = (node: TestInstance): string[] =>
  node
    .queryAll((element) => element.type === "Text")
    .map((element: TestInstance) => element.children.join(""));

async function acknowledgeAndReset(renderer: Renderer) {
  act(() => (need(renderer, "reset-wallet-ack").props.onPress as () => void)());
  await act(async () => (need(renderer, "reset-wallet-confirm").props.onPress as () => void)());
}

beforeEach(() => {
  vi.clearAllMocks();
  state.gate = { kind: "open" };
  state.reset.mockResolvedValue(undefined);
  state.accounts = [
    saved(SEED, { kind: "localSeed", vaultId: SEED, index: 0 }, "Account 1"),
    saved(UNBACKED, { kind: "localSeed", vaultId: UNBACKED, index: 0 }, "Account 1"),
    saved(KEY, { kind: "importedKey", vaultId: KEY }, "Cold key"),
  ];
  state.wallets = [
    seedWallet(SEED, "Wallet 1", "cloudBacked"),
    seedWallet(UNBACKED, "Wallet 2", "unbacked"),
    keyWallet(KEY, "unbacked"),
  ];
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ResetWalletScreen 清单", () => {
  it("逐项列出可找回性：云备份 / 未备份可补救 / 导入私钥未备份可补救", async () => {
    const renderer = await render();

    expect(textsIn(need(renderer, `reset-item-${SEED}`))).toEqual(
      expect.arrayContaining(["Wallet 1"]),
    );
    expect(textsIn(need(renderer, `reset-item-${SEED}`)).join(" ")).toContain(
      "Backed up to the cloud",
    );
    expect(textsIn(need(renderer, `reset-item-${UNBACKED}`)).join(" ")).toContain("Not backed up");
    expect(byId(renderer, `reset-item-action-${UNBACKED}`)?.props.children).toBe("Back up");
    expect(textsIn(need(renderer, `reset-item-${KEY}`)).join(" ")).toContain(
      "Not backed up · Private key",
    );
    expect(byId(renderer, `reset-item-action-${KEY}`)?.props.children).toBe("Back up");
    // 已云备份的项没有补救按钮
    expect(byId(renderer, `reset-item-action-${SEED}`)).toBeUndefined();
  });

  it("就地补救：Back up 进备份屏（助记词与私钥同一入口）", async () => {
    const renderer = await render();

    act(() => (need(renderer, `reset-item-action-${UNBACKED}`).props.onPress as () => void)());
    expect(state.push).toHaveBeenLastCalledWith({
      pathname: "/wallet/backup",
      params: { vaultId: UNBACKED, returnTo: "previous" },
    });
    act(() => (need(renderer, `reset-item-action-${KEY}`).props.onPress as () => void)());
    expect(state.push).toHaveBeenLastCalledWith({
      pathname: "/wallet/backup",
      params: { vaultId: KEY, returnTo: "previous" },
    });
  });

  it("存在未备份项 ⇒ 勾选文案改为「未备份的钱包将永久丢失」；全部有后路 ⇒ 普通知情", async () => {
    const risky = await render();
    expect(textsIn(need(risky, "reset-wallet-ack")).join(" ")).toContain("lost for good");

    state.wallets = [seedWallet(SEED, "Wallet 1", "cloudBacked"), keyWallet(KEY, "cloudBacked")];
    state.accounts = state.accounts.filter((account) => account.address !== UNBACKED);
    const safe = await render();
    expect(textsIn(need(safe, "reset-wallet-ack")).join(" ")).toContain("ready to reset");
  });

  it("钱包元数据还没读回 ⇒ 只显示加载，没有重置按钮", async () => {
    state.wallets = undefined;
    const renderer = await render();
    expect(byId(renderer, "reset-wallet-confirm")).toBeUndefined();
  });
});

describe("ResetWalletScreen 执行", () => {
  it("未勾选知情 ⇒ 按钮禁用；勾选后才可点", async () => {
    const renderer = await render();
    expect(need(renderer, "reset-wallet-confirm").props.disabled).toBe(true);

    act(() => (need(renderer, "reset-wallet-ack").props.onPress as () => void)());
    expect(need(renderer, "reset-wallet-confirm").props.disabled).toBe(false);
  });

  it("成功 ⇒ 调重置命令、弹回根，并经账户门拉起首次使用 sheet（不靠定时器猜弹栈结束）", async () => {
    const renderer = await render();

    await acknowledgeAndReset(renderer);

    expect(state.reset).toHaveBeenCalledWith({ stopChaseSessions: false });
    expect(state.dismissAll).toHaveBeenCalledTimes(1);
    expect(state.requestLogin).toHaveBeenCalledTimes(1);
  });

  it("有活跃 Chase ⇒ 说明将一并停止，确认即带 stopChaseSessions", async () => {
    state.gate = { kind: "confirmStopChase", chaseCount: 2 };
    const renderer = await render();
    expect(byId(renderer, "reset-wallet-chase-notice")).toBeDefined();

    await acknowledgeAndReset(renderer);

    expect(state.reset).toHaveBeenCalledWith({ stopChaseSessions: true });
  });

  it("在途写动作 ⇒ 按钮禁用并说明原因，不调命令", async () => {
    state.gate = { kind: "blocked", reason: "writeInFlight" };
    const renderer = await render();

    act(() => (need(renderer, "reset-wallet-ack").props.onPress as () => void)());
    expect(byId(renderer, "reset-wallet-blocked")).toBeDefined();
    expect(need(renderer, "reset-wallet-confirm").props.disabled).toBe(true);
    await act(async () => (need(renderer, "reset-wallet-confirm").props.onPress as () => void)());
    expect(state.reset).not.toHaveBeenCalled();
  });

  it("用户取消系统认证 ⇒ 回到清单，不弹回根、不提示、不拉起 sheet", async () => {
    state.reset.mockRejectedValue(new KeyVaultError("ERR_VAULT_USER_CANCELED", "canceled"));
    const renderer = await render();

    await acknowledgeAndReset(renderer);

    expect(byId(renderer, "reset-wallet-confirm")).toBeDefined();
    expect(state.dismissAll).not.toHaveBeenCalled();
    expect(state.notify).not.toHaveBeenCalled();
    expect(state.requestLogin).not.toHaveBeenCalled();
  });

  it("其他失败 ⇒ 回到清单并提示", async () => {
    state.reset.mockRejectedValue(new Error("boom"));
    const renderer = await render();

    await acknowledgeAndReset(renderer);

    expect(byId(renderer, "reset-wallet-confirm")).toBeDefined();
    expect(state.notify).toHaveBeenCalledWith("Couldn’t reset the wallet. Try again.", "error");
    expect(state.dismissAll).not.toHaveBeenCalled();
  });

  it("个别账户本机清理没做干净（AggregateError）⇒ 钱包已清空：提示并照常回到首次使用", async () => {
    state.reset.mockRejectedValue(new AggregateError([new Error("x")], "partial"));
    const renderer = await render();

    await acknowledgeAndReset(renderer);

    expect(state.notify).toHaveBeenCalledWith(
      "Wallet reset, but some data on this device couldn’t be cleared.",
      "error",
    );
    expect(state.dismissAll).toHaveBeenCalledTimes(1);
    expect(state.requestLogin).toHaveBeenCalledTimes(1);
  });
});
