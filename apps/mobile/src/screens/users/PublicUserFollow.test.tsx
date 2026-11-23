import { act } from "react";
import { expect, it, vi } from "vitest";

import { publicUserQueryKeys } from "@sigla/users/testing";

import { ORIGIN, profileOf, TOKEN } from "../../platform/users/testing/userProfileCacheTestUtils";
import {
  blockWriteRequests,
  deferred,
  fixture,
  json,
  mocks,
  render,
  TARGET,
  writeRequests,
} from "./testing/publicUserFollowTestHarness";

it("真实关系读写：成功后刷新两方公开子树、用户名解析和本人资料", async () => {
  const { byId, press, client } = await render();
  await vi.waitFor(() => expect(byId("public-user-follow")).toBeDefined());
  expect(byId("public-user-follow")!.props.children.props.children).toBe("Follow");
  client.setQueryData(publicUserQueryKeys.profile(ORIGIN, "user-a"), fixture.own);
  client.setQueryData(publicUserQueryKeys.follows(ORIGIN, "user-c", "followers", 20), {
    items: [],
  });
  client.setQueryData(publicUserQueryKeys.username(ORIGIN, "charlie"), TARGET);
  client.setQueryData(publicUserQueryKeys.profile(ORIGIN, "unrelated"), TARGET);
  await press("public-user-follow");
  await vi.waitFor(() =>
    expect(byId("public-user-follow")!.props.children.props.children).toBe("Unfollow"),
  );
  expect(client.getQueryState(publicUserQueryKeys.profile(ORIGIN, "user-a"))!.isInvalidated).toBe(
    true,
  );
  expect(
    client.getQueryState(publicUserQueryKeys.follows(ORIGIN, "user-c", "followers", 20))!
      .isInvalidated,
  ).toBe(true);
  expect(client.getQueryState(publicUserQueryKeys.username(ORIGIN, "charlie"))!.isInvalidated).toBe(
    true,
  );
  expect(
    client.getQueryState(publicUserQueryKeys.profile(ORIGIN, "unrelated"))!.isInvalidated,
  ).toBe(false);
  expect(client.getQueryData(publicUserQueryKeys.profile(ORIGIN, "user-c"))).toMatchObject({
    followerCount: 1,
  });
  await press("public-user-follow");
  await vi.waitFor(() =>
    expect(byId("public-user-follow")!.props.children.props.children).toBe("Follow"),
  );
  expect(writeRequests().map((request) => request.method)).toEqual(["PUT", "DELETE"]);
  expect(
    JSON.stringify(
      client
        .getQueryCache()
        .getAll()
        .map((query) => query.queryKey),
    ),
  ).not.toContain(TOKEN);
});

it("同一帧重复按下只发一次；错误和超时不假报成功，回读可确认已接受的写入", async () => {
  const pending = deferred<Response>();
  fixture.pendingWrite = pending.promise;
  const { byId } = await render();
  await vi.waitFor(() => expect(byId("public-user-follow")).toBeDefined());
  const onPress = byId("public-user-follow")!.props.onPress;
  await act(async () => {
    onPress();
    onPress();
  });
  await vi.waitFor(() => expect(writeRequests()).toHaveLength(1));
  await vi.waitFor(() => expect(byId("public-user-follow")!.props.loading).toBe(true));
  await act(async () => pending.reject(new TypeError("timeout")));
  await vi.waitFor(() => expect(byId("public-user-follow-error")).toBeDefined());
  expect(byId("public-user-follow")!.props.children.props.children).toBe("Follow");
  fixture.followed = true;
  fixture.pendingWrite = null;
  await act(async () => byId("public-user-scroll")!.props.refreshControl.props.onRefresh());
  await vi.waitFor(() =>
    expect(byId("public-user-follow")!.props.children.props.children).toBe("Unfollow"),
  );
});

it.each([429, 503])("关注状态读取失败 %s 没有可执行的假未关注", async (status) => {
  fixture.readStatus = status;
  const { byId } = await render();
  await vi.waitFor(() => expect(byId("public-user-follow-read-error")).toBeDefined());
  expect(byId("public-user-follow")).toBeUndefined();
  fixture.readStatus = 200;
  await act(async () => byId("public-user-follow-read-error")!.props.onRetry());
  await vi.waitFor(() => expect(byId("public-user-follow")).toBeDefined());
});

