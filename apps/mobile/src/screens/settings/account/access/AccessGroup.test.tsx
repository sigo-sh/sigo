// Access 组（SIGLA-2075）：Owner 行只展示不能撤；key 行点按 → 确认 → 交给撤销用例；
// 撤销路由的分派规则在 `@sigla/account` 的 access.test，这里只验展示、可撤性与反馈。
import { act, createElement, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { UserRejectedRequestError } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TestAccountProvider } from "@sigla/account/testing";
import { asAddress } from "@sigla/shared-kernel";
import { TestUserRuntimeProvider } from "@sigla/users/testing";

import { AccessGroup } from "./AccessGroup";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const addr = (byte: string) => `0x${byte.repeat(20)}`;
const wallet = (over: Record<string, unknown>) => ({
  name: "key",
  address: addr("01"),
  validUntil: null,
  expired: false,
  owner: { kind: "external" },
  ...over,
});

const BOT = {
  wallet: wallet({
    name: "sigla-bot",
    address: addr("02"),
    validUntil: Date.parse("2027-02-04T00:00:00Z"),
    owner: { kind: "siglaBot" },
  }),
  revocation: "botDelegation",
};
const COMPUTER = {
  wallet: wallet({
    name: "sigla-abcdef",
    address: addr("03"),
    owner: {
      kind: "siglaComputer",
      session: { sessionId: "s1", label: "MacBook Pro", client: "web" },
    },
  }),
  revocation: "logOutComputer",
};
const SCRIPT = {
  wallet: wallet({
    name: "hl-script",
    address: addr("04"),
    validUntil: Date.parse("2027-03-02T00:00:00Z"),
  }),
  revocation: "revoke",
};
const UNNAMED = { wallet: wallet({ name: "", address: addr("05") }), revocation: "none" };
const EXPIRED = {
  wallet: wallet({
    name: "old",
    address: addr("06"),
    validUntil: Date.parse("2026-01-01T00:00:00Z"),
    expired: true,
  }),
  revocation: "revoke",
};

const mocks = vi.hoisted(() => ({
  botRevocable: true,
  settling: new Set<string>(),
  list: { isPending: false, isError: false, isSuccess: true, data: undefined as unknown },
  mutate: vi.fn(),
  isPending: false,
  confirm: vi.fn(),
  notify: vi.fn(),
}));

vi.mock("react-native", () => ({ View: "View", Text: "Text" }));
vi.mock("@lingui/react", () => {
  const translate = (
    descriptor: string | { id: string; message?: string; values?: Record<string, unknown> },
  ) => (typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id));
  return {
    useLingui: () => ({
      _: translate,
      i18n: { _: translate, date: (value: Date) => value.toISOString().slice(0, 10) },
    }),
    Trans: ({ children }: { children: ReactNode }) => children,
  };
});
vi.mock("../../../../platform/users/userSessionAccess", () => ({
  userSessionMetadataOf: () => ({ userId: "u1" }),
}));
vi.mock("../../../../platform/feedback/feedback", () => ({ notify: mocks.notify }));
vi.mock("./useAccountAccess", () => ({
  useAccountAccess: () => ({
    list: { ...mocks.list, refetch: vi.fn() },
    revoke: { mutate: mocks.mutate, isPending: mocks.isPending },
    isSettling: (target: { address: string }) => mocks.settling.has(target.address),
    botRevocable: mocks.botRevocable,
  }),
}));
vi.mock("../../../../ui", () => ({
  SettingsGroup: (props: { caption?: string; footer?: string; children: ReactNode }) =>
    createElement("SettingsGroup", props, props.children),
  SettingsRow: (props: Record<string, unknown>) => createElement("SettingsRow", props),
  LoadingPanel: "LoadingPanel",
  StatePanel: "StatePanel",
  useConfirmDestructive: () => mocks.confirm,
}));

function setKeys(keys: unknown[]) {
  mocks.list.data = { ownerAgent: null, keys };
}

async function render(): Promise<TestInstance> {
  const renderer = createRoot();
  // 真 `useAccountContext` / `useUserSession`：本机 agent = addr("aa")（Ready 会话），资料会话 idle。
  await act(async () =>
    renderer.render(
      <TestAccountProvider agent={asAddress(addr("aa"))}>
        <TestUserRuntimeProvider>
          <AccessGroup wallet={addr("ff")} />
        </TestUserRuntimeProvider>
      </TestAccountProvider>,
    ),
  );
  return renderer.container;
}

const row = (container: TestInstance, testID: string) =>
  container.queryAll((e) => e.props.testID === testID)[0];

