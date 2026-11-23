import { createLazyFileRoute } from "@tanstack/react-router";

import { StrategiesPage } from "@/pages/strategies/list/StrategiesPage";

export const Route = createLazyFileRoute("/$locale/strategies")({ component: StrategiesPage });
