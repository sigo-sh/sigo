import { createFileRoute } from "@tanstack/react-router";

// 仅 head()（server-safe）。窄屏专属详情页（SIGLA-1361）；component 在 outcomes_.$slug.lazy.tsx。
// `_` 转义：outcomes.tsx 已是叶子路由，不借它当 layout 嵌套（同 vaults_.$vaultAddress 的约定）。

export const Route = createFileRoute("/$locale/outcomes_/$slug")({
  head: () => ({
    meta: [
      { title: "Outcomes | Sigla" },
      { name: "description", content: "Sigla outcomes market." },
    ],
  }),
});