describe("AccessGroup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.botRevocable = true;
    mocks.settling = new Set();
    mocks.isPending = false;
    mocks.list = { isPending: false, isError: false, isSuccess: true, data: undefined };
    setKeys([BOT, COMPUTER, SCRIPT]);
  });

  it("Owner 行（This iPhone · Owner）只展示：没有 onPress、没有 chevron", async () => {
    const owner = row(await render(), "access-owner");
    expect(owner?.props.label).toBe("This iPhone");
    expect(owner?.props.value).toBe("Owner");
    expect(owner?.props.onPress).toBeUndefined();
    expect(owner?.props.chevron).toBeUndefined();
  });

  it("每把链上 key 一行，行数 = keys 条数（对账链上 extraAgents）", async () => {
    const container = await render();
    const rows = container.queryAll((e) => String(e.props.testID ?? "").startsWith("access-key-"));
    expect(rows.map((r) => r.props.testID)).toEqual(
      [BOT, COMPUTER, SCRIPT].map((item) => `access-key-${item.wallet.address}`),
    );
  });

  it("展示：Bot 到期日 · 电脑用会话名 · 外部 API wallet 带到期日", async () => {
    const container = await render();
    const bot = row(container, `access-key-${BOT.wallet.address}`);
    expect(bot?.props.label).toBe("Sigla Bot");
    expect(bot?.props.sub).toBe("Trading key · can’t withdraw");
    expect(String(bot?.props.value)).toMatch(/^Until /);
    const computer = row(container, `access-key-${COMPUTER.wallet.address}`);
    expect(computer?.props.label).toBe("MacBook Pro");
    expect(computer?.props.sub).toBe("Sigla on the web · trading key");
    const script = row(container, `access-key-${SCRIPT.wallet.address}`);
    expect(script?.props.label).toBe("hl-script");
    expect(String(script?.props.sub)).toMatch(/^API wallet · expires /);
  });

  it("已过期的行标 Expired，仍可撤（腾名额）", async () => {
    setKeys([EXPIRED]);
    const expired = row(await render(), `access-key-${EXPIRED.wallet.address}`);
    expect(expired?.props.value).toBe("Expired");
    expect(String(expired?.props.sub)).toContain("Expired ");
    expect(expired?.props.onPress).toBeTypeOf("function");
  });

  it("点行先确认，确认后才把这把 key 交给撤销用例", async () => {
    const container = await render();
    await act(async () => {
      (row(container, `access-key-${SCRIPT.wallet.address}`)?.props.onPress as () => void)();
    });
    expect(mocks.mutate).not.toHaveBeenCalled();
    expect(mocks.confirm).toHaveBeenCalledOnce();
    const request = mocks.confirm.mock.calls[0]?.[0] as {
      confirmLabel: string;
      onConfirm: () => void;
    };
    expect(request.confirmLabel).toBe("Revoke");
    request.onConfirm();
    expect(mocks.mutate).toHaveBeenCalledWith(SCRIPT, expect.any(Object));
  });

  it("Bot / 电脑的确认文案各说各的", async () => {
    const container = await render();
    await act(async () => {
      (row(container, `access-key-${BOT.wallet.address}`)?.props.onPress as () => void)();
    });
    await act(async () => {
      (row(container, `access-key-${COMPUTER.wallet.address}`)?.props.onPress as () => void)();
    });
    const messages = mocks.confirm.mock.calls.map(
      (call) => (call[0] as { message: string }).message,
    );
    expect(messages[0]).toContain("Your bots stop trading");
    expect(messages[1]).toContain("is logged out and can no longer trade");
  });

  it("撤销结果反馈：成功 toast；用户在 Face ID 上取消 ⇒ 静默；其余失败 toast", async () => {
    const container = await render();
    await act(async () => {
      (row(container, `access-key-${SCRIPT.wallet.address}`)?.props.onPress as () => void)();
    });
    (mocks.confirm.mock.calls[0]?.[0] as { onConfirm: () => void }).onConfirm();
    const options = mocks.mutate.mock.calls[0]?.[1] as {
      onSuccess: () => void;
      onError: (error: Error) => void;
    };
    options.onSuccess();
    expect(mocks.notify).toHaveBeenLastCalledWith("Key revoked.", "success");
    mocks.notify.mockClear();
    // 真 `classifyWalletError`：viem 的用户拒签错误 ⇒ userRejected。
    options.onError(new UserRejectedRequestError(new Error("rejected")));
    expect(mocks.notify).not.toHaveBeenCalled();
    options.onError(new Error("Hyperliquid said no"));
    expect(mocks.notify).toHaveBeenCalledWith("Hyperliquid said no", "error");
  });

  it("unnamed key 列出但不可撤（无 chevron / onPress）", async () => {
    setKeys([UNNAMED]);
    const unnamed = row(await render(), `access-key-${UNNAMED.wallet.address}`);
    expect(unnamed?.props.label).toBe("Unnamed");
    expect(unnamed?.props.onPress).toBeUndefined();
    expect(unnamed?.props.chevron).toBe(false);
  });

  it("撤销已提交、链上还没摘掉 ⇒ 标「Revoking…」且不可再点", async () => {
    mocks.settling = new Set([COMPUTER.wallet.address]);
    const computer = row(await render(), `access-key-${COMPUTER.wallet.address}`);
    expect(computer?.props.value).toBe("Revoking…");
    expect(computer?.props.onPress).toBeUndefined();
  });

  it("没有 Bot 所有者会话 ⇒ Bot 行不可撤，其余照常", async () => {
    mocks.botRevocable = false;
    const container = await render();
    expect(row(container, `access-key-${BOT.wallet.address}`)?.props.onPress).toBeUndefined();
    expect(row(container, `access-key-${SCRIPT.wallet.address}`)?.props.onPress).toBeTypeOf(
      "function",
    );
  });

  it("读失败给重试面板，不画空列表", async () => {
    mocks.list = { isPending: false, isError: true, isSuccess: false, data: undefined };
    const container = await render();
    expect(container.queryAll((e) => e.props.testID === "access-error")).toHaveLength(1);
  });
});
