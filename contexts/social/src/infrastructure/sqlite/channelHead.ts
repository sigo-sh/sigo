import type { ChannelHead } from "../../domain/social.types";
import type { ChannelStorage } from "./sqlStorage";

/** 读同步头（健康检查与握手共用）。schema 未就绪时抛错——调用方应先跑迁移。 */
export function readChannelHead(storage: ChannelStorage): ChannelHead {
  const row = storage.sql
    .exec<{ version: number; reset_version: number; last_seq: number }>(
      "SELECT version, reset_version, last_seq FROM channel_head WHERE id = 1",
    )
    .one();
  return { version: row.version, resetVersion: row.reset_version, lastSeq: row.last_seq };
}
