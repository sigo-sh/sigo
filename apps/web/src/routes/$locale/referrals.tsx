import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/$locale/referrals")({
  head: () => ({ meta: [{ title: "Referrals | Sigla" }] }),
});
