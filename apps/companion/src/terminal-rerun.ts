import {
  isWriteOutcomeUnknown,
  type CoreSession,
  type CoreSessions,
} from "@sigo/environment/server";
import { layoutShowsTerminal, readLayout, replaceTerminal } from "@sigo/layout/server";
import type { TerminalReference } from "@sigo/terminals/contract";
import { rerunTerminal, TerminalUnavailable } from "@sigo/terminals/server";

/** 一次重新运行（起新终端、换布局、清旧记录）等 core 的上限；与发起它的请求生命周期无关。 */
const RERUN_TIMEOUT_MS = 15_000;
/** 收回或清理单个终端时等 core 的上限。 */
const CLEANUP_TIMEOUT_MS = 10_000;

/**
 * 重新运行已退出的程序（SIGO-110）：旧终端仍在布局里才起新终端，并让显示它的窗格改显示新终端；
 * 换布局失败或旧终端已不在布局（被关掉、被另一处的重新运行抢先替换）时收回新终端；换好后把旧的
 * 已结束终端从 core 目录移除，目录不累积。同一个旧终端的并发请求合并成一次，都拿到同一个新地址。
 * 一旦开始就做完，不随某个请求中止：半途停下会留下没进布局的终端。
 */
export class TerminalReruns {
  readonly #pending = new Map<string, Promise<string>>();
  readonly #coreSessions: CoreSessions;
  readonly #environmentId: string;

  constructor(coreSessions: CoreSessions, environmentId: string) {
    this.#coreSessions = coreSessions;
    this.#environmentId = environmentId;
  }

  /** 新终端的地址；旧终端不存在、还在运行或已不在布局里时抛 `TerminalUnavailable`。 */
  rerun(reference: TerminalReference): Promise<string> {
    const key = JSON.stringify([reference.environmentId, reference.coreId, reference.address]);
    const pending = this.#pending.get(key);
    if (pending) return pending;
    const started = rerunInLayout(this.#coreSessions, this.#environmentId, reference).finally(() =>
      this.#pending.delete(key),
    );
    this.#pending.set(key, started);
    return started;
  }
}

async function rerunInLayout(
  coreSessions: CoreSessions,
  environmentId: string,
  reference: TerminalReference,
): Promise<string> {
  const signal = AbortSignal.timeout(RERUN_TIMEOUT_MS);
  const { core, address } = await rerunTerminal(
    coreSessions,
    environmentId,
    reference,
    signal,
    async (core) =>
      layoutShowsTerminal((await readLayout(core.documents(signal))).value, reference.address),
  );
  let replaced;
  try {
    replaced = await replaceTerminal(core.documents(signal), reference.address, address);
  } catch (error) {
    if (!isWriteOutcomeUnknown(error)) await removeTerminal(core, address);
    throw error;
  }
  if (!replaced) {
    await removeTerminal(core, address);
    throw new TerminalUnavailable();
  }
  // 旧终端已没有窗格显示它：从目录移除，免得每重新运行一次就多一条已结束记录。
  await removeTerminal(core, reference.address);
  return address;
}

/** kill 并移出目录；尽力而为，失败不掩盖调用方的结果。 */
async function removeTerminal(core: CoreSession, address: string) {
  try {
    await core.kill(address, AbortSignal.timeout(CLEANUP_TIMEOUT_MS));
  } catch {
    // core 断开时终端也随之不可达；调用方照常收到原来的结果或错误。
  }
}
