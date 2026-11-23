/**
 * 已保存账户的默认命名规则（ADR-0181，SIGLA-1528）。纯函数、零 IO。
 *
 * 账户名归 account（已保存账户的 `nickname`），钱包名归 wallet context 的本地钱包元数据——两层各管各的：
 * 新建 / 导入助记词时用户填的名字是**钱包名**，账户永远走本规则自动命名，用户之后在账户详情里原地改。
 *
 * | 来源 | 默认名 |
 * |---|---|
 * | `localSeed` | `Account {index+1}`（按钱包各自计数） |
 * | `importedKey` | `Imported Account N`（N = 本机尚未占用的最小正整数） |
 * | `watch` | `Watched` |
 */
import type { AccountSource } from "./accountSource";

const IMPORTED_ACCOUNT = /^Imported Account (\d+)$/;

export function derivedAccountName(index: number): string {
  return `Account ${index + 1}`;
}

/** 本机尚未占用的最小「Imported Account N」序号（删掉中间的会被回填）。 */
function nextImportedAccountNumber(existingNicknames: readonly (string | undefined)[]): number {
  const used = new Set<number>();
  for (const nickname of existingNicknames) {
    const match = nickname === undefined ? null : IMPORTED_ACCOUNT.exec(nickname);
    if (match) used.add(Number(match[1]));
  }
  let number = 1;
  while (used.has(number)) number += 1;
  return number;
}

/** 新入列账户的默认名（入列时没给昵称才用）。 */
export function defaultAccountName(
  source: AccountSource,
  existingNicknames: readonly (string | undefined)[],
): string {
  switch (source.kind) {
    case "localSeed":
      return derivedAccountName(source.index);
    case "importedKey":
      return `Imported Account ${nextImportedAccountNumber(existingNicknames)}`;
  }
}
