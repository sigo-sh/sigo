import { botThreadLink, siglaSiteOrigin, WorkersAiSpeechTranscriber } from "@sigla/bot/server";

import { deploymentNetworkOf } from "../../platform/hlInfo";
import { readTelegramBotConfig } from "../../platform/telegram";
import { OwnerChannel } from "../ownerChannel";
import { recordPushOutcome } from "../pushes";
import type { OwnerKernel } from "./OwnerKernel";

/** Channel（ADR-0306，SIGLA-2467）：Telegram 私聊 topic 里的对话，入站经 `ThinkAgentRuntime` 起 Run、审批与 App 同一个用例服务。 */
export function wireChannel(k: OwnerKernel): OwnerChannel {
  const { env } = k;
  return new OwnerChannel({
    db: () => k.db,
    ownerId: () => k.ownerId(),
    telegram: () => readTelegramBotConfig(env),
    identities: env.TELEGRAM_IDENTITY,
    linkedChat: (chatId) => k.connectors.telegramConnectionOf(chatId) !== null,
    heldElsewhere: (ownerId, fromId) =>
      env.BOT_OWNER.getByName(ownerId).channel().holdsTelegramIdentity(fromId),
    markNeedsReauth: (chatId) => k.connectors.markTelegramNeedsReauth(chatId),
    submit: (botId, text, channelUntrusted) => {
      k.router.attach(botId);
      return k.runtime.submit(
        botId,
        // 入口记 telegram（ADR-0320 §8，SIG-80）：这一轮的交易写永不闸内自动，转手机审批
        { text, source: "user", entry: "telegram", channelUntrusted },
        crypto.randomUUID(),
      );
    },
    transcriber: () => (env.AI === undefined ? null : new WorkersAiSpeechTranscriber(env.AI)),
    background: (event, work) => {
      k.background(event, work);
    },
    reply: async (run) => {
      const bot = k.db.bots.get(run.botId);
      if (run.lastMessageId === null || bot === null) return null;
      const messages = await k.threads.transcriptOf(bot);
      return messages.find((message) => message.id === run.lastMessageId) ?? null;
    },
    abort: (botId, runId) => k.runtime.abort(botId, runId),
    // 绑定后的第一条入站消息（ADR-0306 §12，SIGLA-2472）：所有者级安全提示，点开进该连接（解绑在那里）
    channelStarted: async (chatId) => {
      const connectionId = k.connectors.telegramConnectionOf(chatId);
      if (connectionId === null) return;
      const outcome = await k.pushes
        .channelStartedNotice("telegram", connectionId, new Date().toISOString())
        .catch(() => "failed" as const);
      recordPushOutcome(k.metrics, outcome, "channel_started", k.ownerId());
    },
    // 没送达 Telegram 的那一轮（ADR-0306 §5，SIGLA-2472）：照正常推送规则补一条 App 推送
    replyUndelivered: async (run) => {
      const outcome = await k.pushes
        .channelReplyUndelivered(run, "telegram")
        .catch(() => "failed" as const);
      recordPushOutcome(k.metrics, outcome, "channel_reply_undelivered", k.ownerId());
    },
    threadLink: (botId, messageId) =>
      botThreadLink(siglaSiteOrigin(deploymentNetworkOf(env)), { botId, messageId }),
    // Telegram 审批按钮（SIGLA-2471，ADR-0306 §7）：结算端 `telegram`，与 App 答卡同一个用例服务
    answerApproval: async (botId, approvalId, approved) => {
      const answer = await k.approvals.answer(botId, approvalId, approved, "telegram");
      console.warn(
        JSON.stringify({
          event: "approval_answered",
          user_id: k.ownerId(),
          client: "telegram",
          outcome: answer.ok ? answer.approval.status : answer.error,
        }),
      );
      return answer;
    },
    // 资金写推到手机（ADR-0306 §7 / ADR-0197）
    pushToPhone: async (approval) => {
      const outcome = await k.pushes.channelApproval(approval).catch(() => "failed" as const);
      recordPushOutcome(k.metrics, outcome, "channel_approval", k.ownerId());
    },
    // 审批卡按钮到点失效（review S2）：一次性 schedule，跨驱逐照样到点
    armCardExpiry: (approvalId, atMs) => k.scheduler.telegramCardExpiries.arm(approvalId, atMs),
    now: () => new Date(),
  });
}
