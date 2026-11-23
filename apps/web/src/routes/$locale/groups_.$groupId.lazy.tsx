import { createLazyFileRoute } from "@tanstack/react-router";

import { GroupPage } from "@/pages/messages/group/GroupPage";

export const Route = createLazyFileRoute("/$locale/groups_/$groupId")({
  component: GroupPage,
});
