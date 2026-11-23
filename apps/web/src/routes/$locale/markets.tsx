import { createFileRoute } from "@tanstack/react-router";

import { validateMarketsSearch } from "@/pages/markets/marketsSearch";

export const Route = createFileRoute("/$locale/markets")({
  validateSearch: validateMarketsSearch,
  head: () => ({ meta: [{ title: "Markets | Sigla" }] }),
});
