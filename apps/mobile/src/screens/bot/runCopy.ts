// Run 状态 / 失败原因的界面文案（SIGLA-1656 起在 chat/chatCopy，SIGLA-1660 上提到 bot/：线程运行详情与 Routine 详情共用）。
import { useLingui } from "@lingui/react/macro";

import type { RunFailureReason, RunStatus } from "@sigla/agent-tooling";

export function useRunFailureMessage(): (reason: RunFailureReason) => string {
  const { t } = useLingui();
  return (reason) => {
    switch (reason) {
      case "invalid_key":
        return t`The API key was rejected.`;
      case "out_of_credit":
        return t`The API key is out of credit.`;
      case "allowance_exhausted":
        return t`You reached today’s usage limit. The reply so far is kept.`;
      case "rate_limited":
        return t`Your provider rate limited this key.`;
      case "plan_limit_reached":
        return t`Your subscription plan reached its usage limit. It resets on its own, so try again later.`;
      case "model_error":
        return t`The model returned an error.`;
      case "tool_budget_exceeded":
        return t`The bot used up its tool budget for this run.`;
      case "timeout":
        return t`The run took too long and was stopped.`;
      case "cancelled":
        return t`The run was cancelled.`;
      case "internal":
        return t`Something went wrong on Sigla’s side.`;
    }
  };
}

export function useRunStatusLabel(): (status: RunStatus) => string {
  const { t } = useLingui();
  return (status) => {
    switch (status) {
      case "running":
        return t({ message: "Running", context: "bot-run-status" });
      case "succeeded":
        return t({ message: "Completed", context: "bot-run-status" });
      case "failed":
        return t({ message: "Failed", context: "bot-run-status" });
      case "cancelled":
        return t({ message: "Cancelled", context: "bot-run-status" });
    }
  };
}
