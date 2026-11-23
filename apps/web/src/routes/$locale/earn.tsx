import { createFileRoute } from "@tanstack/react-router";

import { validateEarnSearch } from "@/pages/earn/earnSearch";

export const Route = createFileRoute("/$locale/earn")({
  validateSearch: validateEarnSearch,
  head: () => ({ meta: [{ title: "Earn | Sigla" }] }),
});
