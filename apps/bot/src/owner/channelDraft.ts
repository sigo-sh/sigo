/**
 * Telegram 流式草稿（ADR-0306 §8，SIGLA-2469）：Channel 发起的一轮在生成中，用 `sendMessageDraft` 把在途回复推给所有者。
 * - 开头推一个空草稿 =「Thinking…」占位，带 `can_stop`（客户端显示停止按钮）；
 * - 文字来自 Think 的流式事件（`persisted` 全文 + 之后的 `delta`），节流：两次推送至少隔 `minIntervalMs`，上一次没回来不发下一次；
 * - 草稿 30 秒过期：内容没变也每 `refreshMs` 重推一次（长 tool 调用期间不消失）；
 * - 429 按 `retry_after` 推迟下一次（草稿可丢，不补发旧内容）；
 * - 403（所有者拉黑了 bot）→ 停推、交给 `onBlocked`（停用身份 + `needs_reauth`，SIGLA-2473）；
 * - 草稿只显示当前这一段（超过 4096 的回复，落定时才按段落切成多条）。草稿里的链接一律不放行（白名单要到收尾才知道全集）。
 * https://core.telegram.org/bots/api#sendmessagedraft
 */
import { renderTelegramMarkdown, splitTelegramText, type TelegramText } from "@sigla/bot/server";
import type { TelegramBotApi } from "@sigla/connectors/server";

export interface DraftTiming {
  readonly minIntervalMs: number;
  readonly refreshMs: number;
}

/** 节流 1 秒；草稿 30 秒过期，留 10 秒余量刷新。 */
export const DRAFT_TIMING: DraftTiming = { minIntervalMs: 1_000, refreshMs: 20_000 };

const NO_LINKS: ReadonlySet<string> = new Set();
const EMPTY: TelegramText = { text: "", entities: [] };

/** Run id（UUID）→ 稳定的非零 31 位草稿 id：停止 update 只带 `draft_id`，DO 驱逐后也能按 Run id 重算比对。 */
export function draftIdOf(runId: string): number {
  const head = Number.parseInt(runId.replace(/-/g, "").slice(0, 8), 16);
  const id = Number.isSafeInteger(head) ? head % 0x7fffffff : 0;
  return id === 0 ? 1 : id;
}

export class TelegramDraftStream {
  readonly draftId: number;
  readonly botId: string;
  private readonly api: TelegramBotApi;
  private readonly chatId: string;
  private readonly messageThreadId: number;
  private readonly timing: DraftTiming;
  private readonly onBlocked: () => void;
  private persisted = "";
  private streamed = "";
  private sentText: string | null = null;
  private lastSentAt = Number.NEGATIVE_INFINITY;
  private notBefore = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private timerDue = 0;
  private inFlight: Promise<void> | null = null;
  private closed = false;

  constructor(input: {
    readonly api: TelegramBotApi;
    readonly chatId: string;
    readonly messageThreadId: number;
    readonly runId: string;
    readonly botId: string;
    readonly timing?: DraftTiming;
    /** 草稿推送回 403：所有者拉黑了 bot。 */
    readonly onBlocked?: () => void;
  }) {
    this.api = input.api;
    this.chatId = input.chatId;
    this.messageThreadId = input.messageThreadId;
    this.draftId = draftIdOf(input.runId);
    this.botId = input.botId;
    this.timing = input.timing ?? DRAFT_TIMING;
    this.onBlocked = input.onBlocked ?? (() => undefined);
  }

  /** 立即推「Thinking…」占位。 */
  start(): void {
    this.arm(0);
  }

  update(update: { readonly kind: "persisted" | "delta"; readonly text: string }): void {
    if (this.closed) return;
    if (update.kind === "persisted") {
      this.persisted = update.text;
      this.streamed = "";
    } else {
      this.streamed += update.text;
    }
    this.arm(Math.max(this.lastSentAt + this.timing.minIntervalMs, this.notBefore) - Date.now());
  }

  /** 落定前调：停掉节流与刷新，等在途那次推送回来（避免草稿晚于定稿到达）。 */
  async close(): Promise<void> {
    this.closed = true;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    await this.inFlight;
  }

  /** 定一个 `delay` 后的推送；已有更早的就不动。 */
  private arm(delay: number): void {
    if (this.closed) return;
    const due = Date.now() + Math.max(0, delay);
    if (this.timer !== null) {
      if (this.timerDue <= due) return;
      clearTimeout(this.timer);
    }
    this.timerDue = due;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush();
    }, due - Date.now());
  }

  private current(): TelegramText {
    const text = `${this.persisted}${this.streamed}`.trim();
    return splitTelegramText(renderTelegramMarkdown(text, NO_LINKS)).at(-1) ?? EMPTY;
  }

  private flush(): void {
    if (this.closed) return;
    if (this.inFlight !== null) {
      // 上一次还没回来：回来后自然会再排（见 finally）
      return;
    }
    const draft = this.current();
    const now = Date.now();
    const wait = Math.max(this.lastSentAt + this.timing.minIntervalMs, this.notBefore) - now;
    if (wait > 0) {
      this.arm(wait);
      return;
    }
    if (draft.text === this.sentText && now - this.lastSentAt < this.timing.refreshMs) {
      this.arm(this.lastSentAt + this.timing.refreshMs - now);
      return;
    }
    this.inFlight = this.api
      .sendMessageDraft(this.chatId, {
        draftId: this.draftId,
        text: draft.text,
        entities: draft.entities,
        messageThreadId: this.messageThreadId,
        canStop: true,
      })
      .then((outcome) => {
        this.lastSentAt = Date.now();
        this.sentText = draft.text;
        if (outcome.kind === "rate_limited") {
          this.notBefore = this.lastSentAt + (outcome.retryAfterSeconds ?? 1) * 1000;
        }
        if (outcome.kind === "blocked" && !this.closed) {
          this.closed = true;
          this.onBlocked();
        }
      })
      .catch(() => undefined)
      .finally(() => {
        this.inFlight = null;
        if (this.closed) return;
        // 内容在等待期间变了就按节流再推，否则到点刷新
        const changed = this.current().text !== this.sentText;
        this.arm(
          changed
            ? Math.max(this.lastSentAt + this.timing.minIntervalMs, this.notBefore) - Date.now()
            : this.lastSentAt + this.timing.refreshMs - Date.now(),
        );
      });
  }
}
