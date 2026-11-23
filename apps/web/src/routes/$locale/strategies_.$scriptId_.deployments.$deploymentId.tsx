import { createFileRoute } from "@tanstack/react-router";

// 部署页（SIGLA-1882，稿 `web-deployment`）：一个模拟 / 实盘部署的运行情况与生命周期操作，返回所属策略页。
export const Route = createFileRoute("/$locale/strategies_/$scriptId_/deployments/$deploymentId")({
  head: () => ({ meta: [{ title: "Deployment | Sigla" }] }),
});
