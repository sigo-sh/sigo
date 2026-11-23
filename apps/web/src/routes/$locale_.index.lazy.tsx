import { createLazyFileRoute } from "@tanstack/react-router";

import { LocaleLandingPage } from "@/pages/landing/LocaleLandingPage";

export const Route = createLazyFileRoute("/$locale_/")({ component: LocaleLandingPage });
