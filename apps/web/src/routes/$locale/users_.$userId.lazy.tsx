import { createLazyFileRoute } from "@tanstack/react-router";

import { PublicUserPage } from "@/pages/users/PublicUserPage";

export const Route = createLazyFileRoute("/$locale/users_/$userId")({ component: PublicUserPage });
