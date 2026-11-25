import {
  coreSocketPathSchema,
  listCoreCandidates,
  reportCores,
  resolveCoreSource,
  saveCoreSelection,
  type CoreCandidate,
  type CoreReport,
  type CoreSource,
} from "@sigo/environment/server";

// 桌面的 core 选择：「首次启动」页的「更改」和「连不上 core」页的「换一个 socket」都经这里。
// 选择写进状态目录，工作台和托管的 Companion 用同一个来源（HC_SOCKET → 保存的选择 → 本机扫描）。

/** 渲染进程看到的 core 状态：当前来源及其可达性，以及本机扫描到的候选。 */
export interface DesktopCoreState {
  current: CoreReport;
  candidates: CoreCandidate[];
}

/** 来源本身就是本机扫描时，候选直接用这次扫描的结果，不再扫第二遍。 */
function scannedBy(source: CoreSource): { scanned?: readonly string[] } {
  return source.kind === "scanned" ? { scanned: source.sockets } : {};
}

export type CoreSelectOutcome = "selected" | "explicit" | "not_found";

export class CoreChoice {
  readonly #stateDirectory: string;
  readonly #onSelect: () => void;

  /** `onSelect` 在选择写入后调用：通知托管的 Companion 下次连接重新取来源，并重新载入工作台。 */
  constructor(stateDirectory: string, onSelect: () => void) {
    this.#stateDirectory = stateDirectory;
    this.#onSelect = onSelect;
  }

  async state(): Promise<DesktopCoreState> {
    const source = await resolveCoreSource(this.#stateDirectory);
    const [current, candidates] = await Promise.all([
      reportCores(source),
      listCoreCandidates(scannedBy(source)),
    ]);
    return { current, candidates };
  }

  /**
   * 保存选择。只接受本机扫描到的候选；设了 HC_SOCKET 时保存也不会生效，直接拒绝。
   * 选中的 core 此刻连不上也照样保存，由「连不上 core」页提示并允许再改选。
   */
  async select(input: unknown): Promise<CoreSelectOutcome> {
    // 渲染进程送来的 socket 是外部输入，先收窄成绝对路径。
    const socket = coreSocketPathSchema.safeParse(input);
    if (!socket.success) throw new Error("Invalid core socket.");
    const source = await resolveCoreSource(this.#stateDirectory);
    if (source.kind === "explicit") return "explicit";
    const candidates = await listCoreCandidates(scannedBy(source));
    if (!candidates.some((candidate) => candidate.socket === socket.data)) return "not_found";
    saveCoreSelection(this.#stateDirectory, socket.data);
    this.#onSelect();
    return "selected";
  }
}
