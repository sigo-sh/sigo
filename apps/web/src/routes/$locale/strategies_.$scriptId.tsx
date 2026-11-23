import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/$locale/strategies_/$scriptId")({
  head: () => ({ meta: [{ title: "Strategy | Sigla" }] }),
});
