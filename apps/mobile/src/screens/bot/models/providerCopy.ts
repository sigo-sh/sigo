// 服务商的说明文案。能力（上限类型、域名）来自目录，这里只管怎么说：上限提示写这家实际能做到的，编程套餐只有 Kimi、GLM 需要说明。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { ModelProvider } from "@sigla/agent-tooling";
import { providerCatalog } from "@sigla/model-access/shell";

export function useProviderCopy(): (provider: ModelProvider) => {
  readonly description: string;
  readonly spendLimit: string;
  /** null = 这家没有编程套餐的问题。 */
  readonly codingPlan: string | null;
  /** 订阅套餐的风险说明（ADR-0287 §1）；null = 按量付费的服务商，说明限额的 `spendLimit` 才适用。 */
  readonly planRisk: string | null;
} {
  const { t, i18n } = useLingui();

  const description = (provider: ModelProvider): string => {
    switch (provider) {
      case "anthropic":
        return t`Claude models, direct from Anthropic.`;
      case "openai":
        return t`GPT models, direct from OpenAI.`;
      case "openrouter":
        return t`One key for models from many makers.`;
      case "deepseek":
        return t`DeepSeek V4 models at low cost.`;
      case "kimi":
        return t`Kimi K3 models from Moonshot AI.`;
      case "glm":
        return t`GLM models from Z.ai.`;
      case "opencode_go":
        return t`Run bots on your OpenCode Go subscription.`;
      case "custom":
        return t`Any OpenAI-compatible service. Not tested by Sigla.`;
    }
  };

  const codingPlan = (provider: ModelProvider): string | null => {
    switch (provider) {
      case "kimi":
        return t`Use a pay-as-you-go key from Kimi’s platform. Kimi Code subscription keys won’t work.`;
      case "glm":
        return t`Use a pay-as-you-go key. GLM Coding Plan keys won’t work.`;
      default:
        return null;
    }
  };

  const spendLimit = (provider: ModelProvider): string => {
    // 自定义端点没有目录信息：只能提醒在服务那边设上限
    if (provider === "custom")
      return t`Set a spending limit with the service behind this endpoint.`;
    const { spendLimit: hint, label: name } = providerCatalog(provider);
    switch (hint) {
      case "per_key":
        return t`Set a spending limit on this key when you create it.`;
      case "per_project_hard":
        return t`Set a hard limit on a project, then create this key in it. Limits can take a while to apply.`;
      case "per_workspace":
        return t`Set a spend limit on a workspace, then create this key in it. The default workspace can’t have a limit.`;
      case "project_budget":
        return i18n._(
          msg({
            message: `Set a project budget on ${ph({ name })}’s platform. ${ph({ name })} doesn’t say usage stops at the budget, so keep your balance small too.`,
          }),
        );
      case "none":
        return i18n._(
          msg({
            message: `Only top up a small amount. ${ph({ name })} doesn’t document a hard spending limit.`,
          }),
        );
    }
  };

  const planRisk = (provider: ModelProvider): string | null =>
    provider === "opencode_go"
      ? t`This uses your OpenCode Go subscription, which is built for coding agents. Sigla sends requests from shared servers, so OpenCode may limit or block this key. You accept that risk.`
      : null;

  return (provider) => ({
    planRisk: planRisk(provider),
    description: description(provider),
    spendLimit: spendLimit(provider),
    codingPlan: codingPlan(provider),
  });
}
