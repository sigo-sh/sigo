import { isAbsolute } from "node:path";

import {
  listCoreCandidates,
  reportCores,
  resolveCoreSource,
  saveCoreSelection,
  type CoreCandidate,
  type CoreReport,
} from "@sigo/environment/server";
import { z } from "zod";

// 桌面的 core 选择：「首次启动」页的「更改」和「连不上 core」页的「换一个 socket」都经这里。
// 选择写进状态目录，工作台和托管的 Companion 用同一个来源（HC_SOCKET → 保存的选择 → 本机扫描）。

/** 渲染进程看到的 core 状态：当前来源及其可达性，以及本机扫描到的候选。 */
export interface DesktopCoreState {
  current: CoreReport;
  candidates: CoreCandidate[];
}

/** 渲染进程送来的 socket：外部输入，先收窄成绝对路径。 */
const selectedSocketSchema = z.string().min(1).max(4096).refine(isAbsolute);

export type CoreSelectOutcome = "selected" | "explicit" | "not_found";

export class CoreChoice {
  readonly #stateDirectory: string;
  readonly #onSelect: () => Promise<void>;

  /** `onSelect` 在选择写入后调用：让工作台和托管的 Companion 一起切到新 core。 */
  constructor(stateDirectory: string, onSelect: () => Promise<void>) {
    this.#stateDirectory = stateDirectory;
    this.#onSelect = onSelect;
  }

  async state(): Promise<DesktopCoreState> {
    const [current, candidates] = await Promise.all([
      resolveCoreSource(this.#stateDirectory).then((source) => reportCores(source)),
      listCoreCandidates(),
    ]);
    return { current, candidates };
  }

  /**
   * 保存选择。只接受本机扫描到的候选；设了 HC_SOCKET 时保存也不会生效，直接拒绝。
   * 选中的 core 此刻连不上也照样保存，由「连不上 core」页提示并允许再改选。
   */
  async select(input: unknown): Promise<CoreSelectOutcome> {
    const socket = selectedSocketSchema.safeParse(input);
    if (!socket.success) throw new Error("Invalid core socket.");
    const source = await resolveCoreSource(this.#stateDirectory);
    if (source.kind === "explicit") return "explicit";
    const candidates = await listCoreCandidates();
    if (!candidates.some((candidate) => candidate.socket === socket.data)) return "not_found";
    saveCoreSelection(this.#stateDirectory, socket.data);
    await this.#onSelect();
    return "selected";
  }
}
