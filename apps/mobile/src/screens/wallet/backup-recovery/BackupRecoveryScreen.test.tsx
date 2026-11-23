// Backup & recovery 中枢（SIGLA-1548 / ADR-0183）：整体备份状态、App 级云备份开关、逐粒助记词 / 逐把导入私钥条目与风险标、
// 底部重置钱包、进屏核对云端清单。备份判据与账户数口径见 `backupOverview.test`。
import { act } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SavedAccount } from "@sigla/account";
import type { Address } from "@sigla/shared-kernel";
import type { ImportedKeyWallet, LocalWallet, SeedWallet } from "@sigla/wallet";

import { BackupRecoveryScreen } from "./BackupRecoveryScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as Address;
const PHRASE_A = addr(0x1000);
const PHRASE_B = addr(0x2000);
const KEY = addr(0x3000);

const state = vi.hoisted(() => ({
  accounts: [] as SavedAccount[],
  wallets: undefined as readonly LocalWallet[] | undefined,
  cloudBackup: { enabled: false, passwordVerifiedAt: undefined } as
    { enabled: boolean; passwordVerifiedAt: number | undefined } | undefined,
  push: vi.fn(),
  back: vi.fn(),
  reconcile: vi.fn(() => Promise.resolve([])),
}));

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("expo-router", () => ({ useRouter: () => ({ push: state.push, back: state.back }) }));
vi.mock("@lingui/react", () => {
  const translate = (descriptor: string | { id: string; message?: string }) =>
    typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id);
  return {
    useLingui: () => ({ _: translate, i18n: { _: translate, date: () => "Oct 2, 2026" } }),
    Trans: ({ message, id }: { message?: string; id: string }) => message ?? id,
  };
});
vi.mock("../../../platform/auth/useActiveSavedAccount", () => ({
  useSavedAccounts: () => ({ accounts: state.accounts, activeAddress: undefined }),
}));
vi.mock("../../../platform/key-vault/localWallets", () => ({
  useLocalWallets: () => state.wallets,
  useCloudBackupSettings: () => state.cloudBackup,
  reconcileCloudBackups: state.reconcile,
}));
vi.mock("../../../platform/key-vault/cloudBackupQueries", () => ({
  cloudProviderLabel: () => "iCloud",
  useCloudProviderLabel: () => "iCloud",
  useCloudBackupAvailability: () => ({ data: { available: true, provider: "icloud" } }),
}));
vi.mock("../../settings/account/useAccountDisplayName", () => ({
  useAccountDisplayName: () => (account: SavedAccount) => account.nickname ?? "Account",
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "text3", long: "long", warning: "warning" }),
}));
vi.mock("../../../ui", async () => ({
  Icon: "Ionicons",
  Screen: "Screen",
  ...(await vi.importActual("../../../ui/primitives/field-error/FieldError")),
  ...(await vi.importActual("../../../ui/patterns/loading-panel/LoadingPanel")),
  Spinner: "Spinner",
  Button: "Button",
  Card: "Card",
  Header: "Header",
  SettingsGroup: "SettingsGroup",
  SettingsRow: "SettingsRow",
  Toggle: "Toggle",
}));

function saved(address: Address, source: SavedAccount["source"], hidden = false): SavedAccount {
  return { address, source, nickname: undefined, addedAt: 1, lastUsedAt: 1, hidden };
}

const derived = (n: number, vault: Address, index: number, hidden = false) =>
  saved(addr(n), { kind: "localSeed", vaultId: vault, index }, hidden);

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

const keyWallet = (backup: ImportedKeyWallet["backup"]): ImportedKeyWallet => ({
  kind: "importedKey",
  vaultId: KEY,
  backup,
  backupUpdatedAt: undefined,
  createdAt: 0x9000,
});

