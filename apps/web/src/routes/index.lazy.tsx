import { createLazyFileRoute } from "@tanstack/react-router";

import { RootLandingPage } from "@/pages/landing/RootLandingPage";

export const Route = createLazyFileRoute("/")({ component: RootLandingPage });
