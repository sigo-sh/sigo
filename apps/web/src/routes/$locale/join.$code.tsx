import { createFileRoute } from "@tanstack/react-router";

// 仅 head()（server-safe）。邀请深链落地页（SIGLA-1389）；component 在 join.$code.lazy.tsx。
export const Route = createFileRoute("/$locale/join/$code")({
  head: () => ({ meta: [{ title: "You are invited | Sigla" }] }),
});
