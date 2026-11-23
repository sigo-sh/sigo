// Account 详情屏：Fees 入口（SIGLA-1403：首页删入口五格后，Fees 屏唯一入口迁到这里一行）+
// 「从本设备移除」入口与 `?address=` 非活跃账户视图（SIGLA-1438）+
// 照稿还原（SIGLA-1439）：昵称编辑写回已保存账户、Type / Sign-in method / Added / Last used、Account mode 入口。
// 导入私钥账户的 Backup 行：带备份状态，直达备份屏。
// 移除规则（SIGLA-1529 / ADR-0181 决策 3）：派生账户无移除入口、最后一个账户不可移除。
// 隐藏派生账户（SIGLA-1547 / ADR-0182 决策 4）：Hide account 原位确认、过隐藏闸、最后一个可见账户不可隐藏。
import { act, createElement, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AccountDetailScreen } from "./AccountDetailScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function pressByTestId(container: TestInstance, testID: string): void {
  const [match, ...rest] = container.queryAll((element) => element.props.testID === testID);
  if (match === undefined || rest.length > 0) throw new Error(`Expected one testID ${testID}`);
  (match.props.onPress as () => void)();
}

const ACTIVE = "0x0000000000000000000000000000000000000001";
const OTHER = "0x0000000000000000000000000000000000000002";
const KEY_VAULT = "0x00000000000000000000000000000000000000bb";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  back: vi.fn(),
  params: {} as { address?: string },
  accounts: [] as unknown[],
  rename: vi.fn(),
  // 入口行持有的 sheet 控制器（ADR-0233）：这里只验「点行 = present」。
  sheet: { present: vi.fn(() => Promise.resolve()), confirm: vi.fn(), cancel: vi.fn() },
  mode: "unifiedAccount" as string | undefined,
  switchTo: vi.fn<(address: string, options?: unknown) => Promise<string>>(),
  switchState: { phase: "idle" } as { phase: string; to?: string },
  gate: { kind: "open" } as { kind: string; chaseCount?: number },
  reportRejection: vi.fn(),
  hide: vi.fn<(address: string, options?: unknown) => Promise<void>>(),
  hideGate: { kind: "open" } as { kind: string; chaseCount?: number },
  notify: vi.fn(),
  copy: vi.fn(),
  wallets: undefined as
    { vaultId: string; backup: string; kind?: string; name?: string }[] | undefined,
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
  useRouter: () => ({ push: mocks.push, back: mocks.back }),
  useLocalSearchParams: () => mocks.params,
}));
vi.mock("../../../platform/auth/useActiveSavedAccount", () => ({
  useSavedAccounts: () => ({ accounts: mocks.accounts, activeAddress: ACTIVE }),
}));
vi.mock("../../../platform/auth/activeAccountStore", () => ({
  activeAccountStore: { rename: mocks.rename },
}));
vi.mock("@lingui/react", () => {
  const translate = (
    descriptor: string | { id: string; message?: string; values?: Record<string, unknown> },
  ) => (typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id));
  return {
    useLingui: () => ({ _: translate, i18n: { _: translate } }),
    Trans: ({ message, id }: { message?: string; id: string }) => message ?? id,
  };
});
vi.mock("@sigla/i18n-locales", () => ({ LOCALES: [{ lang: "en-US", name: "English" }] }));
vi.mock("../../../platform/auth/AuthGate", () => ({
  useAuthGateBranch: () => ({
    kind: "authed",
    address: "0x0000000000000000000000000000000000000001",
  }),
  useAuthedWalletIdentity: () => ({ loginMethod: "localWallet" }),
}));
vi.mock("../../../platform/auth/loginIdentity", () => ({
  deriveWalletDisplayName: (_i18n: unknown, identity: { nickname?: string }) =>
    identity.nickname ?? "Default name",
}));
// Access 组自带数据读取与撤销，行为在 access/AccessGroup.test.tsx 里验；这里只验它出现在活跃账户页。
vi.mock("./access/AccessGroup", () => ({
  AccessGroup: (props: { wallet: string }) => createElement("AccessGroup", props),
}));
vi.mock("../../../platform/feedback/feedback", () => ({ notify: mocks.notify }));

