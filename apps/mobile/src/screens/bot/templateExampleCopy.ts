// 模板示例对话的 bot 回报文案（SIGLA-1953，同 web SIGLA-1952）：`@sigla/bot` 的 TEMPLATE_EXAMPLE_THREADS 是 en-US 源文兼 msgid，这里用同一字面量
// 走 lingui 宏抽进 catalog；逐字一致由单测钉住。routine 输入复用 `TEMPLATE_COPY[key].task`，不另抄。
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

export const TEMPLATE_EXAMPLE_REPLY_COPY: Readonly<Record<string, MessageDescriptor>> = {
  "morning_brief-2": msg`**Overnight:** BTC held above $104k and ETH led the majors, up 3.4%. Funding stayed mild across the board, so nobody is paying much to stay in.\n\n**Your positions:** your ETH long is 38% from liquidation and your SOL short is 27% away — both comfortable.\n\n**Headlines:** spot ETF inflows picked up again, and Hyperliquid volume hit a new weekly high.`,
  "risk_watch-2": msg`Your margin ratio just crossed **0.8**. The ETH long is doing most of the damage: price slipped 4% in the last hour, and it is now 9% from liquidation.\n\nNo open orders would add to the risk. Adding margin or trimming the ETH long would give you room; I’ll check again in 5 minutes.`,
  "trade_review-2": msg`A green week: **+$842** net across 23 fills, almost all of it from BTC.\n\n- SOL lost $214 over 9 fills — most were quick re-entries after a stop-out.\n- You paid $96 in funding holding the ETH long through two positive-funding days.\n- Your best trades were the ones you held more than a day.`,
};
