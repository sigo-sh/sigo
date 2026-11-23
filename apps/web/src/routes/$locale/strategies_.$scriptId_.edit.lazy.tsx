import { createLazyFileRoute } from "@tanstack/react-router";

import { RuleEditorPage } from "@/pages/strategies/detail/rules/RuleEditorPage";

export const Route = createLazyFileRoute("/$locale/strategies_/$scriptId_/edit")({
  component: RuleEditorPage,
});