vi.mock("./preferences/useCurrentAccountTypeLabel", () => ({
  useCurrentAccountTypeLabel: () => (mocks.mode === undefined ? undefined : "Unified"),
}));
vi.mock("./preferences/AccountTypeSheet", () => ({ AccountTypeSheet: "AccountTypeSheet" }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "primary", text3: "text3" }),
}));
vi.mock("../../../ui", async () => ({
  Icon: "Ionicons",
  Screen: "Screen",
  ...(await vi.importActual("../../../ui/primitives/row/Row")),
  ...(await vi.importActual("../../../ui/patterns/callout/Callout")),
  ...(await vi.importActual("../../../ui/primitives/field-error/FieldError")),
  ...(await vi.importActual("../../../ui/patterns/loading-panel/LoadingPanel")),
  ...(await vi.importActual("../../../ui/patterns/state-panel/StatePanel")),
  Spinner: "Spinner",
  Blockie: "Blockie",
  Button: (props: Record<string, unknown>) => createElement("Button", props),
  Card: "Card",
  useCopy: () => ({ copy: mocks.copy, isCopied: () => false }),
  Header: "Header",
  useSheet: () => mocks.sheet,
  Input: (props: Record<string, unknown>) => createElement("Input", props),
  SettingsGroup: "SettingsGroup",
  SettingsRow: (props: {
    testID?: string;
    onPress?: () => void;
    label?: ReactNode;
    value?: ReactNode;
    control?: ReactNode;
  }) => createElement("SettingsRow", props, props.label, props.value, props.control),
}));
vi.mock("../../../platform/auth/accountSwitch", () => ({
  accountSwitcher: { switchTo: mocks.switchTo, hide: mocks.hide },
  useAccountSwitchState: () => mocks.switchState,
  useAccountSwitchGate: () => mocks.gate,
  useAccountHideGate: () => mocks.hideGate,
}));
vi.mock("../../../platform/key-vault/localWallets", () => ({
  useLocalWallets: () => mocks.wallets,
}));
vi.mock("../../portfolio/useReportAccountSwitchRejection", () => ({
  useReportAccountSwitchRejection: () => mocks.reportRejection,
}));
vi.mock("../../portfolio/StopChaseConfirmBody", () => ({
  StopChaseConfirmBody: (props: Record<string, unknown>) =>
    createElement("StopChaseConfirmBody", props),
}));

async function render(): Promise<TestInstance> {
  const renderer = createRoot();
  await act(async () => renderer.render(<AccountDetailScreen />));
  return renderer.container;
}

// 2026-01-02T03:04:05Z / 2026-03-04T05:06:07Z
const ADDED_AT = Date.UTC(2026, 0, 2, 3, 4, 5);
const LAST_USED_AT = Date.UTC(2026, 2, 4, 5, 6, 7);

function saved(
  address: string,
  overrides: { source?: unknown; nickname?: string; hidden?: boolean } = {},
) {
  return {
    address,
    source: overrides.source ?? { kind: "importedKey", vaultId: KEY_VAULT },
    nickname: overrides.nickname,
    addedAt: ADDED_AT,
    lastUsedAt: LAST_USED_AT,
    hidden: overrides.hidden ?? false,
  };
}

function byTestId(container: TestInstance, testID: string): TestInstance | undefined {
  return container.queryAll((element) => element.props.testID === testID)[0];
}

function textOf(node: TestInstance | undefined): string {
  if (node === undefined) return "";
  return [node, ...node.queryAll(() => true)].reduce((text, child) => {
    const own = (child.children as unknown[]).filter((c) => typeof c === "string").join("");
    return text + own;
  }, "");
}

describe("AccountDetailScreen Fees 入口（SIGLA-1403）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.params = {};
    mocks.accounts = [saved(ACTIVE), saved(OTHER)];
  });

  it("渲染 Fees 一行", async () => {
    const container = await render();
    expect(container.queryAll((e) => e.props.testID === "account-detail-fees-row")).toHaveLength(1);
  });

  it("点击 Fees 行跳转 /fees", async () => {
    const container = await render();
    await act(async () => {
      pressByTestId(container, "account-detail-fees-row");
    });
    expect(mocks.push).toHaveBeenCalledWith("/fees");
  });
});