async function render() {
  const renderer = createRoot();
  await act(async () => renderer.render(<BackupRecoveryScreen />));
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

/** 开关挂在设置行的 `control` 上（行是宿主元素，control 不进树）。 */
const cloudToggle = (renderer: Renderer) =>
  need(renderer, "backup-recovery-cloud").props.control as {
    props: { on: boolean; disabled: boolean; onChange: (next: boolean) => void };
  };

const text = (node: TestInstance): string =>
  node.children.map((child) => (typeof child === "string" ? child : text(child))).join("");

beforeEach(() => {
  vi.clearAllMocks();
  state.accounts = [
    derived(0x11, PHRASE_A, 0),
    derived(0x12, PHRASE_A, 1, true),
    derived(0x21, PHRASE_B, 0),
    saved(KEY, { kind: "importedKey", vaultId: KEY }),
  ];
  state.cloudBackup = { enabled: false, passwordVerifiedAt: undefined };
  state.wallets = [
    seedWallet(PHRASE_A, "Savings", "fullyBacked"),
    seedWallet(PHRASE_B, "Trading", "unbacked"),
    keyWallet("unbacked"),
  ];
});

describe("BackupRecoveryScreen", () => {
  it("有未备份条目：状态卡标风险，逐粒助记词与导入私钥列出，未备份的那行带风险点", async () => {
    const renderer = await render();

    expect(text(need(renderer, "backup-recovery-status-title"))).toBe("Not backed up");
    const phraseA = need(renderer, `backup-recovery-phrase-${PHRASE_A}`);
    const phraseB = need(renderer, `backup-recovery-phrase-${PHRASE_B}`);
    expect(phraseA.props.label).toBe("Savings");
    expect(phraseB.props.label).toBe("Trading");
    expect(phraseA.props.trailingDot).toBe(false);
    expect(phraseB.props.trailingDot).toBe(true);
    expect(phraseA.props.chevron).toBe(true);
    // 助记词 A 的账户数含隐藏账户
    expect(phraseA.props.sub.props.count).toBe(2);
    expect(need(renderer, `backup-recovery-key-${KEY}`).props.trailingDot).toBe(true);
  });

  it("点助记词进助记词详情；点导入私钥进它的账户详情（备份 / 导出 / 移除留在那里）", async () => {
    const renderer = await render();

    act(() => need(renderer, `backup-recovery-phrase-${PHRASE_B}`).props.onPress());
    expect(state.push).toHaveBeenLastCalledWith({
      pathname: "/wallet/recovery-phrase",
      params: { vaultId: PHRASE_B },
    });
    act(() => need(renderer, `backup-recovery-key-${KEY}`).props.onPress());
    expect(state.push).toHaveBeenLastCalledWith({
      pathname: "/account-detail",
      params: { address: KEY },
    });
  });

  it("云备份开关关着：开关行关、拨开进打开流程；有风险时状态卡也给「Turn on iCloud backup」", async () => {
    const renderer = await render();

    const toggle = cloudToggle(renderer);
    expect(toggle.props.on).toBe(false);
    expect(toggle.props.disabled).toBeFalsy();
    act(() => toggle.props.onChange(true));
    expect(state.push).toHaveBeenLastCalledWith("/wallet/cloud-backup");
    act(() => need(renderer, "backup-recovery-turn-on").props.onPress());
    expect(state.push).toHaveBeenLastCalledWith("/wallet/cloud-backup");
  });

  it("开关开着：开关行开、可拨；拨到关进关闭流程（先看影响清单再确认），状态卡「Backed up to iCloud」、不再给打开按钮", async () => {
    state.cloudBackup = { enabled: true, passwordVerifiedAt: 1 };
    state.wallets = [seedWallet(PHRASE_A, "Savings", "cloudBacked")];
    state.accounts = [derived(0x11, PHRASE_A, 0)];
    const renderer = await render();

    // 文案 mock 不插值：占位符原样即说明走的是「已备份到云」那一句
    expect(text(need(renderer, "backup-recovery-status-title"))).toBe("Backed up to {provider}");
    expect(cloudToggle(renderer).props.on).toBe(true);
    expect(cloudToggle(renderer).props.disabled).toBeFalsy();
    act(() => cloudToggle(renderer).props.onChange(false));
    expect(state.push).toHaveBeenLastCalledWith("/wallet/cloud-backup-off");
    expect(byId(renderer, "backup-recovery-turn-on")).toBeUndefined();
  });

  it("全部手抄已备份、开关关着 ⇒ Backed up，不出状态卡打开按钮（开关行仍在）", async () => {
    state.wallets = [seedWallet(PHRASE_A, "Savings", "manualVerified")];
    state.accounts = [derived(0x11, PHRASE_A, 0)];
    const renderer = await render();

    expect(text(need(renderer, "backup-recovery-status-title"))).toBe("Backed up");
    expect(byId(renderer, "backup-recovery-turn-on")).toBeUndefined();
    expect(cloudToggle(renderer).props.on).toBe(false);
  });

  it("底部重置钱包进重置清单；进屏核对一次云端清单", async () => {
    const renderer = await render();

    expect(state.reconcile).toHaveBeenCalledTimes(1);
    act(() => need(renderer, "backup-recovery-reset").props.onPress());
    expect(state.push).toHaveBeenLastCalledWith("/wallet/reset");
  });

  it("钱包元数据未读回 ⇒ 只转圈，不猜安全与否", async () => {
    state.wallets = undefined;
    const renderer = await render();

    expect(byId(renderer, "backup-recovery-status")).toBeUndefined();
    expect(
      renderer.container.queryAll((element) => element.type === "ActivityIndicator"),
    ).toHaveLength(1);
  });
  describe("备份密码（SIGLA-1552）", () => {
    const DAY = 24 * 60 * 60 * 1000;
    const onWith = (passwordVerifiedAt: number | undefined) => {
      state.cloudBackup = { enabled: true, passwordVerifiedAt };
      state.wallets = [seedWallet(PHRASE_A, "Savings", "cloudBacked")];
      state.accounts = [derived(0x11, PHRASE_A, 0)];
    };
    const dotOf = (row: TestInstance) => row.props.trailingDot === true;

    it("开关关着：没有验证 / 修改密码两行", async () => {
      const renderer = await render();

      expect(byId(renderer, "backup-recovery-verify-password")).toBeUndefined();
      expect(byId(renderer, "backup-recovery-change-password")).toBeUndefined();
    });

    it("开着、上次验证不满 90 天：验证行不亮点，副行给上次验证日期；两行各进各的流程", async () => {
      onWith(Date.now() - 89 * DAY);
      const renderer = await render();

      const verify = need(renderer, "backup-recovery-verify-password");
      expect(dotOf(verify)).toBe(false);
      expect(verify.props.sub).toBe("Last verified {date}");
      act(() => verify.props.onPress());
      expect(state.push).toHaveBeenLastCalledWith("/wallet/verify-backup-password");
      act(() => need(renderer, "backup-recovery-change-password").props.onPress());
      expect(state.push).toHaveBeenLastCalledWith("/wallet/change-backup-password");
    });

    it("满 90 天没验证：验证行亮提醒点、副行改提示去验证（不弹窗）", async () => {
      onWith(Date.now() - 90 * DAY - 1000);
      const renderer = await render();

      const verify = need(renderer, "backup-recovery-verify-password");
      expect(dotOf(verify)).toBe(true);
      expect(verify.props.sub).toBe("Make sure you can still restore");
      expect(dotOf(need(renderer, "backup-recovery-change-password"))).toBe(false);
    });

    it("开着却从没记过验证时间 ⇒ 亮点", async () => {
      onWith(undefined);
      const renderer = await render();

      expect(dotOf(need(renderer, "backup-recovery-verify-password"))).toBe(true);
    });
  });
});
