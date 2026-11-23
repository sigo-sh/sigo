// Bot 线程的界面文案（SIGLA-1656）：被拒原因、Run 状态 / 失败原因 / 来源。服务端只给封闭的原因码，provider 原文永不上屏。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import {
  STRATEGY_TOOL_NAMES,
  WEB_TOOL_NAMES,
  type RunSource,
  type StrategyToolName,
  type WebToolName,
} from "@sigla/agent-tooling";
import type { ChatRejectReason, DesktopCommandInputMetadata } from "@sigla/bot";
import { SHOW_SETTING_TOOL, THREAD_SEARCH_TOOL } from "@sigla/bot/shell";
import { LIST_ROUTINES_TOOL } from "@sigla/routines/shell";
import { isOneOf } from "@sigla/shared-kernel";
import type { HlReadToolName } from "@sigla/trade-execution";
import { HL_READ_TOOL_NAMES } from "@sigla/trade-execution/shell";

export function useChatRejectMessage(): (reason: ChatRejectReason) => string {
  const { t } = useLingui();
  return (reason) => {
    switch (reason) {
      case "no_credential":
        return t`Connect a model before chatting with your bot.`;
      case "invalid_key":
        return t`Your API key stopped working. Replace it under Models, then send again.`;
      case "out_of_credit":
        return t`Your API key is out of credit. Top up or raise the spending limit with your provider, then send again.`;
      case "allowance_exhausted":
        return t`You’ve reached today’s usage limit. Your bots can reply again after it resets.`;
      case "hosted_unavailable":
        return t`Your bot is busy right now. Try again in a few minutes, or use your own API key to keep going.`;
      case "owner_storage_full":
        return t`Bot storage is full. Delete bots or files you no longer need to keep chatting.`;
      case "service_unavailable":
        return t`Bot couldn’t verify your sign-in right now. Try again in a moment.`;
    }
  };
}

export function useRunSourceLabel(): (source: RunSource) => string {
  const { t } = useLingui();
  return (source) => {
    switch (source) {
      case "routine":
        return t({ message: "Routine", context: "bot-run-source" });
      case "desktop_command":
        return t({ message: "Your computer", context: "bot-run-source" });
      case "user":
        return t({ message: "You", context: "bot-run-source" });
    }
  };
}

/**
 * 后台命令结束唤起的输入消息（SIGLA-2256，ADR-0277 §6）：按「你的电脑」来源展示结局，不显示给模型看的那段英文提示。
 * 没有投影（镜像里那条已清掉）只说结束了。
 */
export function useDesktopCommandInputText(): (
  input: DesktopCommandInputMetadata | null,
) => string {
  const { t, i18n } = useLingui();
  return (input) => {
    if (input === null) return t`A background command on your computer ended.`;
    if (input.state !== "exited") return t`A background command on your computer was stopped.`;
    const code = String(input.exitCode ?? 0);
    return i18n._(
      msg({
        message: `A background command on your computer finished with exit code ${ph({ code })}.`,
      }),
    );
  };
}

/** 运行详情里 tool 的人话名（SIGLA-1657；SIGLA-1659 加网页类）：按 tool 名穷举，新增 tool 时 tsc 逼着补文案；未知名字原样显示。 */
export function useResearchToolLabel(): (tool: string) => string {
  const { t } = useLingui();
  const labels: Record<
    | HlReadToolName
    | WebToolName
    | StrategyToolName
    | typeof LIST_ROUTINES_TOOL
    | typeof THREAD_SEARCH_TOOL
    | typeof SHOW_SETTING_TOOL,
    string
  > = {
    hl__get_account: t`Account overview`,
    hl__get_markets: t`Market overview`,
    hl__get_market: t`Market detail`,
    hl__get_orders: t`Orders`,
    hl__get_trade_history: t`Trade history`,
    hl__get_candles: t`Candles`,
    hl__get_portfolio_performance: t`Portfolio performance`,
    hl__get_trader: t`Trader overview`,
    hl__get_leaderboard: t`Top traders`,
    web_search: t`Web search`,
    fetch_url: t`Read web page`,
    get_strategy_guide: t`Strategy script guide`,
    list_strategies: t`Strategy scripts`,
    get_strategy: t`Strategy script`,
    save_strategy_version: t`Save strategy version`,
    run_backtest: t`Backtest`,
    list_custom_observations: t`Observations`,
    get_custom_observation: t`Observation`,
    save_custom_observation: t`Save observation`,
    list_routines: t`Routines`,
    thread_search: t`Conversation search`,
    show_setting: t`Open settings`,
  };
  return (tool) =>
    isOneOf(HL_READ_TOOL_NAMES, tool) ||
    isOneOf(WEB_TOOL_NAMES, tool) ||
    isOneOf(STRATEGY_TOOL_NAMES, tool) ||
    tool === LIST_ROUTINES_TOOL ||
    tool === THREAD_SEARCH_TOOL ||
    tool === SHOW_SETTING_TOOL
      ? labels[tool]
      : // 按需读 skill（SIGLA-2480，ADR-0307）：运行详情里一行
        tool === "read_skill"
        ? t`Read skill`
        : tool;
}