it("本人已屏蔽对方：动作区不出关注与问 Bot，就地取消屏蔽后回到关注态", async () => {
  fixture.blocked = true;
  const { byId, press, renderer } = await render();
  await vi.waitFor(() => expect(byId("public-user-unblock")).toBeDefined());
  expect(byId("public-user-unblock")!.props.children.props.children).toBe("Unblock");
  expect(byId("public-user-unblock")!.props.variant).toBe("secondary");
  expect(byId("public-user-follow")).toBeUndefined();
  expect(renderer.container.queryAll((node) => node.type === "AskBotAboutTrader")).toHaveLength(0);
  await press("public-user-unblock");
  await vi.waitFor(() => expect(byId("public-user-follow")).toBeDefined());
  expect(byId("public-user-unblock")).toBeUndefined();
  expect(blockWriteRequests().map((request) => request.method)).toEqual(["DELETE"]);
  expect(writeRequests()).toHaveLength(0);
});

it("停在主页从「更多」屏蔽对方：动作区就地换成取消屏蔽，再从菜单取消后回到关注态", async () => {
  const { byId } = await render();
  await vi.waitFor(() => expect(byId("public-user-follow")).toBeDefined());
  // 顶栏「更多」与动作区各自挂 useUserBlock：菜单写入后动作区必须同步切换（设备补测曾报不同步）。
  const menu = () =>
    byId("public-user-more")!.props as {
      actions: { key: string; label: string }[];
      onAction: (key: string) => void;
    };
  // lingui 替身原样返回 ICU 模板，故断言模板串。
  await vi.waitFor(() =>
    expect(menu().actions.map((action) => action.label)).toContain("Block @{username}"),
  );
  act(() => menu().onAction("block"));
  await vi.waitFor(() =>
    expect(menu().actions.map((action) => action.label)).toContain("Unblock @{username}"),
  );
  await vi.waitFor(() => expect(byId("public-user-unblock")).toBeDefined());
  expect(byId("public-user-follow")).toBeUndefined();
  act(() => menu().onAction("block"));
  await vi.waitFor(() => expect(byId("public-user-follow")).toBeDefined());
  expect(byId("public-user-unblock")).toBeUndefined();
  expect(blockWriteRequests().map((request) => request.method)).toEqual(["PUT", "DELETE"]);
});

it("读屏蔽状态失败退回常规关注态，由服务端兜底", async () => {
  fixture.blockReadStatus = 503;
  const { byId } = await render();
  await vi.waitFor(() => expect(byId("public-user-follow")).toBeDefined());
  expect(byId("public-user-unblock")).toBeUndefined();
});

it("被对方屏蔽：关注被拒 FOLLOW_UNAVAILABLE 出专用文案，不出通用错误", async () => {
  fixture.writeRejection = { status: 403, error: "FOLLOW_UNAVAILABLE" };
  const { byId, press } = await render();
  await vi.waitFor(() => expect(byId("public-user-follow")).toBeDefined());
  await press("public-user-follow");
  await vi.waitFor(() => expect(byId("public-user-follow-error")).toBeDefined());
  expect(byId("public-user-follow-error")!.props.children.props.children).toBe(
    "You can’t follow this account.",
  );
  expect(byId("public-user-follow")!.props.children.props.children).toBe("Follow");
});

