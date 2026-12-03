// 工作台的选中态（ADR-0028，SIGO-290）：本机终端走本地呈现时，Space / Tab 的选中放在 React 之外的同步 store。
// 入口（侧栏、Tab 栏、Inbox、命令面板、导航快捷键、浏览器前进后退）都经窗口交接的 `open()`；能就地呈现时，
// 在同一个处理函数里写这里、命令画布切场景，路由更新跟在后面。侧栏每行、标签栏每个标签只订阅「自己是否选中」。
// React-free：只是一个带订阅的值，React 一侧用 useSyncExternalStore 读。
import type { WindowWorkspaceTarget } from "./window-scene.ts";

/** 就地呈现后的选择：哪台电脑、哪个 core 的哪个 Space、哪个标签（Space 没有标签时为 undefined）。 */
export interface WorkbenchChoice {
  readonly environmentId: string;
  readonly coreId: string;
  readonly spaceId: string;
  readonly tabId: string | undefined;
  /**
   * 新场景里将获得焦点的终端（地址，同一台电脑同一个 core）：Inbox 行在点击这一帧就按它高亮。工作区登记好
   * 焦点终端后撤掉（`settleFocus`），之后 Inbox 跟随焦点终端。
   */
  readonly terminal?: string | undefined;
}

/**
 * 就地呈现的结果（ADR-0028）：
 * - 目标：已在这个调用栈里切好画面与选中态，返回补全了标签的目标；
 * - `"holding"`：本机终端正在按新尺寸重画（≤150 ms，SIGO-299），画面与选择都不动，重画完由工作区自己再开一次；
 * - `"waiting"`：远程终端的第一屏还没到（全系统唯一的等待），主区保留旧画面，到了由工作区自己再开一次；
 * - `"pending"`：目标所在的工作区还没挂上或布局还没读到，挂上、读到后由工作区 `offer` 再试；
 * - `{ failure }`：目标已删除或工作台连接中断，交接以这句话失败。
 */
export type PresentResult =
  | WindowWorkspaceTarget
  | "holding"
  | "waiting"
  | "pending"
  | { readonly failure: string };

/** 一个工作区（一台电脑上的一个 core）的就地呈现入口。 */
export type WorkbenchPresenter = (
  target: WindowWorkspaceTarget,
  focus: "output" | undefined,
) => PresentResult;

function presenterKey(environmentId: string, coreId: string) {
  return JSON.stringify([environmentId, coreId]);
}

export class WorkbenchSelection {
  #choice: WorkbenchChoice | undefined;
  readonly #presenters = new Map<string, WorkbenchPresenter>();
  #navigating = 0;
  readonly #listeners = new Set<() => void>();

  choice = (): WorkbenchChoice | undefined => this.#choice;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  choose(choice: WorkbenchChoice): void {
    const current = this.#choice;
    if (
      current?.environmentId === choice.environmentId &&
      current.coreId === choice.coreId &&
      current.spaceId === choice.spaceId &&
      current.tabId === choice.tabId &&
      current.terminal === choice.terminal
    )
      return;
    this.#choice = choice;
    this.#notify();
  }

  /** 工作区已登记新场景的焦点终端：Inbox 改跟焦点终端，撤掉点击时带的提示。 */
  settleFocus(): void {
    const current = this.#choice;
    if (!current?.terminal) return;
    const { environmentId, coreId, spaceId, tabId } = current;
    this.#choice = { environmentId, coreId, spaceId, tabId };
    this.#notify();
  }

  clear(): void {
    if (!this.#choice) return;
    this.#choice = undefined;
    this.#notify();
  }

  /**
   * 挂着的工作区各自登记就地呈现（本机 core 全部常挂，ADR-0028）；返回注销函数。注销的正是被选中的工作区时
   * 清掉选择，退回按地址显示。
   */
  register(environmentId: string, coreId: string, presenter: WorkbenchPresenter): () => void {
    const key = presenterKey(environmentId, coreId);
    this.#presenters.set(key, presenter);
    return () => {
      if (this.#presenters.get(key) !== presenter) return;
      this.#presenters.delete(key);
      if (this.#choice?.environmentId === environmentId && this.#choice.coreId === coreId)
        this.clear();
    };
  }

  /** 交给目标所在的工作区就地呈现；那个工作区还没挂上时为 `"pending"`。 */
  present(target: WindowWorkspaceTarget, focus?: "output"): PresentResult {
    const presenter = this.#presenters.get(presenterKey(target.environmentId, target.coreId));
    return presenter ? presenter(target, focus) : "pending";
  }

  /** 就地呈现后的地址更新还没落定：期间地址里的旧 Space 不算新的选择。 */
  get navigating(): boolean {
    return this.#navigating > 0;
  }

  track(navigation: Promise<unknown>): void {
    this.#navigating += 1;
    const settle = () => {
      this.#navigating -= 1;
    };
    void navigation.then(settle, settle);
  }

  #notify() {
    for (const listener of this.#listeners) listener();
  }
}

interface SpaceKey {
  readonly environmentId: string;
  readonly coreId: string;
  readonly spaceId: string;
}

/** 一个 Space 是否被就地呈现选中；没有就地呈现的选择时为 undefined（调用方按地址判断）。 */
export function choiceSelectsSpace(
  choice: WorkbenchChoice | undefined,
  space: SpaceKey,
): boolean | undefined {
  if (!choice) return undefined;
  return (
    choice.environmentId === space.environmentId &&
    choice.coreId === space.coreId &&
    choice.spaceId === space.spaceId
  );
}

/** 同一 Space 里的一个标签是否被就地呈现选中；没有就地呈现的选择、或选择不在这个 Space 时为 undefined。 */
export function choiceSelectsTab(
  choice: WorkbenchChoice | undefined,
  space: SpaceKey,
  tabId: string,
): boolean | undefined {
  if (!choiceSelectsSpace(choice, space) || !choice?.tabId) return undefined;
  return choice.tabId === tabId;
}

interface TerminalKey {
  readonly environmentId: string;
  readonly coreId: string;
  readonly address: string;
}

/** Inbox 里一个终端是否是就地呈现后将获得焦点的那个；没有这个提示时为 undefined（调用方按焦点终端判断）。 */
export function choiceSelectsTerminal(
  choice: WorkbenchChoice | undefined,
  terminal: TerminalKey,
): boolean | undefined {
  if (!choice?.terminal) return undefined;
  return (
    choice.environmentId === terminal.environmentId &&
    choice.coreId === terminal.coreId &&
    choice.terminal === terminal.address
  );
}
