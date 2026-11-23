import { createFileRoute, notFound } from "@tanstack/react-router";

import { isSettingsSection } from "@/pages/settings/settingsModel";

// component=SettingsPage 在 settings.$section.lazy.tsx（客户端按需加载）
export const Route = createFileRoute("/$locale/settings/$section")({
  beforeLoad: ({ params }) => {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router 约定：throw notFound() 触发 not-found
    if (!isSettingsSection(params.section)) throw notFound();
  },
  head: () => ({ meta: [{ title: "Settings | Sigla" }] }),
});
