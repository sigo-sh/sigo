import { createLazyFileRoute } from "@tanstack/react-router";

import { GroupInvitePage } from "@/pages/messages/group/GroupInvitePage";

export const Route = createLazyFileRoute("/$locale/groups_/invite/$token")({
  component: GroupInvitePage,
});
