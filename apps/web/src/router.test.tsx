import type { AccountSession } from "@sigo/accounts/contract";
import { ENVIRONMENT_STREAM_PATH } from "@sigo/environment/contract";
import { QueryClient } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { DesktopWorkbench } from "./features/desktop/desktop-workbench.ts";
import { resetEnvironmentProjectionStores } from "./features/environment/environment-projection.ts";
import { createAppRouter, detectRouterContext, type RouterContext } from "./router.tsx";

// 路由工厂：注入假的 router context（壳、预置会话的 QueryClient），用 memory history 导航，不起浏览器。
// 只断言外部可观察的结果：最终地址、search 与页面上的可访问名称。

const SERVICE = "https://relay.example.com";

const ADA: AccountSession = {
  user: { id: "u1", name: "Ada", email: "ada@example.com" },
  session: { expiresAt: new Date("2030-01-01T00:00:00Z") },
};

/** 预置账号会话（null = 未登录）与页面数据，路由守卫和 loader 直接读缓存，不发请求。 */
function seededClient(account: AccountSession | null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["account", SERVICE], account);
  client.setQueryData(["account-environments", SERVICE], { quota: 3, environments: [] });
  return client;
}

function renderAt(path: string, queryClient = new QueryClient()) {
  const history = createMemoryHistory({ initialEntries: [path] });
  const router = createAppRouter({ queryClient }, history);
  render(<RouterProvider router={router} />);
  return router;
}

function deviceHref(userCode: string) {
  return `/device?${new URLSearchParams({ service: SERVICE, user_code: userCode })}`;
}

beforeEach(() => {
  // 守卫与 loader 都读预置缓存；页面里的后台请求（服务元数据、定时刷新）一律失败，不出网。
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new TypeError("offline"))),
  );
  sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("service 校验", () => {
  test("没带服务参数时提示从服务链接进入", async () => {
    const router = renderAt("/");
    expect(await screen.findByRole("heading", { name: "打开 Sigo" })).toBeVisible();
    expect(router.state.location.pathname).toBe("/");
  });

  test("非法的 service 被丢掉，回落为没有服务，不白屏", async () => {
    const router = renderAt("/?service=javascript%3Aalert(1)");
    expect(await screen.findByRole("heading", { name: "打开 Sigo" })).toBeVisible();
    expect(router.state.location.search).not.toHaveProperty("service");
  });

  test("带路径的地址不是服务 origin，同样丢掉", async () => {
    const router = renderAt(`/login?service=${encodeURIComponent(`${SERVICE}/sigo`)}`);
    expect(await screen.findByRole("heading", { name: "打开 Sigo" })).toBeVisible();
    expect(router.state.location.search).not.toHaveProperty("service");
  });

  test("合法的 service 保留，应用内链接都带上它", async () => {
    const queryClient = seededClient(ADA);
    queryClient.setQueryData(["device-review", SERVICE, "ABCD2345"], { status: "approved" });
    renderAt(deviceHref("ABCD2345"), queryClient);
    expect(await screen.findByRole("heading", { name: "短码已处理" })).toBeVisible();
    const home = new URL(
      screen.getByRole("link", { name: "查看我的电脑" }).getAttribute("href") ?? "",
      "http://web.test",
    );
    expect(home.pathname).toBe("/");
    expect(home.searchParams.get("service")).toBe(SERVICE);
  });
});

