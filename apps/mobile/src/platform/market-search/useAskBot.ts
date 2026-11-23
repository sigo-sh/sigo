// 「Ask Bot：原话」（统一搜索，SIGLA-2080）：进默认 bot 的对话，原话预填进输入栏、不自动发出。
// 记下 `ask` 意图后去 Bot tab，由 Bot tab 已有的补执行（`useResumePendingBotIntent`）在会话就绪、列表到手时
// 选默认 bot（没有才建一个）进对话——登录 / 建钱包 / SIWE 各态都走同一条路，不另写一套会话判定。
// 访客先过登录门（同访客首页的懒登录）：门开在 Bot tab 上，建钱包等后续页 push 在它上面；关掉门即作废意图。
import { useRouter } from "expo-router";

import { clearPendingBotIntent, setPendingBotIntent } from "@sigla/bot/shell";

import { useAuthGateBranch } from "../auth/AuthGate";
import { useAccountGate } from "../trading-write-intent/accountGate";

export function useAskBot(): (text: string) => void {
  const router = useRouter();
  const branch = useAuthGateBranch();
  const { requestLogin } = useAccountGate();
  return (text) => {
    setPendingBotIntent({ kind: "ask", text });
    router.navigate("/(tabs)/bot");
    if (branch.kind !== "guest") return;
    void requestLogin().then((outcome) => {
      // 关掉 / 呈现失败 / 已有门在场 ⇒ 没去登录：意图作废。completed / navigate（去建钱包页）都保留。
      if (outcome.status !== "confirmed") clearPendingBotIntent();
    });
  };
}
