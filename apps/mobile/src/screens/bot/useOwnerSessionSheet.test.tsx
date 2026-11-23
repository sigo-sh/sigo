// Bot 表单 sheet 的所有者会话守卫（ADR-0233，SIGLA-1916）：同一会话重渲不动在场表单；会话一变（含同钱包重新登录的
// revision +1）即按取消结算，旧会话的草稿不再提交。
import { act, useEffect, type ReactNode } from "react";
import { createRoot } from "test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { UserSessionMetadata } from "../../platform/users/userSessionAccess";
import { Sheet, type SheetOutcome, type SubjectSheet } from "../../ui";
import { nativeSheetFake } from "../../ui/testing";
import { useOwnerSessionSheet } from "./useOwnerSessionSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => undefined },
  Platform: { OS: "ios" },
  Text: "Text",
  View: "View",
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({ _: (d: string | { id: string }) => (typeof d === "string" ? d : d.id) }),
}));
vi.mock("../../platform/feedback/feedback", () => ({
  notify: vi.fn(),
  connectFeedbackSheetGate: () => undefined,
}));
vi.mock("../../platform/theme/ThemeScope", () => ({
  ThemeScope: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ background: "#ffffff" }),
}));
vi.mock("../../ui", async () => ({
  ...(await vi.importActual("../../ui/infra/sheet/Sheet")),
  ...(await vi.importActual("../../ui/infra/sheet/useSheet")),
}));

function session(revision: number): UserSessionMetadata {
  return {
    status: "ready",
    apiOrigin: "https://api.testnet.sigla.pro",
    walletAddress: "0xabc",
    userId: "u1",
    sessionPresent: true,
    signedOutReason: null,
    revision,
    walletEpoch: 0,
  } as UserSessionMetadata;
}

let handle: SubjectSheet<string, void> | undefined;

function Owner({ owner }: { owner: UserSessionMetadata | null }) {
  const sheet = useOwnerSessionSheet<string>(owner);
  useEffect(() => {
    handle = sheet;
  });
  return (
    <Sheet controller={sheet.controller} testID="owner-form">
      {sheet.subject}
    </Sheet>
  );
}

const roots: ReturnType<typeof createRoot>[] = [];
afterEach(() => {
  act(() => roots.splice(0).forEach((root) => root.unmount()));
  nativeSheetFake.reset();
});

async function presentWith(owner: UserSessionMetadata) {
  const renderer = createRoot();
  roots.push(renderer);
  act(() => renderer.render(<Owner owner={owner} />));
  const record: { outcome?: SheetOutcome<void> } = {};
  void handle!.present("draft").then((outcome) => (record.outcome = outcome));
  await act(async () => Promise.resolve());
  return { renderer, record };
}

describe("useOwnerSessionSheet", () => {
  it("同一会话重渲 ⇒ 表单留场", async () => {
    const { renderer, record } = await presentWith(session(1));
    act(() => renderer.render(<Owner owner={session(1)} />));
    await act(async () => Promise.resolve());
    expect(nativeSheetFake.sheet("owner-form").mounted).toBe(true);
    expect(record.outcome).toBeUndefined();
  });

  it.each([
    ["同钱包重新登录（revision 变）", session(2)],
    ["退出", null],
  ])("%s ⇒ 按取消收起", async (_label, next) => {
    const { renderer, record } = await presentWith(session(1));
    act(() => renderer.render(<Owner owner={next} />));
    await act(async () => Promise.resolve());
    await act(async () => Promise.resolve());
    expect(record.outcome).toEqual({ status: "cancelled" });
    expect(nativeSheetFake.sheet("owner-form").mounted).toBe(false);
  });
});