describe("AccountDetailScreen 单账户页（SIGLA-2075）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.params = {};
    mocks.accounts = [saved(ACTIVE), saved(OTHER)];
  });

  it("活跃账户：Access 组出现，且带当前账户地址", async () => {
    const container = await render();
    const [access, ...rest] = container.queryAll((e) => e.type === "AccessGroup");
    expect(rest).toHaveLength(0);
    expect(access?.props.wallet).toBe(ACTIVE);
  });

  it("非活跃账户没有 Access（撤销是该账户 master 亲签的动作，只对活跃账户）", async () => {
    mocks.params = { address: OTHER };
    const container = await render();
    expect(container.queryAll((e) => e.type === "AccessGroup")).toHaveLength(0);
  });

  it("头部短地址：显示 0x…末位，点按复制完整 checksum 地址", async () => {
    const container = await render();
    const copy = byTestId(container, "account-detail-copy-address");
    expect(textOf(copy)).toContain("…");
    await act(async () => {
      pressByTestId(container, "account-detail-copy-address");
    });
    expect(mocks.copy).toHaveBeenCalledWith(expect.stringMatching(/^0x[0-9a-fA-F]{40}$/));
  });
});

describe("AccountDetailScreen 从本设备移除（SIGLA-1438）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.params = {};
    mocks.accounts = [saved(ACTIVE), saved(OTHER)];
  });

  it("活跃账户：Remove account 进带备份检查的删除屏（带钱包 vaultId）", async () => {
    const container = await render();
    await act(async () => {
      pressByTestId(container, "account-detail-remove");
    });
    expect(mocks.push).toHaveBeenCalledWith({
      pathname: "/wallet/delete",
      params: { vaultId: KEY_VAULT },
    });
  });

  it("?address= 非活跃账户：只显示它的身份 + 移除入口（无 Fees）", async () => {
    mocks.params = { address: OTHER };
    const container = await render();

    expect(container.queryAll((e) => e.props.testID === "account-detail-fees-row")).toHaveLength(0);
    await act(async () => {
      pressByTestId(container, "account-detail-remove");
    });
    expect(mocks.push).toHaveBeenCalledWith({
      pathname: "/wallet/delete",
      params: { vaultId: KEY_VAULT },
    });
  });

  it("?address= 的账户已被移除 ⇒ 退回", async () => {
    mocks.params = { address: OTHER };
    mocks.accounts = [saved(ACTIVE)];
    await render();
    expect(mocks.back).toHaveBeenCalled();
  });
});

describe("AccountDetailScreen 照稿还原（SIGLA-1439）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.params = {};
    mocks.mode = "unifiedAccount";
    mocks.accounts = [saved(ACTIVE), saved(OTHER)];
  });

  it("点名字进编辑：提交即把昵称写回该已保存账户", async () => {
    const container = await render();
    await act(async () => {
      pressByTestId(container, "account-detail-rename");
    });
    const input = byTestId(container, "account-detail-nickname-input");
    expect(input?.props.placeholder).toBe("Default name");
    await act(async () => {
      (input?.props.onChangeText as (text: string) => void)("Main");
    });
    await act(async () => {
      (byTestId(container, "account-detail-nickname-input")?.props.onSubmitEditing as () => void)();
    });

    expect(mocks.rename).toHaveBeenCalledWith(ACTIVE, "Main");
    expect(byTestId(container, "account-detail-nickname-input")).toBeUndefined();
  });

  it("已有昵称：显示昵称，编辑框以它起头；清空提交 = 交给注册表回落默认名", async () => {
    mocks.accounts = [saved(ACTIVE, { nickname: "Main" }), saved(OTHER)];
    const container = await render();
    expect(textOf(byTestId(container, "account-detail-rename"))).toContain("Main");

    await act(async () => {
      pressByTestId(container, "account-detail-rename");
    });
    const input = byTestId(container, "account-detail-nickname-input");
    expect(input?.props.value).toBe("Main");
    await act(async () => {
      (input?.props.onChangeText as (text: string) => void)("");
    });
    await act(async () => {
      (byTestId(container, "account-detail-nickname-input")?.props.onBlur as () => void)();
    });

    expect(mocks.rename).toHaveBeenCalledWith(ACTIVE, "");
  });

  it("非活跃账户同样可改昵称（写的是它自己）", async () => {
    mocks.params = { address: OTHER };
    const container = await render();
    await act(async () => {
      pressByTestId(container, "account-detail-rename");
    });
    await act(async () => {
      (
        byTestId(container, "account-detail-nickname-input")?.props.onChangeText as (
          text: string,
        ) => void
      )("Alt");
    });
    await act(async () => {
      (byTestId(container, "account-detail-nickname-input")?.props.onSubmitEditing as () => void)();
    });
    expect(mocks.rename).toHaveBeenCalledWith(OTHER, "Alt");
  });

  it("活跃账户：Account mode 显示当前模式，点按拉起现有 AccountTypeSheet；非活跃账户无此行", async () => {
    let container = await render();
    expect(textOf(byTestId(container, "account-detail-account-mode"))).toContain("Unified");
    await act(async () => {
      pressByTestId(container, "account-detail-account-mode");
    });
    expect(mocks.sheet.present).toHaveBeenCalledTimes(1);

    mocks.params = { address: OTHER };
    container = await render();
    expect(byTestId(container, "account-detail-account-mode")).toBeUndefined();
  });
});

