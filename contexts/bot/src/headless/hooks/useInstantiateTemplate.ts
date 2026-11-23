// 模板实例化的 mutation（POST /bots/from-template）。实例化是组合根的用例（建 Bot + 授予 + 官方 skill + Routine，ADR-0327 规则四）；模板 Routine 那一半的
// HTTP 形状与失败归一归 routines（`TEMPLATE_INSTANTIATION_CLIENT`，壳交进来，SIG-234），这里只管会话与刷新。
import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { TemplateKey } from "../../domain/value-objects/enums";
import type { BotOwnerSession } from "../../infrastructure/client/botRuntime";
import { decodeBotView } from "../../infrastructure/client/botWire";
import { withOwnerSession } from "../../infrastructure/client/ownerSession";
import { useBotRuntime } from "../providers/botRuntimeSlot";

/** 模板实例化：设备时区 + 按 App locale 翻好的文案。 */
export interface FromTemplateInput {
  readonly templateKey: TemplateKey;
  readonly timeZone: string;
  readonly copy: {
    readonly name: string;
    readonly instructions: string;
    readonly routineName: string;
    readonly task: string;
  };
}

/**
 * 模板实例化的客户端（routines 发布、壳交进来）：发请求并解回建好的 bot、会话错误的形状、失败归一（`F` = routines 的失败码）、设备时区。
 */
export interface TemplateInstantiationClient<F> {
  instantiate<TBot>(
    origin: string,
    accessToken: string,
    input: FromTemplateInput,
    decodeBot: (value: unknown) => TBot | null,
  ): Promise<{ readonly bot: TBot }>;
  sessionError(kind: "unavailable" | "session_invalid" | "superseded"): Error;
  isSessionInvalid(error: unknown): boolean;
  failureOf(error: unknown): F | null;
  deviceTimeZone(): string;
}

/** 模板实例化：建好的 bot 进列表，Routine 组一并刷（Routine 列表的 key 前缀归 routines，这里按前缀刷）。 */
export function useInstantiateTemplate<F>(
  session: BotOwnerSession | null | undefined,
  client: TemplateInstantiationClient<F>,
) {
  const runtime = useBotRuntime();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: FromTemplateInput) =>
      withOwnerSession(runtime, session, {
        run: (origin, accessToken) => client.instantiate(origin, accessToken, input, decodeBotView),
        error: (kind) => client.sessionError(kind),
        isSessionInvalid: (error) => client.isSessionInvalid(error),
      }),
    onSettled: async () => {
      // bot 列表的 key 前缀（chat/useBots 的 `botsKey`）与 Routine 组的 key 前缀；兄弟面不互引，按前缀刷
      await queryClient.invalidateQueries({ queryKey: ["bot-bots"] });
      await queryClient.invalidateQueries({ queryKey: ["bot-routines"] });
    },
  });
}
