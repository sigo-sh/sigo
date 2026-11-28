import type { CoreCandidate, CoreSelectOutcome, CoreSource, CoreState } from "../contract.ts";
import {
  coreSocketPathSchema,
  listCoreCandidates,
  reportCores,
  saveCoreSelection,
} from "./core-source.ts";

// core 选择（「首次启动」的「更改」、「连不上 core」的「换一个 socket」）：Companion 经本机主人 API 提供。
// 选择写进状态目录，Companion 每次连接按「HC_SOCKET → 保存的选择 → 本机扫描」重新取来源。

/** 来源本身就是本机扫描时，候选直接用这次扫描的结果，不再扫第二遍。 */
function scannedBy(source: CoreSource): { scanned?: readonly string[] } {
  return source.kind === "scanned" ? { scanned: source.sockets } : {};
}

export interface CoreChoiceOptions {
  stateDirectory: string;
  /** 此刻的 core 来源（固定列表时恒为 explicit）。 */
  source: () => Promise<CoreSource>;
  /** 选择写入后调用：中止连向旧 core 的流，下次连接重新取来源。 */
  onSelect: (socket: string) => void;
}

export class CoreChoice {
  readonly #options: CoreChoiceOptions;

  constructor(options: CoreChoiceOptions) {
    this.#options = options;
  }

  async state(signal?: AbortSignal): Promise<CoreState> {
    const source = await this.#options.source();
    const [current, candidates] = await Promise.all([
      reportCores(source, signal),
      listCoreCandidates({ ...scannedBy(source), ...(signal && { signal }) }),
    ]);
    return { current, candidates };
  }

  /**
   * 保存选择。只接受本机扫描到的候选；core 由 HC_SOCKET 或启动参数固定时保存也不会生效，直接拒绝。
   * 选中的 core 此刻连不上也照样保存，由「连不上 core」页提示并允许再改选。`input` 是外部输入，
   * 不是绝对路径时抛 `TypeError`。
   */
  async select(input: string): Promise<CoreSelectOutcome> {
    const socket = coreSocketPathSchema.safeParse(input);
    if (!socket.success) throw new TypeError("Invalid core socket.");
    const source = await this.#options.source();
    if (source.kind === "explicit") return "explicit";
    const candidates: CoreCandidate[] = await listCoreCandidates(scannedBy(source));
    if (!candidates.some((candidate) => candidate.socket === socket.data)) return "not_found";
    saveCoreSelection(this.#options.stateDirectory, socket.data);
    this.#options.onSelect(socket.data);
    return "selected";
  }
}
