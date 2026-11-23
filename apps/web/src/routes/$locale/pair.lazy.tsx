import { createLazyFileRoute } from "@tanstack/react-router";

import { PairDownloadPage } from "@/pages/pair-download/PairDownloadPage";

export const Route = createLazyFileRoute("/$locale/pair")({
  component: PairDownloadPage,
});
