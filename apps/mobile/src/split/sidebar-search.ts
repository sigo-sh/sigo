import type { TerminalReference } from "@sigo/terminals/contract";

import type { ComputerInbox } from "../inbox/account-inbox-feed.ts";
import { folderName, isOffline } from "../inbox/inbox-view.ts";

// 侧栏顶部「跳转到终端或 Space」（IPadSplit）：在账号下各电脑的 Inbox 里找终端（含 helper 和
// 没有上报状态的降级终端），在「我的电脑」里找电脑。真实 Space 先按电脑浏览，搜索不索引全部电脑的布局
// （SIGO-201），所以 Space 仍只命中电脑。

export interface TerminalHit {
  reference: TerminalReference;
  title: string;
  /** 工作目录最后一段；右栏副标题用，不代表 Space。 */
  folder: string | undefined;
  computerName: string;
  offline: boolean;
}

export interface ComputerHit {
  id: string;
  name: string;
  offline: boolean;
}

export interface SidebarSearchResult {
  terminals: TerminalHit[];
  computers: ComputerHit[];
}

function matches(query: string, ...fields: (string | null)[]) {
  return fields.some((field) => field?.toLocaleLowerCase("en-US").includes(query));
}

/** Case-insensitive match across title, directory, terminal address, and computer name; empty query returns no results. */
export function searchSidebar(
  inboxes: readonly ComputerInbox[],
  rawQuery: string,
): SidebarSearchResult {
  const query = rawQuery.trim().toLocaleLowerCase("en-US");
  if (!query) return { terminals: [], computers: [] };
  const terminals: TerminalHit[] = [];
  const computers: ComputerHit[] = [];
  for (const inbox of inboxes) {
    const { computer } = inbox;
    const offline = isOffline(inbox);
    if (matches(query, computer.name))
      computers.push({ id: computer.id, name: computer.name, offline });
    const listed = [
      ...(inbox.inbox?.entries ?? []).map(({ reference, title, cwd }) => ({
        reference,
        title,
        cwd,
      })),
      ...(inbox.inbox?.fallback ?? []).map(({ reference, title }) => ({
        reference,
        title,
        cwd: null,
      })),
    ];
    for (const { reference, title, cwd } of listed)
      if (matches(query, title, cwd, reference.address, computer.name))
        terminals.push({
          reference,
          title,
          folder: folderName(cwd) || undefined,
          computerName: computer.name,
          offline,
        });
  }
  return { terminals, computers };
}
