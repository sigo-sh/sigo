import { createFileRoute } from "@tanstack/react-router";

// Sigla App 下载页（ADR-0207 §3）；component 在 pair.lazy.tsx。
export const Route = createFileRoute("/$locale/pair")({
  head: () => ({ meta: [{ title: "Get the Sigla App | Sigla" }] }),
});
