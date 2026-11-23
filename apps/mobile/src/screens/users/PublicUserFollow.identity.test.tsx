import { act } from "react";
import { focusManager } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";

import { ADDRESS_A, ADDRESS_B } from "../../platform/users/testing/userProfileCacheTestUtils";
import {
  deferred,
  fixture,
  json,
  mocks,
  render,
  writeRequests,
} from "./testing/publicUserFollowTestHarness";

it.each(["success", "401"])("A→B→A 后旧 %s 不写回新身份或清新会话", async (outcome) => {
  const screen = await render();
  await vi.waitFor(() => expect(screen.byId("public-user-follow")).toBeDefined());
  const late = deferred<Response>();
  fixture.pendingWrite = late.promise;
  const oldPress = screen.byId("public-user-follow")!.props.onPress;
  await screen.press("public-user-follow");
  await vi.waitFor(() => expect(writeRequests()).toHaveLength(1));
  await act(async () => screen.controller.bindWallet(ADDRESS_B));
  await vi.waitFor(() => expect(screen.controller.snapshot().userId).toBe("user-b"));
  await act(async () => screen.controller.bindWallet(ADDRESS_A));
  await vi.waitFor(() => expect(screen.controller.snapshot().userId).toBe("user-a"));
  await vi.waitFor(() =>
    expect(screen.byId("public-user-follow")!.props.children.props.children).toBe("Follow"),
  );
  await act(async () => {
    oldPress();
    late.resolve(json({ userId: "user-c", isFollowing: true }, outcome === "401" ? 401 : 200));
  });
  await vi.waitFor(() => expect(screen.byId("public-user-follow")!.props.loading).toBe(false));
  expect(screen.byId("public-user-follow")!.props.children.props.children).toBe("Follow");
  expect(screen.byId("public-user-follow-error")).toBeUndefined();
  expect(screen.controller.snapshot().sessionPresent).toBe(true);
  expect(writeRequests()).toHaveLength(1);
});

it("当前 401 和主动退出后公开资料保留；关系不再作为已登录状态展示", async () => {
  const screen = await render();
  await vi.waitFor(() => expect(screen.byId("public-user-follow")).toBeDefined());
  fixture.pendingWrite = Promise.resolve(json({}, 401));
  await screen.press("public-user-follow");
  await vi.waitFor(() => expect(screen.byId("public-user-follow-entry")).toBeDefined());
  expect(screen.byId("public-user-name")?.props.children).toBe("charlie");
  expect(screen.controller.snapshot().signedOutReason).toBe("invalid");
});

it("恢复前台与页面重进重读真实关系", async () => {
  const screen = await render();
  await vi.waitFor(() => expect(screen.byId("public-user-follow")).toBeDefined());
  fixture.followed = true;
  await act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
  await vi.waitFor(() =>
    expect(screen.byId("public-user-follow")!.props.children.props.children).toBe("Unfollow"),
  );
  mocks.focused = false;
  await act(async () => screen.show());
  fixture.followed = false;
  mocks.focused = true;
  await act(async () => screen.show());
  await vi.waitFor(() =>
    expect(screen.byId("public-user-follow")!.props.children.props.children).toBe("Follow"),
  );
});

it("A 的写入在途时，B 可以独立操作；旧 A 不把 B 的结果变成成功或失败", async () => {
  const screen = await render();
  await vi.waitFor(() => expect(screen.byId("public-user-follow")).toBeDefined());
  const late = deferred<Response>();
  fixture.pendingWrite = late.promise;
  await screen.press("public-user-follow");
  await vi.waitFor(() => expect(writeRequests()).toHaveLength(1));
  await act(async () => screen.controller.bindWallet(ADDRESS_B));
  await vi.waitFor(() => expect(screen.byId("public-user-follow")?.props.loading).toBe(false));
  fixture.pendingWrite = null;
  await screen.press("public-user-follow");
  await vi.waitFor(() => expect(writeRequests()).toHaveLength(2));
  expect(writeRequests()[1]!.headers.get("Authorization")).toBe(`Bearer ${"B".repeat(43)}`);
  await act(async () => late.resolve(json({}, 401)));
  expect(screen.controller.snapshot().userId).toBe("user-b");
  expect(screen.controller.snapshot().sessionPresent).toBe(true);
  expect(screen.byId("public-user-follow-error")).toBeUndefined();
});

it.each(["success", "401"])("退出后旧关注 %s 不重建个性化状态，公开内容仍可读", async (outcome) => {
  const screen = await render();
  await vi.waitFor(() => expect(screen.byId("public-user-follow")).toBeDefined());
  const late = deferred<Response>();
  fixture.pendingWrite = late.promise;
  await screen.press("public-user-follow");
  await vi.waitFor(() => expect(writeRequests()).toHaveLength(1));
  await act(async () => screen.controller.signOut());
  await act(async () =>
    late.resolve(json({ userId: "user-c", isFollowing: true }, outcome === "401" ? 401 : 200)),
  );
  await vi.waitFor(() => expect(screen.byId("public-user-follow-entry")).toBeDefined());
  expect(screen.byId("public-user-follow")).toBeUndefined();
  expect(screen.byId("public-user-name")?.props.children).toBe("charlie");
  expect(screen.controller.snapshot().signedOutReason).toBe("explicit");
});

it("旧个性化读取晚到不覆盖 A→B→A 后新读取", async () => {
  const late = deferred<Response>();
  fixture.pendingRead = late.promise;
  const screen = await render();
  await vi.waitFor(() =>
    expect(fixture.requests.some((request) => request.url.includes("/following/"))).toBe(true),
  );
  await act(async () => screen.controller.bindWallet(ADDRESS_B));
  await vi.waitFor(() => expect(screen.controller.snapshot().userId).toBe("user-b"));
  fixture.pendingRead = null;
  await act(async () => screen.controller.bindWallet(ADDRESS_A));
  await vi.waitFor(() =>
    expect(screen.byId("public-user-follow")?.props.children.props.children).toBe("Follow"),
  );
  await act(async () => late.resolve(json({ userId: "user-c", isFollowing: true })));
  expect(screen.byId("public-user-follow")!.props.children.props.children).toBe("Follow");
});

it("跨环境的回流目标不拉登录或替换成本人主页", async () => {
  mocks.params = { targetUserId: "user-c", apiOrigin: "https://api.sigla.pro" };
  const screen = await render(false, true);
  expect(screen.byId("profile-continue")).toBeUndefined();
  expect(screen.renderer.container.queryAll((node) => node.type === "Redirect")).toHaveLength(0);
  expect(screen.signer.signLoginMessage).not.toHaveBeenCalled();
});

it("旧重试入口不能在切钱包后借新身份读取关系", async () => {
  fixture.readStatus = 503;
  const screen = await render();
  await vi.waitFor(() => expect(screen.byId("public-user-follow-read-error")).toBeDefined());
  const oldRetry = screen.byId("public-user-follow-read-error")!.props.onRetry;
  fixture.readStatus = 200;
  await act(async () => screen.controller.bindWallet(ADDRESS_B));
  await vi.waitFor(() => expect(screen.byId("public-user-follow")).toBeDefined());
  const count = fixture.requests.length;
  await act(async () => oldRetry());
  expect(fixture.requests).toHaveLength(count);
});
