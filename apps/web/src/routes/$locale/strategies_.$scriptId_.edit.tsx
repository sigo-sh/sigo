import { createFileRoute } from "@tanstack/react-router";

// 直接编辑规则（SIG-210，spec §14.8）：策略页 How it trades → Edit rules。不经 AI 改最新的结构化版本，保存即新版本。
export const Route = createFileRoute("/$locale/strategies_/$scriptId_/edit")({
  head: () => ({ meta: [{ title: "Edit rules | Sigla" }] }),
});
