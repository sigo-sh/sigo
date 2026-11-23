// 导出私钥 / 助记词（ADR-0213，SIGLA-1775）：锁定态头图 → 解锁 → 私钥单块 + 复制（原生凭会话 id 复制，私钥不进 JS）/
// 助记词网格无复制；复制失败按会话失效退回锁定态；解锁失败在按钮上方报错。
import { act, createElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ExportSecretScreen } from "./ExportSecretScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const state = vi.hoisted(() => ({
  params: {} as { vaultId?: string; address?: string },
  beginKeyExportSession: vi.fn<(address: string) => Promise<unknown>>(),
  beginBackupSession: vi.fn<(vaultId: string) => Promise<unknown>>(),
  copyExportedPrivateKey: vi.fn<(sessionId: string) => Promise<void>>(),
  endBackupSession: vi.fn<(sessionId: string) => Promise<void>>(),
}));

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => state.params,
  useRouter: () => ({ back: vi.fn() }),
}));
vi.mock("@lingui/react", () => {
  const translate = (descriptor: string | { id: string; message?: string }) =>
    typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id);
  return { Trans: "Trans", useLingui: () => ({ _: translate, i18n: { _: translate } }) };
});
vi.mock("../../../modules/sigla-key-vault/src", () => ({
  PRIVATE_KEY_DISPLAY_HEIGHT: 44,
  PrivateKeyDisplayView: "PrivateKeyDisplayView",
}));
vi.mock("./ManualBackupFlow", () => ({ SecretGrid: "SecretGrid" }));
vi.mock("../../platform/key-vault/localWallets", () => ({
  beginKeyExportSession: state.beginKeyExportSession,
  beginBackupSession: state.beginBackupSession,
  copyExportedPrivateKey: state.copyExportedPrivateKey,
  endBackupSession: state.endBackupSession,
}));
vi.mock("../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ foreground: "foreground", text3: "text3", mutedForeground: "muted" }),
}));
vi.mock("../../ui", async () => ({
  ...(await vi.importActual("../../ui/patterns/bottom-action-bar/BottomActionBar")),
  ...(await vi.importActual("../../ui/primitives/icon-hero/IconHero")),
  ...(await vi.importActual("../../ui/primitives/field-error/FieldError")),
  Divider: "Divider",
  Button: "Button",
  FormScrollView: "FormScrollView",
  Header: "Header",
  Icon: "Icon",
  Screen: "Screen",
}));

const SESSION = { sessionId: "session-1", wordCount: 16 };

function render() {
  const root = createRoot();
  act(() => root.render(createElement(ExportSecretScreen)));
  return root;
}

function byTestId(root: ReturnType<typeof createRoot>, testID: string): TestInstance[] {
  return root.container.queryAll((node) => node.props.testID === testID);
}

async function press(node: TestInstance) {
  await act(async () => {
    (node.props.onPress as () => void)();
    await Promise.resolve();
  });
}

function textOf(node: TestInstance): string {
  return node.children.map((child) => (typeof child === "string" ? child : textOf(child))).join("");
}

beforeEach(() => {
  vi.clearAllMocks();
  state.endBackupSession.mockResolvedValue(undefined);
});

describe("ExportSecretScreen · 私钥", () => {
  beforeEach(() => {
    state.params = { address: "0xabc" };
    state.beginKeyExportSession.mockResolvedValue(SESSION);
  });

  it("锁定态只有头图与解锁按钮，没有秘密 view", () => {
    const root = render();
    expect(byTestId(root, "export-intro")).toHaveLength(1);
    expect(byTestId(root, "export-secret")).toHaveLength(0);
    expect(byTestId(root, "export-unlock")).toHaveLength(1);
  });

  it("解锁后展示原生私钥 view，复制凭会话 id 交给原生并切成 Copied", async () => {
    state.copyExportedPrivateKey.mockResolvedValue(undefined);
    const root = render();
    await press(byTestId(root, "export-unlock")[0]!);
    expect(state.beginKeyExportSession).toHaveBeenCalledWith("0xabc");

    const secret = byTestId(root, "export-secret")[0]!;
    expect(secret.type).toBe("PrivateKeyDisplayView");
    expect(secret.props.sessionId).toBe("session-1");

    const copy = byTestId(root, "export-copy")[0]!;
    expect(copy.props.accessibilityLabel).toBe("Copy private key");
    await press(copy);
    expect(state.copyExportedPrivateKey).toHaveBeenCalledWith("session-1");
    expect(byTestId(root, "export-copy")[0]!.props.accessibilityLabel).toBe("Copied");
  });

  it("复制失败（会话失效）退回锁定态并提示已重新隐藏", async () => {
    state.copyExportedPrivateKey.mockRejectedValue(new Error("ERR_VAULT_INPUT_NOT_FOUND"));
    const root = render();
    await press(byTestId(root, "export-unlock")[0]!);
    await press(byTestId(root, "export-copy")[0]!);
    expect(byTestId(root, "export-secret")).toHaveLength(0);
    expect(textOf(byTestId(root, "export-session-expired")[0]!)).toBe(
      "It was hidden again for your security.",
    );
  });

  it("解锁失败在按钮上方报错，仍停在锁定态", async () => {
    state.beginKeyExportSession.mockRejectedValue(new Error("boom"));
    const root = render();
    await press(byTestId(root, "export-unlock")[0]!);
    expect(byTestId(root, "export-unlock-error")).toHaveLength(1);
    expect(byTestId(root, "export-intro")).toHaveLength(1);
  });
});

describe("ExportSecretScreen · 助记词", () => {
  it("解锁后展示助记词网格，没有复制入口", async () => {
    state.params = { vaultId: "vault-1" };
    state.beginBackupSession.mockResolvedValue({ sessionId: "session-2", wordCount: 12 });
    const root = render();
    await press(byTestId(root, "export-unlock")[0]!);
    expect(state.beginBackupSession).toHaveBeenCalledWith("vault-1");
    expect(byTestId(root, "export-secret")[0]!.type).toBe("SecretGrid");
    expect(byTestId(root, "export-copy")).toHaveLength(0);
  });
});