it("访客保留目标和环境进入现有登录；取消签名可重试且不自动关注", async () => {
  const screen = await render(false);
  await vi.waitFor(() => expect(screen.byId("public-user-follow-entry")).toBeDefined());
  await screen.press("public-user-follow-entry");
  expect(mocks.push).toHaveBeenCalledWith({
    pathname: "/users/me",
    params: { targetUserId: "user-c", apiOrigin: ORIGIN },
  });
  mocks.params = { targetUserId: "user-c", apiOrigin: ORIGIN };
  await act(async () => screen.show(true));
  screen.signer.signLoginMessage.mockRejectedValueOnce(new Error("cancelled"));
  await screen.press("profile-continue");
  await vi.waitFor(() => expect(screen.controller.snapshot().status).toBe("signed-out"));
  expect(screen.byId("profile-continue")).toBeDefined();
  expect(writeRequests()).toHaveLength(0);
  await screen.press("profile-continue");
  await vi.waitFor(() =>
    expect(
      screen.renderer.container.queryAll((node) => node.type === "Redirect")[0]?.props.href,
    ).toEqual({ pathname: "/users/[userId]", params: { userId: "user-c" } }),
  );
  expect(writeRequests()).toHaveLength(0);
  mocks.params = { userId: "user-c" };
  await act(async () => screen.show(false));
  await vi.waitFor(() => expect(screen.byId("public-user-follow")).toBeDefined());
  await screen.press("public-user-follow");
  await vi.waitFor(() => expect(writeRequests()).toHaveLength(1));
});

it("本人主页定位真实 userId；未命名引导已有设名入口，不产生公开占位用户", async () => {
  fixture.own = profileOf({ username: null });
  mocks.params = {};
  const screen = await render(true, true);
  await vi.waitFor(() => expect(screen.byId("profile-setup-username")).toBeDefined());
  expect(
    fixture.requests.some((request) => new URL(request.url).pathname.includes("/users/")),
  ).toBe(false);
  await screen.press("profile-setup-username");
  expect(mocks.push).toHaveBeenCalledWith({
    pathname: "/profile/username",
    params: { returnTo: "previous" },
  });
  fixture.own = profileOf({ username: "alice" });
  await act(async () => {
    void screen.client.invalidateQueries({ queryKey: ["users", "me"] });
  });
  await vi.waitFor(() =>
    expect(
      screen.renderer.container.queryAll((node) => node.type === "Redirect")[0]?.props.href,
    ).toEqual({ pathname: "/users/[userId]", params: { userId: "user-a" } }),
  );
});

it("本人只有已有资料与用户名编辑入口，不出关注入口", async () => {
  mocks.params = { userId: "user-a" };
  const screen = await render();
  await vi.waitFor(() => expect(screen.byId("public-user-edit")).toBeDefined());
  expect(screen.byId("public-user-follow")).toBeUndefined();
  await screen.press("public-user-edit");
  expect(mocks.push).toHaveBeenCalledWith({
    pathname: "/profile/edit",
    params: { returnTo: "previous" },
  });
});

it("登录请求失败后可返回原公开主页并主动重试", async () => {
  const screen = await render(false);
  await vi.waitFor(() => expect(screen.byId("public-user-follow-entry")).toBeDefined());
  mocks.params = { targetUserId: "user-c", apiOrigin: ORIGIN };
  await act(async () => screen.show(true));
  mocks.fetch.mockResolvedValueOnce(json({}, 503));
  await screen.press("profile-continue");
  await vi.waitFor(() => expect(screen.byId("profile-error")).toBeDefined());
  expect(screen.byId("profile-continue")).toBeDefined();
  expect(writeRequests()).toHaveLength(0);
  mocks.params = { userId: "user-c" };
  await act(async () => screen.show(false));
  await vi.waitFor(() => expect(screen.byId("public-user-name")?.props.children).toBe("charlie"));
});

it("离开登录引导后迟到挑战不再申请原生签名", async () => {
  mocks.params = { targetUserId: "user-c", apiOrigin: ORIGIN };
  const screen = await render(false, true);
  await vi.waitFor(() => expect(screen.byId("profile-continue")).toBeDefined());
  const late = deferred<Response>();
  mocks.fetch.mockReturnValueOnce(late.promise);
  await screen.press("profile-continue");
  mocks.focused = false;
  await act(async () => screen.show(true));
  await act(async () =>
    late.resolve(
      json({ challengeId: "late", message: "sign-in", expiresAt: "2026-10-24T08:05:00.000Z" }),
    ),
  );
  expect(screen.signer.signLoginMessage).not.toHaveBeenCalled();
  expect(screen.controller.snapshot().sessionPresent).toBe(false);
  expect(writeRequests()).toHaveLength(0);
});