describe("AccountDetailScreen 切换入口（SIGLA-1442）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.params = {};
    mocks.accounts = [saved(ACTIVE), saved(OTHER)];
    mocks.switchState = { phase: "idle" };
    mocks.gate = { kind: "open" };
    mocks.switchTo.mockResolvedValue(OTHER);
  });

  it("活跃账户：不再有「Switch account」行，也没有切换按钮（入口在头部身份块）", async () => {
    const container = await render();

    expect(textOf(container)).not.toContain("Switch account");
    expect(byTestId(container, "account-detail-switch")).toBeUndefined();
  });

  it("非活跃账户：「Switch to this account」经切换命令切过去", async () => {
    mocks.params = { address: OTHER };
    const container = await render();

    await act(async () => pressByTestId(container, "account-detail-switch"));
    expect(mocks.switchTo).toHaveBeenCalledWith(OTHER, { stopChaseSessions: false });
  });

  it("切换被拒 ⇒ 交给共用的失败反馈", async () => {
    mocks.params = { address: OTHER };
    const error = new Error("gate");
    mocks.switchTo.mockRejectedValue(error);
    const container = await render();

    await act(async () => pressByTestId(container, "account-detail-switch"));
    expect(mocks.reportRejection).toHaveBeenCalledWith(error);
  });

  it("有在途写动作 ⇒ 按钮置灰并说明原因", async () => {
    mocks.params = { address: OTHER };
    mocks.gate = { kind: "blocked" };
    const container = await render();

    expect(byTestId(container, "account-detail-switch")?.props.disabled).toBe(true);
    expect(byTestId(container, "account-detail-switch-blocked")).toBeDefined();
  });

  it("本机有活跃 Chase ⇒ 先原位确认，确认后带 stopChaseSessions 切换；取消什么都不动", async () => {
    mocks.params = { address: OTHER };
    mocks.gate = { kind: "confirmStopChase", chaseCount: 2 };
    const container = await render();

    await act(async () => pressByTestId(container, "account-detail-switch"));
    expect(mocks.switchTo).not.toHaveBeenCalled();
    const confirm = () =>
      container.queryAll((e) => e.type === "StopChaseConfirmBody")[0] as TestInstance;
    expect(confirm().props.chaseCount).toBe(2);

    await act(async () => (confirm().props.onCancel as () => void)());
    expect(container.queryAll((e) => e.type === "StopChaseConfirmBody")).toHaveLength(0);
    expect(mocks.switchTo).not.toHaveBeenCalled();

    await act(async () => pressByTestId(container, "account-detail-switch"));
    await act(async () => (confirm().props.onConfirm as () => void)());
    expect(mocks.switchTo).toHaveBeenCalledWith(OTHER, { stopChaseSessions: true });
  });

  it("切换进行中 ⇒ 按钮显示进行态且不可再点", async () => {
    mocks.params = { address: OTHER };
    mocks.switchState = { phase: "switching", to: OTHER };
    const container = await render();

    const button = byTestId(container, "account-detail-switch");
    expect(button?.props.disabled).toBe(true);
    expect(button?.props.children).toBe("Switching…");
  });
});

describe("AccountDetailScreen 本地钱包密钥行", () => {
  const VAULT = "0x00000000000000000000000000000000000000aa";

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.params = {};
    mocks.wallets = [{ vaultId: VAULT, backup: "manualVerified", kind: "seed", name: "Wallet 1" }];
  });

  it("助记词派生账户：Show private key 进原生展示页；备份归 Manage，详情不再有 Backup / Delete wallet 行", async () => {
    mocks.accounts = [
      saved(ACTIVE, { source: { kind: "localSeed", vaultId: VAULT, index: 1 } }),
      saved(OTHER),
    ];
    const container = await render();
    await act(async () => {
      pressByTestId(container, "account-detail-export-key");
    });
    expect(mocks.push).toHaveBeenCalledWith({
      pathname: "/wallet/export",
      params: { address: ACTIVE },
    });
    expect(byTestId(container, "account-detail-backup")).toBeUndefined();
    expect(byTestId(container, "account-detail-delete-wallet")).toBeUndefined();
  });

  it("导入私钥账户：Backup 行显示备份状态（钱包未读回时不显示状态）", async () => {
    mocks.wallets = undefined;
    mocks.accounts = [
      saved(ACTIVE, { source: { kind: "importedKey", vaultId: VAULT } }),
      saved(OTHER),
    ];
    const container = await render();
    expect(textOf(byTestId(container, "account-detail-backup"))).toBe("Backup");
    expect(byTestId(container, "account-detail-export-key")).toBeDefined();
  });
});

