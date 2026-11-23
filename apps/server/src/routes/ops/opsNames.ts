/**
 * 运营台队列 / 详情的名字字典（SIGLA-2344）：把举报、申诉里出现的用户 ID、群 ID、运营人员 ID 换成可读名字，
 * 页面不用逐条再查。用户名经 users 的运营用户目录读 USER_DB，群名经 social 的运营群读端读群目录投影，
 * 运营人员名来自目录。查不到的 ID 不出现在字典里（页面回落显示 ID）。
 */
import type { Context } from "hono";

import { createD1OpsGroupReader, type OpsGroupName } from "@sigla/social/server";
import { createD1OpsUserDirectory, type OpsUserName } from "@sigla/users/server";

import type { ServerEnv } from "../../bindings";
import { opsDirectory, socialDatabase } from "./opsHttp";

export interface OpsNames {
  readonly users: Readonly<Record<string, OpsUserName>>;
  readonly groups: Readonly<Record<string, OpsGroupName>>;
  readonly operators: Record<string, string>;
}

function distinct(ids: Iterable<string | null | undefined>): string[] {
  const set = new Set<string>();
  for (const id of ids) if (typeof id === "string" && id !== "") set.add(id);
  return [...set];
}

export async function opsNamesFor(
  c: Context<ServerEnv>,
  input: {
    readonly userIds: Iterable<string | null | undefined>;
    readonly groupIds: Iterable<string | null | undefined>;
    readonly operatorIds: Iterable<string | null | undefined>;
  },
): Promise<OpsNames> {
  const userDb = c.env.USER_DB;
  const directory = opsDirectory(c).directory;
  const operators: Record<string, string> = {};
  const [users, groups] = await Promise.all([
    userDb
      ? createD1OpsUserDirectory(userDb.withSession("first-unconstrained")).names(
          distinct(input.userIds),
        )
      : {},
    createD1OpsGroupReader(socialDatabase(c)).names(distinct(input.groupIds)),
    ...distinct(input.operatorIds).map(async (operatorId) => {
      const operator = await directory.findById(operatorId);
      if (operator !== null) operators[operatorId] = operator.displayName;
    }),
  ]);
  return { users, groups, operators };
}
