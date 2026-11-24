import { drizzle } from "drizzle-orm/d1";

import * as schema from "./schema.js";

/** Worker 内每个请求按 binding 打开；D1 是 binding，不持有跨请求连接。 */
export function openDatabase(d1: D1Database) {
  return drizzle(d1, { schema });
}

export type Database = ReturnType<typeof openDatabase>;
