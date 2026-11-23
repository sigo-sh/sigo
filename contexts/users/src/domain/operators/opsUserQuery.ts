// 运营台按一个查询词找用户（用户查询页、绑定运营账号、审计 / 访问日志按目标筛选、任命 moderator，SIGLA-2345 / 2347）。
import { checkUsernameInput } from "../userRules";

export type OpsUserMatch = "address" | "userId" | "username";

export interface OpsUserQuery {
  readonly by: OpsUserMatch;
  readonly value: string;
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/**
 * 自动识别查法：0x + 40 hex = 地址，UUID = userId，其余按用户名（可带 `@`）。
 * 不是合法用户名形状（长度 / 字符）= null——这样的词不可能是任何人的用户名，不用再查库。
 */
export function opsUserQueryOf(raw: string): OpsUserQuery | null {
  const q = raw.trim();
  if (ADDRESS.test(q)) return { by: "address", value: q.toLowerCase() };
  if (UUID.test(q)) return { by: "userId", value: q.toLowerCase() };
  const username = checkUsernameInput(q.replace(/^@/, ""));
  return username.ok ? { by: "username", value: username.username } : null;
}