describe("AccountDetailScreen 移除规则（SIGLA-1529）", () => {
  const VAULT = "0x00000000000000000000000000000000000000aa";

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.params = {};
    mocks.wallets = [{ vaultId: VAULT, backup: "manualVerified", kind: "seed", name: "Wallet 1" }];
  });

  it("助记词派生账户没有移除入口（只随钱包整组删）", async () => {
    mocks.accounts = [
      saved(ACTIVE, { source: { kind: "localSeed", vaultId: VAULT, index: 1 } }),
      saved(OTHER),
    ];
    const container = await render();
    expect(byTestId(container, "account-detail-remove")).toBeUndefined();
  });

  it("导入私钥账户：移除 = 删除该钱包，进带备份检查的删除屏", async () => {
    mocks.accounts = [
      saved(ACTIVE, { source: { kind: "importedKey", vaultId: VAULT } }),
      saved(OTHER),
    ];
    const container = await render();
    expect(textOf(byTestId(container, "account-detail-remove"))).toBe("Remove account");
    await act(async () => {
      pressByTestId(container, "account-detail-remove");
    });
    expect(mocks.push).toHaveBeenCalledWith({
      pathname: "/wallet/delete",
      params: { vaultId: VAULT },
    });
  });

  it("只剩一个账户 ⇒ 移除禁用并提示先添加另一个账户（导入私钥同样）", async () => {
    mocks.accounts = [saved(ACTIVE)];
    let container = await render();
    expect(byTestId(container, "account-detail-remove")?.props.onPress).toBeUndefined();
    expect(byTestId(container, "account-detail-remove-last")).toBeDefined();
    expect(textOf(container)).toContain("Add another account first.");

    mocks.accounts = [saved(ACTIVE, { source: { kind: "importedKey", vaultId: VAULT } })];
    container = await render();
    expect(byTestId(container, "account-detail-remove")?.props.onPress).toBeUndefined();
  });

  it("有多个账户时不显示提示、入口可点", async () => {
    mocks.accounts = [saved(ACTIVE), saved(OTHER)];
    const container = await render();
    expect(byTestId(container, "account-detail-remove")?.props.onPress).toBeTypeOf("function");
    expect(byTestId(container, "account-detail-remove-last")).toBeUndefined();
  });
});

describe("AccountDetailScreen 隐藏入口（SIGLA-1547；交互细节见 HideAccountButton.test）", () => {
  const VAULT = "0x00000000000000000000000000000000000000aa";

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.params = {};
    mocks.wallets = [{ vaultId: VAULT, backup: "manualVerified", kind: "seed", name: "Wallet 1" }];
    mocks.hideGate = { kind: "open" };
    mocks.hide.mockResolvedValue(undefined);
  });

  it("派生账户（活跃 / 非活跃）有 Hide account，确认即隐藏它自己；导入私钥账户没有", async () => {
    const derived = (address: string, index: number) =>
      saved(address, { source: { kind: "localSeed", vaultId: VAULT, index } });
    mocks.accounts = [derived(ACTIVE, 0), derived(OTHER, 1)];
    mocks.params = { address: OTHER };
    let container = await render();
    expect(byTestId(container, "account-detail-hide")?.props.children).toBe("Hide account");
    await act(async () => pressByTestId(container, "account-detail-hide"));
    await act(async () => pressByTestId(container, "account-detail-hide-submit"));
    expect(mocks.hide).toHaveBeenCalledWith(OTHER, { stopChaseSessions: false });

    mocks.params = {};
    container = await render();
    expect(byTestId(container, "account-detail-hide")).toBeDefined();

    mocks.accounts = [
      saved(ACTIVE, { source: { kind: "importedKey", vaultId: VAULT } }),
      derived(OTHER, 1),
    ];
    container = await render();
    expect(byTestId(container, "account-detail-hide")).toBeUndefined();

    mocks.accounts = [saved(ACTIVE), derived(OTHER, 1)];
    container = await render();
    expect(byTestId(container, "account-detail-hide")).toBeUndefined();
  });
});