describe("认证守卫", () => {
  test("未登录打开「我的电脑」去登录页；首页不必带回原地址", async () => {
    const router = renderAt(`/?service=${encodeURIComponent(SERVICE)}`, seededClient(null));
    expect(await screen.findByRole("heading", { name: "登录 Sigo" })).toBeVisible();
    expect(router.state.location.pathname).toBe("/login");
    expect(router.state.location.search).toEqual({ service: SERVICE });
  });

  test("未登录打开受保护的深层地址，去登录页并带上原地址", async () => {
    const router = renderAt(deviceHref("ABCD2345"), seededClient(null));
    expect(await screen.findByRole("heading", { name: "登录 Sigo" })).toBeVisible();
    expect(router.state.location.pathname).toBe("/login");
    expect(router.state.location.search).toEqual({
      service: SERVICE,
      redirect: deviceHref("ABCD2345"),
    });
  });

  test("已登录打开登录页，回到 redirect 指向的原地址", async () => {
    const queryClient = seededClient(ADA);
    queryClient.setQueryData(["device-review", SERVICE, "ABCD2345"], { status: "pending" });
    const login = `/login?${new URLSearchParams({ service: SERVICE, redirect: deviceHref("ABCD2345") })}`;
    const router = renderAt(login, queryClient);
    expect(await screen.findByRole("heading", { name: "确认登录这台电脑" })).toBeVisible();
    expect(router.state.location.pathname).toBe("/device");
    expect(router.state.location.search).toEqual({ service: SERVICE, user_code: "ABCD2345" });
  });

  test("redirect 不是应用内地址时丢掉，登录后回「我的电脑」", async () => {
    const login = `/login?${new URLSearchParams({ service: SERVICE, redirect: "//evil.example.com/" })}`;
    const router = renderAt(login, seededClient(ADA));
    expect(await screen.findByRole("heading", { name: "我的电脑" })).toBeVisible();
    expect(router.state.location.pathname).toBe("/");
    expect(router.state.location.search).toEqual({ service: SERVICE });
  });

  test("redirect 指向别的服务的页面时丢掉，留在当前服务的「我的电脑」", async () => {
    const other = `/device?${new URLSearchParams({ service: "https://other.example.com", user_code: "ABCD2345" })}`;
    const login = `/login?${new URLSearchParams({ service: SERVICE, redirect: other })}`;
    const router = renderAt(login, seededClient(ADA));
    expect(await screen.findByRole("heading", { name: "我的电脑" })).toBeVisible();
    expect(router.state.location.pathname).toBe("/");
    expect(router.state.location.search).toEqual({ service: SERVICE });
  });

  test("服务说会话已失效时清掉缓存的会话，去登录页并带上原地址", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response(null, { status: 401 }))),
    );
    const queryClient = seededClient(ADA);
    queryClient.removeQueries({ queryKey: ["account-environments", SERVICE] });
    const router = renderAt(deviceHref("ABCD2345"), queryClient);
    expect(await screen.findByRole("heading", { name: "登录 Sigo" })).toBeVisible();
    expect(router.state.location.pathname).toBe("/login");
    expect(router.state.location.search).toEqual({
      service: SERVICE,
      redirect: deviceHref("ABCD2345"),
    });
    expect(queryClient.getQueryData(["account", SERVICE])).toBeNull();
  });

  test("预加载确认页不读短码（读取即认领），只有真正打开才读", async () => {
    const queryClient = seededClient(ADA);
    const router = renderAt(`/?service=${encodeURIComponent(SERVICE)}`, queryClient);
    expect(await screen.findByRole("heading", { name: "我的电脑" })).toBeVisible();
    await router.preloadRoute({
      to: "/device",
      search: { service: SERVICE, user_code: "ABCD2345" },
    });
    expect(queryClient.getQueryState(["device-review", SERVICE, "ABCD2345"])).toBeUndefined();
    expect(vi.mocked(fetch).mock.calls.map(([input]) => String(input))).not.toContainEqual(
      expect.stringContaining("/api/auth/device"),
    );
  });

  test("第三方登录失败交回首页时，去登录页提示重试，片段不留在地址里", async () => {
    const router = renderAt(
      `/?service=${encodeURIComponent(SERVICE)}#error=sign_in_failed`,
      seededClient(null),
    );
    expect(await screen.findByText("登录没有完成，请重试。")).toBeVisible();
    expect(router.state.location.pathname).toBe("/login");
    expect(router.state.location.hash).toBe("");
    expect(router.state.location.search).toEqual({ service: SERVICE });
  });

  test("确认页地址里的短码格式不对时说明短码无效", async () => {
    const router = renderAt(deviceHref("ABC-12"), seededClient(ADA));
    expect(await screen.findByRole("heading", { name: "短码已失效" })).toBeVisible();
    expect(router.state.location.search).toEqual({ service: SERVICE });
  });
});

/** 只跑守卫和 search 校验、不渲染页面（工作台页面会连电脑）：返回跟完重定向后的地址和校验后的 search。 */
async function loadAt(path: string, context: RouterContext) {
  const history = createMemoryHistory({ initialEntries: [path] });
  const router = createAppRouter(context, history);
  await router.load();
  const leaf = router.state.matches.at(-1);
  return {
    ...router.state.location,
    validated: leaf?.search,
  };
}

const LOCAL = "6f1c2b0a-5d3e-4f7a-9b8c-1d2e3f4a5b6c";
const OTHER = "0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d";

function desktopContext(localEnvironmentId: string | undefined = LOCAL): RouterContext {
  // 守卫只读 router context 里校验过的本机环境 id，不调用 bridge。
  const desktop = { titleBar: "native" } as unknown as DesktopWorkbench;
  return {
    host: desktop,
    local: { environmentId: localEnvironmentId },
    queryClient: new QueryClient(),
  };
}

