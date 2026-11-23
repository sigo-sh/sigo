import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_LOCALE, isLandingReadyLocale, SUPPORTED_LOCALES } from "@sigla/i18n-locales";

import worker from "./worker";

/**
 * app 自己的**单段**路由（今天只有 `/earn`），逐字派生自 TanStack 生成的路由表。
 *
 * 🔴 手写清单在这里必然过期：Worker 的 locale root 分支比 `routes/earn.tsx` 早落地，`/earn`
 * 于是被 302 吞到首页而没有任何闸报红。读**生成器自己的产物**而不是照文件名再实现一遍命名约定
 * （`$` / `__` / `.lazy` / 扁平 `a.b.tsx`），是为了不把同一套约定抄第二份——抄的那份会以完全
 * 一样的方式漂移。新增单段应用路由因此自动进对拍，真跟 locale 形状撞车（两到三个字母）当场红。
 */
function singleSegmentAppRouteSegments(): string[] {
  const generated = readFileSync(join(import.meta.dirname, "src/routeTree.gen.ts"), "utf8");
  const block = /export interface FileRoutesByFullPath \{([\s\S]*?)\n\}/.exec(generated)?.[1];
  if (block === undefined) {
    throw new Error(
      "routeTree.gen.ts 里找不到 FileRoutesByFullPath——生成器输出变了，本对拍要跟着改，别让它静默空集",
    );
  }
  // 只要 `"/<单段>"`：`"/"`（空段）、`"/$"` 与 `"/$locale/..."`（参数段）、多段路径全部落选。
  return [...block.matchAll(/^\s*"\/([^"/$]+)":/gm)].flatMap((match) => match[1] ?? []);
}

const SINGLE_SEGMENT_APP_ROUTES = singleSegmentAppRouteSegments();

const assetResponse = new Response("asset", { status: 200 });
const assetFetch = vi.fn<(request: Request) => Promise<Response>>();
const env = { ASSETS: { fetch: assetFetch } };

async function fetchPath(path: string): Promise<Response> {
  return worker.fetch(new Request(`https://sigla.pro${path}`), env);
}

function requestedAssetPath(): string {
  const request = assetFetch.mock.calls[0]?.[0];
  if (!request) throw new Error("Expected the ASSETS binding to receive a request");
  return new URL(request.url).pathname;
}

describe("web static landing Worker", () => {
  beforeEach(() => {
    assetFetch.mockReset();
    assetFetch.mockResolvedValue(assetResponse);
  });

  it("在 / 返回默认 locale 的 landing asset", async () => {
    const response = await fetchPath("/");

    expect(response.status).toBe(200);
    expect(response.headers.get("Location")).toBeNull();
    expect(requestedAssetPath()).toBe("/landing/");
  });

  it("把 /en-US 以 308 永久归一到英文 canonical /", async () => {
    const response = await fetchPath("/en-US");

    expect(response.status).toBe(308);
    expect(response.headers.get("Location")).toBe("/");
    expect(assetFetch).not.toHaveBeenCalled();
  });

  it("把已发布的非默认 locale root 交给它自己的静态 landing artifact", async () => {
    const response = await fetchPath("/zh-CN");

    expect(response.status).toBe(200);
    expect(response.headers.get("Location")).toBeNull();
    // 🔴 asset target 必须**带尾斜杠**：产物是目录索引，不带斜杠会被 CF 3xx 归一化，
    // 而那一跳会让 canonical / hreflang / sitemap 声明的 `/zh-CN` 变成一个会重定向的 URL。
    expect(requestedAssetPath()).toBe("/zh-CN/");
  });

  it("把 Supported 但未 Landing-ready 的 locale root 以 302 临时回退到 /", async () => {
    const response = await fetchPath("/ja-JP");

    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/");
    expect(assetFetch).not.toHaveBeenCalled();
  });

  it("把不支持的单段 locale root 以 302 临时回退到 /", async () => {
    const response = await fetchPath("/xx-YY");

    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/");
    expect(assetFetch).not.toHaveBeenCalled();
  });

  it.each(["/en-US/trade/ETH", "/zh-CN/portfolio", "/ja-JP/trade/ETH", "/xx-YY/trade/ETH"])(
    "保持深层应用路径 %s 的 asset target 不变",
    async (path) => {
      const response = await fetchPath(path);

      expect(response.status).toBe(200);
      expect(requestedAssetPath()).toBe(path);
    },
  );

  it.each(["/robots.txt", "/favicon.ico", "/assets/app.js", "/landing/"])(
    "保持静态资源路径 %s 的 asset target 不变",
    async (path) => {
      const response = await fetchPath(path);

      expect(response.status).toBe(200);
      expect(requestedAssetPath()).toBe(path);
    },
  );

  // 空集 = 本组对拍失活（ADR-0007 Addendum #2 的「空集即红」用到这里）。真把最后一条单段应用
  // 路由删了，这条会红，提醒的是「顺手把下面那组对拍也删掉」而不是「静默放行」。
  it("路由目录里确实有单段应用路由可供对拍", () => {
    expect(SINGLE_SEGMENT_APP_ROUTES.length).toBeGreaterThan(0);
  });

  it.each(SINGLE_SEGMENT_APP_ROUTES)(
    "把单段应用路由 /%s 原样交还 ASSETS，不当作 locale root 吞掉",
    async (segment) => {
      const response = await fetchPath(`/${segment}`);

      expect(response.status).toBe(200);
      expect(response.headers.get("Location")).toBeNull();
      expect(requestedAssetPath()).toBe(`/${segment}`);
    },
  );

  it.each(["/zh-cn", "/de", "/EN-us", "/es-419"])(
    "把形状像 locale 的单段路径 %s 仍按未发布 locale root 302 回 /",
    async (path) => {
      const response = await fetchPath(path);

      expect(response.status).toBe(302);
      expect(response.headers.get("Location")).toBe("/");
      expect(assetFetch).not.toHaveBeenCalled();
    },
  );

  // 🔴 逐字遍历发布清单的上游全集，不挑样本：手挑样本正是 `fil-PH`（三字母语言子标签）
  // 漏网的原因——形状判据只写了两字母，`/fil-PH` 于是穿到 ASSETS 去渲染 SPA 壳，成了
  // 「本地化 URL 下的英文副本」，恰是 URL 契约明令禁止的那一态。加语言只改
  // `packages/i18n-locales` 一处（ADR-0094），这条断言让本文件跟着自动生效。
  it.each(SUPPORTED_LOCALES)(
    "把受支持 locale 的单段 root /%s 当 locale root 处理",
    async (locale) => {
      const response = await fetchPath(`/${locale}`);

      if (locale === DEFAULT_LOCALE) {
        expect(response.status).toBe(308);
        expect(response.headers.get("Location")).toBe("/");
        return;
      }
      if (isLandingReadyLocale(locale)) {
        expect(response.status).toBe(200);
        expect(requestedAssetPath()).toBe(`/${locale}/`);
        return;
      }
      expect(response.status).toBe(302);
      expect(response.headers.get("Location")).toBe("/");
      // 关键：**没有**把 `/{locale}` 原样转交 ASSETS（那就是在本地化 URL 上发英文 SPA 壳）。
      expect(assetFetch).not.toHaveBeenCalled();
    },
  );
});
