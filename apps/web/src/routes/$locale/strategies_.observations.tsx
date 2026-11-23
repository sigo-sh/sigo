import { createFileRoute } from "@tanstack/react-router";

// 观察点库（SIG-211，spec §14.9）：所有者自己的自定义观察点，名下各条策略都能取用。`id` = 打开时选中哪一条（策略页观察点区的
// 自定义行直接带过来）；缺省选第一条。
export const Route = createFileRoute("/$locale/strategies_/observations")({
  validateSearch: (search: Record<string, unknown>): { id?: string } => {
    const id = search["id"];
    return typeof id === "string" && id !== "" ? { id } : {};
  },
  head: () => ({ meta: [{ title: "Observations | Sigla" }] }),
});
