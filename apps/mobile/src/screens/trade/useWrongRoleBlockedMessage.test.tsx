// WrongRole 门文案：多签用户走专属句（SIGLA-1391），其余角色 / 无 Provider 保持原「切主钱包」。
import { act } from "react";
import { createRoot } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import type { AccountContextValue, SessionState } from "@sigla/account";
import { asAddress } from "@sigla/shared-kernel";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    i18n: { _: (descriptor: { message?: string; id?: string }) => descriptor.message ?? "" },
  }),
}));

const { AccountSessionProvider } = await import("@sigla/account");
const { useWrongRoleBlockedMessage } = await import("./useWrongRoleBlockedMessage");

const MASTER = asAddress(`0x${"1".repeat(40)}`);

function messageFor(state: SessionState | null): string {
  let message = "";
  function Probe() {
    message = useWrongRoleBlockedMessage();
    return null;
  }
  const tree =
    state === null ? (
      <Probe />
    ) : (
      <AccountSessionProvider value={{ state } as AccountContextValue}>
        <Probe />
      </AccountSessionProvider>
    );
  const renderer = createRoot();
  act(() => renderer.render(tree));
  return message;
}

describe("useWrongRoleBlockedMessage", () => {
  it("multiSig → 多签专属句", () => {
    expect(messageFor({ kind: "WrongRole", address: MASTER, role: "multiSig" })).toContain(
      "multi-sig",
    );
  });

  it.each([
    ["agent role", { kind: "WrongRole", address: MASTER, role: "agent" } as SessionState],
    ["无 Provider", null],
  ])("%s → 原「切主钱包」文案", (_label, state) => {
    expect(messageFor(state)).toBe("Switch to your primary wallet before placing an order");
  });
});
