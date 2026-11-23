import { createRootRoute } from "@tanstack/react-router";

import { ASSET_LOGO_ORIGIN } from "@sigla/asset-branding";

import { RootDocument } from "@/boot/RootDocument";
import { apiBaseUrl } from "@/platform/shell/env";

import "@/App.css";
import "@/style/global.css";

const API_PRECONNECT_LINKS = apiBaseUrl
  ? [{ rel: "preconnect", href: apiBaseUrl, crossOrigin: "anonymous" as const }]
  : [];

const ASSET_LOGO_PRECONNECT_LINK = {
  rel: "preconnect",
  href: ASSET_LOGO_ORIGIN,
  crossOrigin: "anonymous" as const,
};

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      {
        name: "viewport",
        content:
          "width=device-width, initial-scale=1.0, user-scalable=no, minimum-scale=1.0, maximum-scale=1.0",
      },
      {
        title: "Sigla - Personal Trading Agent on Hyperliquid",
      },
      { name: "keywords", content: "Sigla,Personal Trading Agent,AI Trading Agent,Hyperliquid" },
      {
        name: "description",
        content:
          "Your personal AI trading agent on Hyperliquid. Your keys never leave your hands. Incubated by Amber Group.",
      },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      { rel: "icon", href: "/favicon.svg" },
      ASSET_LOGO_PRECONNECT_LINK,
      ...API_PRECONNECT_LINKS,
    ],
  }),
  shellComponent: RootDocument,
});
