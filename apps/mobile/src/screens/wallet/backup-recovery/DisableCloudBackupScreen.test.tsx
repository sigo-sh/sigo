// 关闭 App 级云备份开关（SIGLA-1550 / ADR-0183 决策 1）：关闭前列出会变为未备份 / 只剩手抄的条目与观察地址，
// 勾选知情后才能关；关闭失败就地报原因、不离开。
import { act } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SavedAccount } from "@sigla/account";
import type { Address } from "@sigla/shared-kernel";
import type { DisableCloudBackupResult, LocalWallet, SeedWallet } from "@sigla/wallet";

import { DisableCloudBackupScreen } from "./DisableCloudBackupScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as Address;
const CLOUD_ONLY = addr(0x1000);
const BOTH = addr(0x2000);
const MANUAL_ONLY = addr(0x3000);
const KEY = addr(0x4000);

const state = vi.hoisted(() => ({
  accounts: [] as SavedAccount[],
  wallets: undefined as readonly LocalWallet[] | undefined,
  disable: vi.fn<() => Promise<DisableCloudBackupResult>>(),
  notify: vi.fn(),
  back: vi.fn(),
}));

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("expo-router", () => ({ useRouter: () => ({ back: state.back }) }));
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
vi.mock("../../../platform/feedback/feedback", () => ({ notify: state.notify }));
vi.mock("../../../platform/key-vault/localWallets", () => ({
  useLocalWallets: () => state.wallets,
  localWalletCommands: { disableCloudBackup: state.disable },
}));
vi.mock("../../../platform/key-vault/cloudBackupQueries", () => ({
  useCloudProviderLabel: () => "iCloud",
}));
vi.mock("../../settings/account/useAccountDisplayName", () => ({
  useAccountDisplayName: () => (account: SavedAccount) => account.nickname ?? "Account",
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ foreground: "foreground", text3: "text3", short: "short" }),
}));
vi.mock("../useBackupStateLabel", () => ({ useBackupStateLabel: (backup: string) => backup }));
vi.mock("../../../ui", async () => ({
  Screen: "Screen",
  ...(await vi.importActual("../../../ui/primitives/field-error/FieldError")),
  ...(await vi.importActual("../../../ui/patterns/loading-panel/LoadingPanel")),
  ...(await vi.importActual("../../../ui/primitives/icon-hero/IconHero")),
  BottomActionBar: "Footer",
  Button: "Button",
  Checkbox: "Checkbox",
  Header: "Header",
  SettingsGroup: "SettingsGroup",
  SettingsRow: "SettingsRow",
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
    backupUpdatedAt: 1,
    createdAt: Number(BigInt(vault) % 100_000n),
  };
}

async function render() {
  const renderer = createRoot();
  await act(async () => renderer.render(<DisableCloudBackupScreen />));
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
  state.wallets = [
    seedWallet(CLOUD_ONLY, "Savings", "cloudBacked"),
    seedWallet(BOTH, "Trading", "fullyBacked"),
    seedWallet(MANUAL_ONLY, "Paper", "manualVerified"),
    { kind: "importedKey", vaultId: KEY, backup: "cloudBacked", backupUpdatedAt: 1, createdAt: 9 },
  ];
  state.accounts = [
    saved(CLOUD_ONLY, { kind: "localSeed", vaultId: CLOUD_ONLY, index: 0 }),
    saved(BOTH, { kind: "localSeed", vaultId: BOTH, index: 0 }),
    saved(MANUAL_ONLY, { kind: "localSeed", vaultId: MANUAL_ONLY, index: 0 }),
    saved(KEY, { kind: "importedKey", vaultId: KEY }, "Hot key"),
  ];
  state.disable.mockResolvedValue({ ok: true, wallets: [] });
});

describe("DisableCloudBackupScreen", () => {
  it("关闭前列出影响：只有云的变为未备份（收款会锁），另有手抄的只剩手抄；没有云腿的不列", async () => {
    const renderer = await render();

    const unbacked = need(renderer, "cloud-backup-off-unbacked");
    expect(byId(renderer, `cloud-backup-off-unbacked-${CLOUD_ONLY}`)?.props.label).toBe("Savings");
    expect(byId(renderer, `cloud-backup-off-unbacked-${KEY}`)?.props.label).toBe("Hot key");
    expect(text(unbacked)).toContain("You won’t be able to receive funds");
    expect(byId(renderer, `cloud-backup-off-manual-${BOTH}`)?.props.label).toBe("Trading");
    expect(byId(renderer, `cloud-backup-off-manual-${BOTH}`)?.props.sub.props.backup).toBe(
      "manualVerified",
    );
    expect(byId(renderer, `cloud-backup-off-unbacked-${MANUAL_ONLY}`)).toBeUndefined();
    expect(byId(renderer, `cloud-backup-off-manual-${MANUAL_ONLY}`)).toBeUndefined();
    expect(byId(renderer, "cloud-backup-off-watched")).toBeUndefined();
  });

  it("二次确认：没勾知情 ⇒ 关不了；勾上后关闭成功 ⇒ 提示并返回", async () => {
    const renderer = await render();

    expect(need(renderer, "cloud-backup-off-confirm").props.disabled).toBe(true);
    await act(async () => need(renderer, "cloud-backup-off-confirm").props.onPress());
    expect(state.disable).not.toHaveBeenCalled();

    act(() => need(renderer, "cloud-backup-off-ack").props.onPress());
    expect(need(renderer, "cloud-backup-off-confirm").props.disabled).toBe(false);
    await act(async () => need(renderer, "cloud-backup-off-confirm").props.onPress());

    expect(state.disable).toHaveBeenCalledTimes(1);
    expect(state.notify).toHaveBeenCalledWith("{provider} backup is off.", "success");
    expect(state.back).toHaveBeenCalledTimes(1);
  });

  it("只有手抄会留下（没有会变为未备份的）⇒ 知情文案改说备份会被删", async () => {
    state.wallets = [seedWallet(BOTH, "Trading", "fullyBacked")];
    const renderer = await render();

    expect(byId(renderer, "cloud-backup-off-unbacked")).toBeUndefined();
    expect(text(need(renderer, "cloud-backup-off-ack"))).toBe(
      "I understand my {provider} backup will be deleted.",
    );
  });

  it("云端读写失败 ⇒ 就地报「备份仍开着」、不离开，可重试", async () => {
    state.disable.mockResolvedValue({ ok: false, reason: "cloudUnreachable" });
    const renderer = await render();

    act(() => need(renderer, "cloud-backup-off-ack").props.onPress());
    await act(async () => need(renderer, "cloud-backup-off-confirm").props.onPress());

    expect(text(need(renderer, "cloud-backup-off-error"))).toContain("Your backup is still on.");
    expect(state.back).not.toHaveBeenCalled();
  });

  it("云端不可用 ⇒ 给对应引导", async () => {
    state.disable.mockResolvedValue({
      ok: false,
      reason: "cloudUnavailable",
      unavailable: "noAccount",
    });
    const renderer = await render();

    act(() => need(renderer, "cloud-backup-off-ack").props.onPress());
    await act(async () => need(renderer, "cloud-backup-off-confirm").props.onPress());

    expect(text(need(renderer, "cloud-backup-off-error"))).toContain("Sign in to iCloud");
  });
});
