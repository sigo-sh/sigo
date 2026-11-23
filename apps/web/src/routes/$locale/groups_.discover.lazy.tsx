import { createLazyFileRoute } from "@tanstack/react-router";

import { GroupDirectoryPage } from "@/pages/messages/group/GroupDirectoryPage";

export const Route = createLazyFileRoute("/$locale/groups_/discover")({
  component: GroupDirectoryPage,
});
