import { createLazyFileRoute } from "@tanstack/react-router";

import { ReferralsPage } from "@/pages/referrals/ReferralsPage";

export const Route = createLazyFileRoute("/$locale/referrals")({
  component: ReferralsPage,
});
