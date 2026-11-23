import { createFileRoute } from "@tanstack/react-router";

import { buildStaticTradeSeo } from "@/pages/trade/document-title/tradeSeo";

// 仅 head()（server-safe）。component=TradePage 在 $.lazy.tsx，客户端按需加载，
// 使 prerender 服务端不加载 TradePage 的重模块图。
//
// splat 路由（ADR-0024）：`_splat` = HL coin 字符串原文（裸 coin / `BASE/QUOTE` / `dex:coin`）。

export const Route = createFileRoute("/$locale/trade/$")({
  // 同步 head()：title/desc 从 coin（_splat）+ locale 派生。
  head: ({ params }) => {
    const coin = params._splat ?? "";
    const seo = buildStaticTradeSeo(params.locale, coin);
    return {
      meta: [
        { title: seo.title },
        { name: "description", content: seo.description },
        { property: "og:title", content: seo.title },
        { name: "twitter:title", content: seo.title },
      ],
    };
  },
});