describe("环境工作台路由", () => {
  test("桌面打开根路径进本机自己的环境工作台，不设 local 特例段", async () => {
    const location = await loadAt("/", desktopContext());
    expect(location.pathname).toBe(`/computers/${LOCAL}`);
  });

  test("桌面另一台电脑与本机是同一种地址结构", async () => {
    const location = await loadAt(`/computers/${OTHER}?core=c1&space=s1`, desktopContext());
    expect(location.pathname).toBe(`/computers/${OTHER}`);
    expect(location.search).toEqual({ core: "c1", space: "s1" });
  });

  test("非法的环境 id 回到根路径（桌面再到本机）", async () => {
    const location = await loadAt("/computers/not-a-computer", desktopContext());
    expect(location.pathname).toBe(`/computers/${LOCAL}`);
  });

  test("search 里全数字的 id 按字符串保留", async () => {
    const location = await loadAt(`/computers/${LOCAL}?core=42&space=7`, desktopContext());
    expect(location.validated).toEqual({ core: "42", space: "7" });
  });

  test("浏览器未登录打开环境工作台，去登录页并带上原地址", async () => {
    const path = `/computers/${OTHER}?${new URLSearchParams({ service: SERVICE, core: "c1", space: "s1" })}`;
    const location = await loadAt(path, { queryClient: seededClient(null) });
    expect(location.pathname).toBe("/login");
    const back = new URL(String(location.search.redirect), "http://web.test");
    expect(back.pathname).toBe(`/computers/${OTHER}`);
    expect(Object.fromEntries(back.searchParams)).toEqual({
      service: SERVICE,
      core: "c1",
      space: "s1",
    });
  });

  test("终端地址是工作台下的嵌套路由：直接打开留在原地址，地址对应这台电脑上的 core 与终端", async () => {
    const history = createMemoryHistory({
      initialEntries: [`/computers/${LOCAL}/terminals/c1/t7`],
    });
    const router = createAppRouter(desktopContext(), history);
    await router.load();
    expect(router.state.location.pathname).toBe(`/computers/${LOCAL}/terminals/c1/t7`);
    expect(
      router.matchRoute({
        to: "/computers/$environmentId/terminals/$coreId/$terminalId",
        params: { environmentId: LOCAL, coreId: "c1", terminalId: "t7" },
      }),
    ).not.toBe(false);
  });

  test("终端地址参数不合法时显示可返回工作台的错误态，不白屏", async () => {
    // 预置这台电脑的目录：工作台直接显示终端页这一块，不等连接（后台重读离线失败时保留这份目录）。
    const queryClient = seededClient(ADA);
    queryClient.setQueryData(["environment", "terminals", `browser:${SERVICE}:${OTHER}`], {
      kind: "directory",
      directory: {
        environmentId: OTHER,
        name: "Tokyo",
        cores: [{ coreId: "c1", name: "", terminals: [] }],
      },
    });
    renderAt(
      `/computers/${OTHER}/terminals/c1/${"t".repeat(300)}?service=${encodeURIComponent(SERVICE)}`,
      queryClient,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("终端链接已失效");
    expect(screen.getByRole("link", { name: "返回工作台" })).toBeVisible();
  });

  test("浏览器未登录打开终端地址，去登录页并带上原地址", async () => {
    const path = `/computers/${OTHER}/terminals/c1/t7?service=${encodeURIComponent(SERVICE)}`;
    const location = await loadAt(path, { queryClient: seededClient(null) });
    expect(location.pathname).toBe("/login");
    const back = new URL(String(location.search.redirect), "http://web.test");
    expect(back.pathname).toBe(`/computers/${OTHER}/terminals/c1/t7`);
    expect(Object.fromEntries(back.searchParams)).toEqual({ service: SERVICE });
  });

  test("浏览器打开非法的环境 id 回「我的电脑」，服务保留", async () => {
    const location = await loadAt(
      `/computers/not-a-computer?service=${encodeURIComponent(SERVICE)}`,
      { queryClient: seededClient(ADA) },
    );
    expect(location.pathname).toBe("/");
    expect(location.search).toEqual({ service: SERVICE });
  });
});

describe("设置弹窗", () => {
  const withService = (path: string, extra: Record<string, string> = {}) =>
    `${path}?${new URLSearchParams({ service: SERVICE, ...extra })}`;

  /** 预置这台电脑的目录：工作台直接渲染，不等连接。 */
  function seededWorkbench() {
    const queryClient = seededClient(ADA);
    queryClient.setQueryData(["environment", "terminals", `browser:${SERVICE}:${OTHER}`], {
      kind: "directory",
      directory: { environmentId: OTHER, name: "Tokyo", cores: [] },
    });
    return queryClient;
  }

  test("桌面没有登录页和设备码确认页，都转到本机工作台并打开「账号与设备」", async () => {
    for (const path of ["/login", "/device?user_code=ABCD2345"]) {
      const location = await loadAt(path, desktopContext());
      expect(location.pathname).toBe(`/computers/${LOCAL}`);
      expect(location.search).toEqual({ settings: "account" });
    }
  });

  test("本机根路径带着 settings 进本机工作台：/?settings=… 是打开本机设置的稳定地址", async () => {
    const location = await loadAt("/?settings=general", desktopContext());
    expect(location.pathname).toBe(`/computers/${LOCAL}`);
    expect(location.search).toEqual({ settings: "general" });
  });

  test("浏览器打开「账号与设备」先要登录（本机浏览器打开本机也一样），登录后回到这个分区", async () => {
    const location = await loadAt(withService(`/computers/${LOCAL}`, { settings: "account" }), {
      local: { environmentId: LOCAL },
      queryClient: seededClient(null),
    });
    expect(location.pathname).toBe("/login");
    const back = new URL(String(location.search.redirect), "http://web.test");
    expect(back.pathname).toBe(`/computers/${LOCAL}`);
    expect(back.searchParams.get("settings")).toBe("account");
    // 其他分区不要求登录。
    const appearance = await loadAt(
      withService(`/computers/${LOCAL}`, { settings: "appearance" }),
      {
        local: { environmentId: LOCAL },
        queryClient: seededClient(null),
      },
    );
    expect(appearance.pathname).toBe(`/computers/${LOCAL}`);
  });

  test("地址里的 settings 校验分区，非法值丢掉", async () => {
    const valid = await loadAt(`/computers/${LOCAL}?settings=appearance`, desktopContext());
    expect(valid.validated).toEqual({ settings: "appearance" });
    const invalid = await loadAt(`/computers/${LOCAL}?settings=nope&core=c1`, desktopContext());
    expect(invalid.validated).toEqual({ core: "c1" });
  });

  test("设置叠在工作台上：切分区只改 settings，关闭回到原地址", async () => {
    const router = renderAt(
      withService(`/computers/${OTHER}`, { settings: "appearance" }),
      seededWorkbench(),
    );
    const dialog = () => screen.getByRole("dialog", { name: "设置" });
    expect(await screen.findByRole("heading", { name: "外观" })).toBeVisible();
    const nav = within(dialog()).getByRole("navigation", { name: "设置" });
    // 托管 Web 没有「通用」。
    expect(within(nav).queryByRole("link", { name: "通用" })).toBeNull();

    // Radix 的焦点陷阱和 user-event 的指针模拟在 jsdom 里会卡住，弹窗内的点击用 fireEvent。
    fireEvent.click(within(nav).getByRole("link", { name: "账号与设备" }));
    expect(await screen.findByRole("heading", { name: "账号与设备" })).toBeVisible();
    expect(router.state.location.pathname).toBe(`/computers/${OTHER}`);
    expect(router.state.location.search).toEqual({ service: SERVICE, settings: "account" });

    fireEvent.click(within(dialog()).getByRole("button", { name: "关闭设置" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "设置" })).toBeNull());
    expect(router.state.location.pathname).toBe(`/computers/${OTHER}`);
    expect(router.state.location.search).toEqual({ service: SERVICE });
  });

  test("托管 Web 打开「通用」回落到「外观」，不白屏", async () => {
    renderAt(withService(`/computers/${OTHER}`, { settings: "general" }), seededWorkbench());
    expect(await screen.findByRole("heading", { name: "外观" })).toBeVisible();
    expect(screen.getByRole("dialog", { name: "设置" })).toBeVisible();
  });
});

