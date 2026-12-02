// 更早历史（ADR-0028「本地历史」，SIGO-287）：本地 VT 只留近期历史；窗格滚到本地顶端后，用 core 的
// `terminal.read lines=N` 补拉更早的输出，显示成只读、明确标出来源的纯文本区。core 不按偏移分页，「读取更多」
// 就是从底部往上多读一段、再按内容对齐（earlier-history.ts）。只在本地 VT 路径出现；Host 路径的历史本来就完整。
import type { TerminalReference } from "@sigo/terminals/contract";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";

import { Button } from "../../ui/index.ts";
import { readEarlierHistory, type EnvironmentClient } from "../environment/environment-api.ts";
import {
  alignEarlierHistory,
  EARLIER_ANCHOR_LINES,
  type EarlierHistory,
} from "./local-vt/earlier-history.ts";
import type { ViewerConnection } from "./terminal-session-types.ts";

/** 第一次多读这么多行，每次「读取更多」再加这么多。 */
const EARLIER_BATCH_LINES = 2000;
/** core 一次最多读这么多行历史（与 `/api/terminal/history` 的上限一致）。 */
const MAX_EARLIER_LINES = 50_000;

type Phase =
  | { readonly kind: "idle" }
  /** 不是本地 VT 路径，或在备用屏：没有要补拉的。 */
  | { readonly kind: "unsupported" }
  | { readonly kind: "loading"; readonly batch: number }
  | { readonly kind: "error"; readonly batch: number }
  | {
      readonly kind: "ready";
      readonly batch: number;
      readonly history: EarlierHistory;
      /** core 给的比要的少：已经读到 core 最早的输出，或已到一次读取的上限。 */
      readonly exhausted: boolean;
    };

/** 读一段更早历史：先取本地最旧几行做锚（取到即 `started`），再让 core 从底部往上多读 `batch` 行。 */
async function loadEarlier(
  connection: RefObject<ViewerConnection | null>,
  client: EnvironmentClient,
  reference: TerminalReference,
  batch: number,
  signal: AbortSignal,
  started: () => void,
): Promise<Phase> {
  const anchor = await connection.current?.localVt?.oldestLines(EARLIER_ANCHOR_LINES);
  if (!anchor) return { kind: "unsupported" };
  if (signal.aborted) return { kind: "idle" };
  started();
  const lines = Math.min(MAX_EARLIER_LINES, anchor.scrollback + batch);
  const text = await readEarlierHistory(client, reference, lines, signal);
  const history = alignEarlierHistory(text, anchor.lines, anchor.scrollback + anchor.rows);
  const read = text.split("\n").length;
  return {
    kind: "ready",
    batch,
    history,
    exhausted: read < lines + anchor.rows || lines >= MAX_EARLIER_LINES,
  };
}

interface EarlierHistoryProps {
  /** 视口已在本地历史顶上（滚到顶，或没有历史时又往上滚了一下）。 */
  readonly atTop: boolean;
  readonly connection: RefObject<ViewerConnection | null>;
  readonly client: EnvironmentClient;
  readonly reference: TerminalReference;
}

export function TerminalEarlierHistory({
  atTop,
  connection,
  client,
  reference,
}: EarlierHistoryProps) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [dismissed, setDismissed] = useState(false);
  const body = useRef<HTMLPreElement>(null);
  // 离开顶端就收起并清空：下次到顶按那时的本地历史重新对齐（期间本地历史可能已被裁掉一段）。
  if (!atTop && dismissed) setDismissed(false);
  if (!atTop && phase.kind !== "idle") setPhase({ kind: "idle" });
  const wanted = atTop && !dismissed;
  const batch = "batch" in phase ? phase.batch : EARLIER_BATCH_LINES;
  const pending = wanted && (phase.kind === "idle" || phase.kind === "loading");

  // client、reference 每次渲染可能是新对象：读取只跟「要不要读、读多少」走。
  const load = useEffectEvent((signal: AbortSignal, started: () => void) =>
    loadEarlier(connection, client, reference, batch, signal, started),
  );
  useEffect(() => {
    if (!pending) return;
    const controller = new AbortController();
    const started = () => {
      if (!controller.signal.aborted) setPhase({ kind: "loading", batch });
    };
    load(controller.signal, started).then(
      (next) => {
        if (!controller.signal.aborted) setPhase(next);
      },
      () => {
        if (!controller.signal.aborted) setPhase({ kind: "error", batch });
      },
    );
    return () => controller.abort();
  }, [pending, batch]);

  // 新读到的内容接在本地最旧一行之上：停在最底下，往上读。
  const shown = phase.kind === "ready" ? phase.history : undefined;
  useLayoutEffect(() => {
    const element = body.current;
    if (shown && element) element.scrollTop = element.scrollHeight;
  }, [shown]);

  if (!wanted || phase.kind === "idle" || phase.kind === "unsupported") return null;
  const loading = phase.kind === "loading";
  return (
    <section
      aria-label="更早历史"
      data-terminal-earlier=""
      className="absolute inset-x-2 top-2 z-10 grid max-h-[50%] grid-rows-[auto_minmax(0,1fr)] gap-1 rounded-control border border-line bg-surface-card p-2 pr-12 shadow-lift"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-label font-medium text-fg">更早历史</h2>
        <p role="status" aria-live="polite" className="flex-1 text-label text-fg-muted">
          {statusText(phase)}
        </p>
        {phase.kind === "error" && (
          <Button type="button" size="small" onClick={() => setPhase({ kind: "loading", batch })}>
            重试
          </Button>
        )}
        {phase.kind === "ready" && !phase.exhausted && (
          <Button
            type="button"
            size="small"
            onClick={() => setPhase({ kind: "loading", batch: batch + EARLIER_BATCH_LINES })}
          >
            读取更多
          </Button>
        )}
        <Button type="button" size="small" disabled={loading} onClick={() => setDismissed(true)}>
          收起
        </Button>
      </div>
      {shown && shown.lines.length > 0 && (
        <pre
          ref={body}
          tabIndex={0}
          aria-label="更早历史的纯文本"
          className="min-h-0 overflow-auto font-mono text-body-sm whitespace-pre text-fg-muted"
        >
          {shown.lines.join("\n")}
        </pre>
      )}
    </section>
  );
}

function statusText(phase: Phase): string {
  if (phase.kind === "loading") return "正在从 core 读取更早的输出…";
  if (phase.kind === "error") return "更早历史读取失败，本地历史不受影响。";
  if (phase.kind !== "ready") return "";
  const { history, exhausted } = phase;
  if (!history.lines.length) return "core 里没有更早的输出了。";
  const source = `core 保存的纯文本，只读，共 ${history.lines.length} 行${exhausted ? "，已到最早处" : ""}。`;
  return history.aligned ? source : `${source}未能与本地历史对齐，内容可能与下方重复。`;
}
