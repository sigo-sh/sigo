// ⌘K 的「Message @x」意图（SIGLA-2140）：命中 `message @handle`（也接受不带 @）时直接找人并给出进私信的入口。
// 与交易员搜索共用 server 搜索与同一套行投影，不另建第二条找人链路。
import { useTraderSearch } from "@sigla/users";

import { publicUserSource } from "@/platform/users/publicUserSource";

import { searchTraderOf, type CommandTrader } from "./commandTraders";

const MESSAGE_COMMAND = /^\s*message\s+@?([a-zA-Z0-9_-]{1,128})\s*$/i;

export interface CommandMessageMatch {
  readonly handle: string;
}

export function parseMessageCommand(query: string): CommandMessageMatch | null {
  const match = MESSAGE_COMMAND.exec(query);
  const handle = match?.[1];
  return handle === undefined ? null : { handle };
}

export interface CommandMessageModel {
  readonly handle: string | null;
  readonly trader: CommandTrader | null;
  readonly pending: boolean;
}

export function useCommandMessage(query: string): CommandMessageModel {
  const command = parseMessageCommand(query);
  const source = publicUserSource();
  const search = useTraderSearch(source, command?.handle ?? "", command !== null);
  const row = command === null ? undefined : search.rows.find((item) => item.user !== null);
  return {
    handle: command?.handle ?? null,
    trader: row === undefined ? null : searchTraderOf(row),
    pending: search.isFetching,
  };
}
