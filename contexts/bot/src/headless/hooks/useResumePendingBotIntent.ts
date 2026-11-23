// 登录后补执行被登录门拦下的 Bot 动作（ADR-0239 §9；SIGLA-1952 web / SIGLA-1953 mobile，SIG-22 合并下沉）：
// bot 会话就绪、列表到手时取走意图一次。
// - 发消息：进默认 bot（最近聊过的，否则第一个）的对话并自动发出；还没有 bot 就先建一个名为 `Sigla Bot` 的空白 bot
//   （不带 Routine，不额外花额度）。
// - Ask Bot（mobile 统一搜索，SIGLA-2080）：同样进默认 bot（没有就先建），原话只预填、不发出。
// - 启用模板：照常实例化，建好进该 bot。
// 入口先声明能处理什么（`kinds` + 本壳上架模板的文案解析器），不能处理的意图不取、原样留在 store 等别的入口。
// 补执行只能等会话 + 列表这两样外部状态到齐，故用 effect；取走即清，不会补执行两次。
import { useEffect, useEffectEvent } from "react";

import { DEFAULT_BOT_NAME, defaultComposerBot } from "../../domain/calculators/defaultBot";
import { randomBotAvatar } from "../../domain/value-objects/botAvatar";
import type { BotView } from "../../domain/value-objects/chatProtocol";
import type { BotOwnerSession } from "../../infrastructure/client/botRuntime";
import {
  PENDING_BOT_INTENT_TTL_MS,
  takePendingBotIntent,
  usePendingBotIntent,
  type PendingBotIntent,
  type PendingBotIntentKind,
} from "./pendingBotIntent";
import { useCreateBot } from "./useBots";
import type { TemplateInstantiationClient } from "./useInstantiateTemplate";
import { useStartTemplate, type TemplateCopyResolver } from "./useStartTemplate";

/** 进 bot 对话时带的草稿：`send` = 进去即自动发出，否则只预填。 */
export interface ResumeDraft {
  readonly text: string;
  readonly send: boolean;
}

export function useResumePendingBotIntent({
  session,
  bots,
  ttlMs = PENDING_BOT_INTENT_TTL_MS,
  kinds,
  templateCopy,
  templateClient,
  open,
  onFailed,
}: {
  /** 可补执行时的会话；未就绪 / 入口不在眼前传 null。 */
  readonly session: BotOwnerSession | null;
  /** 只传后台对账完的列表（ADR-0240），否则 undefined。 */
  readonly bots: readonly BotView[] | undefined;
  readonly ttlMs?: number;
  /** 本入口能处理的意图种类。 */
  readonly kinds: readonly PendingBotIntentKind[];
  /** 本壳上架模板的文案；返回 undefined 的模板意图视为不能处理。 */
  readonly templateCopy: TemplateCopyResolver;
  /** routines 发布的模板实例化客户端（`TEMPLATE_INSTANTIATION_CLIENT`）。 */
  readonly templateClient: TemplateInstantiationClient<unknown>;
  readonly open: (botId: string, draft?: ResumeDraft) => void;
  /** 建 bot / 实例化失败（壳出 toast / notify）。 */
  readonly onFailed: () => void;
}): { readonly resuming: boolean } {
  const intent = usePendingBotIntent();
  const create = useCreateBot(session);
  const template = useStartTemplate(session, templateCopy, templateClient);

  const accepts = (candidate: PendingBotIntent) =>
    kinds.includes(candidate.kind) &&
    (candidate.kind !== "template" || templateCopy(candidate.templateKey) !== undefined);

  const resume = useEffectEvent((available: readonly BotView[]) => {
    const taken = takePendingBotIntent({ ttlMs, accepts });
    if (taken === null) return;
    if (taken.kind === "template") {
      template.start(taken.templateKey, (botId) => open(botId), onFailed);
      return;
    }
    const draft: ResumeDraft = { text: taken.text, send: taken.kind === "send" };
    // 发消息与 Ask Bot 都进默认 bot（一 bot 一线程，不为一句话另建 bot 堆空 bot）；只有发不发的区别
    const target = defaultComposerBot(available);
    if (target !== undefined) {
      open(target.botId, draft);
      return;
    }
    create.mutate(
      { name: DEFAULT_BOT_NAME, instructions: "", avatar: randomBotAvatar() },
      { onSuccess: (bot) => open(bot.botId, draft), onError: onFailed },
    );
  });

  useEffect(() => {
    if (intent === null || session === null || bots === undefined) return;
    resume(bots);
  }, [intent, session, bots]);

  // 取走前（等会话 / 列表）与建 bot / 实例化途中都算补执行中：列表先别画空态，免得闪一下再跳进对话。
  // 本入口不能处理的意图会一直留在 store，不能算补执行中，否则首页永远停在加载态。
  return {
    resuming: (intent !== null && accepts(intent)) || create.isPending || template.isPending,
  };
}
