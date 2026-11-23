// 前台待签送达的直弹接线（ADR-0207 §2 · ADR-0250 §5）：新请求直接交 decide（弹原生窗）、每条只弹一次；用户开着任何
// sheet 时不抢占（全部关闭后再来）。decide 本身（原生窗 / 上报）另有 useDecideSignRequest 的测试。
import { act } from "react";
import { createRoot } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PhoneSignRequest } from "@sigla/users";
import { TestUserRuntimeProvider } from "@sigla/users/testing";

import {
  nativeSheetFake,
  publishSheetPresence,
  withdrawSheetPresence,
} from "../../../../ui/testing";
import { PhoneSignRuntime } from "./PhoneSignRuntime";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    items: [] as unknown[],
    userId: "u-1",
    listeners,
    publish: () => listeners.forEach((listener) => listener()),
    decide: vi.fn((_request: PhoneSignRequest) => Promise.resolve("approved")),
  };
});

vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => undefined },
  Platform: { OS: "ios" },
  View: "View",
  Text: "Text",
  ScrollView: "ScrollView",
  Pressable: "Pressable",
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (d: string | { id: string; message?: string }) =>
      typeof d === "string" ? d : (d.message ?? d.id),
  }),
}));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock("../../../../platform/navigation/appForeground", () => ({ useIsAppActive: () => true }));
vi.mock("../../../../platform/users/userSessionAccess", () => ({
  userSessionMetadataOf: () => ({ apiOrigin: "https://api", userId: mocks.userId, revision: 1 }),
  // 不开实时通道：凭据读不到即不连。
  readUserSessionCredential: () => Promise.resolve({ kind: "missing" }),
}));
vi.mock("./useSignRequests", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    signRequestsQueryKey: () => ["phone-sign-requests"],
    usePendingSignRequests: () => ({
      data: useSyncExternalStore(
        (listener) => {
          mocks.listeners.add(listener);
          return () => mocks.listeners.delete(listener);
        },
        () => mocks.items,
      ),
    }),
  };
});
vi.mock("./useDecideSignRequest", () => ({
  useDecideSignRequest: () => ({ decide: mocks.decide }),
}));
vi.mock("../../../../ui", async () => ({
  ...(await vi.importActual("../../../../ui/infra/sheet-presence/sheetPresence")),
}));

function request(id: string): PhoneSignRequest {
  return { requestId: id, status: "pending" } as PhoneSignRequest;
}

const roots: ReturnType<typeof createRoot>[] = [];
function render() {
  const root = createRoot();
  // 真 `useUserSession` 读假资料会话（idle）；元数据由上面的 `userSessionMetadataOf` 替身给。
  act(() =>
    root.render(
      <TestUserRuntimeProvider>
        <PhoneSignRuntime />
      </TestUserRuntimeProvider>,
    ),
  );
  roots.push(root);
  return root;
}
const flush = () => act(async () => Promise.resolve());
const push = (items: unknown[]) =>
  act(() => {
    mocks.items = items;
    mocks.publish();
  });

beforeEach(() => {
  mocks.items = [];
  mocks.userId = "u-1";
  mocks.decide.mockClear();
});
afterEach(() => {
  act(() => roots.splice(0).forEach((root) => root.unmount()));
  nativeSheetFake.reset();
});

describe("PhoneSignRuntime 直弹原生签名窗", () => {
  it("新到的待签直接交 decide；先到的签完后，后到的才接着弹", async () => {
    render();
    push([request("a")]);
    await flush();
    expect(mocks.decide).toHaveBeenCalledTimes(1);
    expect(mocks.decide.mock.calls[0]?.[0]).toMatchObject({ requestId: "a" });

    push([request("a"), request("b")]);
    await flush();
    expect(mocks.decide).toHaveBeenCalledTimes(2);
    expect(mocks.decide.mock.calls[1]?.[0]).toMatchObject({ requestId: "b" });
  });

  it("用户正开着别的 sheet：不抢占，它关闭后再弹", async () => {
    const release = vi.fn();
    publishSheetPresence("other-feature", {
      active: true,
      covering: false,
      parentId: null,
      release,
    });
    render();
    push([request("e")]);
    await flush();
    expect(release).not.toHaveBeenCalled();
    expect(mocks.decide).not.toHaveBeenCalled();

    act(() => withdrawSheetPresence("other-feature"));
    await flush();
    expect(mocks.decide).toHaveBeenCalledTimes(1);
  });

  it("每条只主动弹一次：同一条再次出现在列表里不再弹", async () => {
    render();
    push([request("c")]);
    await flush();
    push([request("c")]);
    await flush();
    expect(mocks.decide).toHaveBeenCalledTimes(1);
  });
});