describe("未知地址", () => {
  test("浏览器打开不存在的地址：整页说明找不到，给回首页的入口（服务保留）", async () => {
    const router = renderAt(
      `/nope/deeper?service=${encodeURIComponent(SERVICE)}`,
      seededClient(ADA),
    );
    expect(await screen.findByRole("heading", { name: "找不到这个页面" })).toBeVisible();
    const home = new URL(
      screen.getByRole("link", { name: "回到首页" }).getAttribute("href") ?? "",
      "http://web.test",
    );
    expect(home.pathname).toBe("/");
    expect(home.searchParams.get("service")).toBe(SERVICE);
    expect(router.state.location.pathname).toBe("/nope/deeper");
  });

  test("截断的终端链接不在工作台里半截渲染，同样整页说明找不到", async () => {
    renderAt(
      `/computers/${OTHER}/terminals/c1?service=${encodeURIComponent(SERVICE)}`,
      seededClient(ADA),
    );
    expect(await screen.findByRole("heading", { name: "找不到这个页面" })).toBeVisible();
  });
});

describe("本机环境连接 × Host 两个维度（ADR-0014）", () => {
  /** 本机浏览器：有本机环境连接、没有 Host、没有账号会话。 */
  const localBrowser = (): RouterContext => ({
    local: { environmentId: LOCAL },
    queryClient: seededClient(null),
  });

  test("本机浏览器打开根路径进本机的工作台，不要求登录", async () => {
    const location = await loadAt("/", localBrowser());
    expect(location.pathname).toBe(`/computers/${LOCAL}`);
  });

  test("本机浏览器打开本机工作台与终端地址，不要求登录也不要求服务", async () => {
    expect((await loadAt(`/computers/${LOCAL}?core=c1`, localBrowser())).pathname).toBe(
      `/computers/${LOCAL}`,
    );
    expect((await loadAt(`/computers/${LOCAL}/terminals/c1/t7`, localBrowser())).pathname).toBe(
      `/computers/${LOCAL}/terminals/c1/t7`,
    );
  });

  test("本机浏览器打开别的电脑仍经账号：未登录去登录页", async () => {
    const path = `/computers/${OTHER}?${new URLSearchParams({ service: SERVICE })}`;
    expect((await loadAt(path, localBrowser())).pathname).toBe("/login");
  });

  test("本机浏览器的登录页留在原处（桌面才转到设置）", async () => {
    expect(
      (await loadAt(`/login?service=${encodeURIComponent(SERVICE)}`, localBrowser())).pathname,
    ).toBe("/login");
  });

  test("本机工作台的主区走同源 /api：本机读目录不带设备证明，读回 403 时提示用 sigo open 重新打开", async () => {
    const calls: { url: string; body: string }[] = [];
    // 浏览器按页面地址解析相对 URL；Node 的 Request 不会，测试里补上这一步。
    const NodeRequest = Request;
    vi.stubGlobal(
      "Request",
      class extends NodeRequest {
        constructor(input: RequestInfo | URL, init?: RequestInit) {
          super(typeof input === "string" ? new URL(input, window.location.href) : input, init);
        }
      },
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        calls.push({ url: new URL(request.url).pathname, body: await request.text() });
        return new Response(JSON.stringify({ error: "local_owner_required" }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );
    const history = createMemoryHistory({ initialEntries: [`/computers/${LOCAL}`] });
    render(<RouterProvider router={createAppRouter(localBrowser(), history)} />);
    expect(await screen.findByRole("heading", { name: "需要重新打开本机工作台" })).toBeVisible();
    expect(calls).toContainEqual({ url: ENVIRONMENT_STREAM_PATH, body: "{}" });
    expect(calls.some(({ url }) => url === "/api/challenge")).toBe(false);
    resetEnvironmentProjectionStores();
  });
});

describe("识别两个维度（ADR-0014）", () => {
  function mark(environmentId: string) {
    const meta = document.createElement("meta");
    meta.name = "sigo-local-environment";
    meta.content = environmentId;
    document.head.append(meta);
    return meta;
  }
  afterEach(() => {
    document.head.querySelector('meta[name="sigo-local-environment"]')?.remove();
    delete window.desktopWorkbench;
  });

  test("本机环境连接只看页面上的本机环境标记，与 Host 无关", () => {
    mark(LOCAL);
    expect(detectRouterContext(new QueryClient()).local).toEqual({ environmentId: LOCAL });
    expect(detectRouterContext(new QueryClient()).host).toBeUndefined();

    const host = { titleBar: "native" } as unknown as DesktopWorkbench;
    window.desktopWorkbench = host;
    const desktop = detectRouterContext(new QueryClient());
    expect(desktop.local).toEqual({ environmentId: LOCAL });
    expect(desktop.host).toBe(host);
  });

  test("桌面壳没有本机环境标记时本机环境 id 缺失（守卫转错误态），不从 Host 读", () => {
    window.desktopWorkbench = {
      titleBar: "native",
      environmentId: LOCAL,
    } as unknown as DesktopWorkbench;
    expect(detectRouterContext(new QueryClient()).local).toEqual({ environmentId: undefined });
  });

  test("托管 Web：两个维度都没有", () => {
    const context = detectRouterContext(new QueryClient());
    expect(context.local).toBeUndefined();
    expect(context.host).toBeUndefined();
  });
});
