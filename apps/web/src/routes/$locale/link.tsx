import { createFileRoute } from "@tanstack/react-router";

// 外链中转（SIGLA-2146）：私信气泡点链接先进这里确认真实域名，再从按钮打开目标站。
export const Route = createFileRoute("/$locale/link")({
  validateSearch: (search: Record<string, unknown>): { url: string } => ({
    url: typeof search["url"] === "string" ? search["url"] : "",
  }),
  head: () => ({ meta: [{ title: "Leaving Sigla | Sigla" }] }),
});
