// 分享到私信的入口（SIGLA-2145；SIG-159 两壳合一）：只把卡片交给选择器 store（web 弹窗 / mobile 根部 `DmShareRouteSync`）。
// 刻意不读会话 / 登录态——分享入口是纯展示组件（订单 / 持仓 / 行情头 / Bot Run），不该为它绑 runtime；未登录提示在选择器 / `/share-dm` 屏里给。
import type { DmCardInput } from "../../domain/dm/dmCard";
import { openDmCardShare } from "./dmCardShareStore";

/** 把卡片交给选择器 store；恒返回 true（保留布尔签名给调用点的「已受理」分支）。 */
export function shareDmCard(card: DmCardInput): boolean {
  openDmCardShare(card);
  return true;
}
