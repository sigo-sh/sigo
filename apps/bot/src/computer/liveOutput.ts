import {
  COMPUTER_LIVE_FRAME_MAX_CHARS,
  type ComputerOutputChunk,
} from "@sigla/execution-target/server";

/**
 * 实时尾部输出的聚合器（SIGLA-2197）：容器按 chunk 吐输出，直接一 chunk 一帧会把 WS 打爆，也会让 `BotComputer` → `BotOwner`
 * 的 RPC 抖动。这里按时间窗合并（缺省 100 ms），每帧只发尾部 `maxFrameChars` 个字符；发送串成一条链，保证 `seq` 与到达顺序
 * 一致（跨 RPC 不保证顺序，客户端还有 seq 去重兜底）。`close()` 等最后一帧发完才返回——模型结果与实时流都以它为准收尾。
 */
export interface ComputerLiveRelayOptions {
  /** 合并窗口（毫秒）。 */
  readonly intervalMs?: number;
  /** 单帧文本上限。 */
  readonly maxFrameChars?: number;
  /** 未发出的待发文本上限（只留尾部；客户端只显示最后几行）。 */
  readonly maxPendingChars?: number;
  readonly send: (chunk: ComputerOutputChunk) => Promise<void>;
  /** 发送失败只记日志，不影响命令本身。 */
  readonly onError?: (error: unknown) => void;
}

const DEFAULT_INTERVAL_MS = 100;
const DEFAULT_MAX_PENDING_CHARS = 8_000;

export class ComputerLiveRelay {
  private readonly toolCallId: string;
  private readonly options: Required<Omit<ComputerLiveRelayOptions, "onError">> & {
    readonly onError: (error: unknown) => void;
  };
  private pending = "";
  private timer: ReturnType<typeof setTimeout> | undefined;
  private seq = 0;
  /** 上一帧的发送；下一帧挂它后面，保证顺序。 */
  private chain: Promise<void> = Promise.resolve();

  constructor(toolCallId: string, options: ComputerLiveRelayOptions) {
    this.toolCallId = toolCallId;
    this.options = {
      intervalMs: options.intervalMs ?? DEFAULT_INTERVAL_MS,
      maxFrameChars: options.maxFrameChars ?? COMPUTER_LIVE_FRAME_MAX_CHARS,
      maxPendingChars: options.maxPendingChars ?? DEFAULT_MAX_PENDING_CHARS,
      send: options.send,
      onError:
        options.onError ??
        ((error) => {
          console.error(
            JSON.stringify({
              event: "computer_live_output_failed",
              error: error instanceof Error ? error.name : "unknown",
            }),
          );
        }),
    };
  }

  push(text: string): void {
    if (text === "") return;
    this.pending = (this.pending + text).slice(-this.options.maxPendingChars);
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      this.enqueue();
    }, this.options.intervalMs);
  }

  /** 停表、发掉剩余文本，并等已排队的帧全部送出。 */
  async close(): Promise<void> {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.enqueue();
    await this.chain;
  }

  private enqueue(): void {
    if (this.pending === "") return;
    const chunk = this.pending.slice(-this.options.maxFrameChars);
    this.pending = "";
    const frame: ComputerOutputChunk = { toolCallId: this.toolCallId, seq: this.seq, chunk };
    this.seq += 1;
    this.chain = this.chain.then(() =>
      this.options.send(frame).catch((error: unknown) => {
        this.options.onError(error);
      }),
    );
  }
}
