// 「这台手机核对过名下电脑」的本机标记（ADR-0207 §6「换机恢复或导入钱包后，手机发现该地址名下有活跃电脑即提示全部登出」）。
//
// 判据：本机对这个（API 环境 × 地址）从没核对过、也没亲手配对过电脑 ⇒ 名下的电脑不是这台手机登的，即换机恢复 / 导入的情形。
// 本机配对成功、或提示已给过（无论选了什么）都记一笔，之后不再打扰。只存非秘密元数据（ADR-0125）。
import { kvStore } from "../storage/kvStore";

const KEY_PREFIX = "sigla:computers-reviewed:";

function key(apiOrigin: string, wallet: string): string {
  return `${KEY_PREFIX}${apiOrigin}|${wallet.toLowerCase()}`;
}

export async function computersReviewed(apiOrigin: string, wallet: string): Promise<boolean> {
  return (await kvStore.getItem(key(apiOrigin, wallet))) !== null;
}

export async function markComputersReviewed(apiOrigin: string, wallet: string): Promise<void> {
  await kvStore.setItem(key(apiOrigin, wallet), String(Date.now()));
}
