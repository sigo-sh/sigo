// SIGLA-1963 hook 测试：取消 / 本地失败 / 成功 / superseded / 结果未知 / 连点闸。
import { act, createElement, useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import {
  UserApiError,
  userProfileIdentityOf,
  userProfileQueryKey,
  UserSessionOperationError,
} from "@sigla/users/shell";
import {
  createTestUserRuntime,
  testUserProfile,
  TestUserRuntimeProvider,
  type TestUserRuntime,
} from "@sigla/users/testing";

import type { AvatarPickOutcome } from "../../../../../platform/profile-avatar/pickAvatarImage";
import type { ProfileAvatarActions } from "./profileAvatarRules";
import { useProfileAvatarActions } from "./useProfileAvatarActions";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// 真 `useSetUserAvatarMutation` 跑在假资料会话上：`mutateAsync` 落到会话替身的 `setAvatar`（同签名），
// 身份 / 缓存 key 用真 `userProfileIdentityOf` / `userProfileQueryKey` 推。
const mocks = vi.hoisted(() => ({
  pick: vi.fn(),
  mutateAsync: vi.fn(),
}));
vi.mock("../../../../../platform/profile-avatar/pickAvatarImage", () => ({
  pickAvatarImage: mocks.pick,
}));

let latest: ProfileAvatarActions;
function Probe() {
  const actions = useProfileAvatarActions();
  // 渲染期不能写模块变量（React Compiler 规则）：提交后再把最新快照交给测试。
  useEffect(() => {
    latest = actions;
  });
  return createElement("Text", null, "");
}

let users: TestUserRuntime;
let invalidateQueries: MockInstance;

async function mount() {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  const client = new QueryClient();
  invalidateQueries = vi.spyOn(client, "invalidateQueries");
  users = createTestUserRuntime({
    profile: testUserProfile(),
    session: { setAvatar: (image) => mocks.mutateAsync(image) },
  });
  await act(async () =>
    renderer.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(TestUserRuntimeProvider, { runtime: users }, createElement(Probe)),
      ),
    ),
  );
  return renderer;
}

const profileKey = () => {
  const identity = userProfileIdentityOf(users.session.snapshot());
  if (identity === null) throw new Error("test session has no profile identity");
  return userProfileQueryKey(identity);
};

const picked = (outcome: AvatarPickOutcome) => mocks.pick.mockResolvedValue(outcome);
const image = new Blob(["x"], { type: "image/webp" });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.mutateAsync.mockResolvedValue(testUserProfile());
});

describe("useProfileAvatarActions", () => {
  it("取消选图：不发请求、无提示、不转圈", async () => {
    await mount();
    picked({ kind: "canceled" });
    await act(async () => latest.upload());
    expect(mocks.mutateAsync).not.toHaveBeenCalled();
    expect(latest.problem).toBeNull();
    expect(latest.busy).toBe(false);
  });

  it("读图失败 / 处理后超限：显示通用失败文案，不发请求", async () => {
    await mount();
    for (const kind of ["failed", "tooLarge"] as const) {
      picked({ kind });
      await act(async () => latest.upload());
      expect(latest.problem).toBe("failed");
    }
    expect(mocks.mutateAsync).not.toHaveBeenCalled();
  });

  it("选图成功：以 Blob 调 mutation；移除以 null 调", async () => {
    await mount();
    picked({ kind: "ready", image });
    await act(async () => latest.upload());
    expect(mocks.mutateAsync).toHaveBeenLastCalledWith(image);
    await act(async () => latest.remove());
    expect(mocks.mutateAsync).toHaveBeenLastCalledWith(null);
    expect(latest.problem).toBeNull();
    expect(latest.busy).toBe(false);
  });

  it("superseded 静默；已确认失败不回读", async () => {
    await mount();
    mocks.mutateAsync.mockRejectedValueOnce(new UserSessionOperationError("superseded"));
    await act(async () => latest.remove());
    expect(latest.problem).toBeNull();

    mocks.mutateAsync.mockRejectedValueOnce(
      new UserApiError("validation", { serverCode: "PAYLOAD_TOO_LARGE" }),
    );
    await act(async () => latest.remove());
    expect(latest.problem).toBe("tooLarge");
    expect(invalidateQueries).not.toHaveBeenCalled();
  });

  it("结果未知（网络错误）：失败文案 + 作废 profile query", async () => {
    await mount();
    mocks.mutateAsync.mockRejectedValueOnce(new UserApiError("network"));
    await act(async () => latest.remove());
    expect(latest.problem).toBe("failed");
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: profileKey() });
  });

  it("在途连点：只发一个请求，在途 busy", async () => {
    await mount();
    let release: () => void = () => undefined;
    mocks.mutateAsync.mockReturnValue(new Promise<void>((resolve) => (release = resolve)));
    await act(async () => {
      latest.remove();
      latest.remove();
    });
    expect(mocks.mutateAsync).toHaveBeenCalledOnce();
    expect(latest.busy).toBe(true);
    await act(async () => release());
    expect(latest.busy).toBe(false);
  });
});
