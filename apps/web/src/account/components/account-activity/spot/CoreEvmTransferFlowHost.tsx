/**
 * CoreEvmTransferFlowHost — 账户内划转 Flow 到账检测的常驻持有方（挂 layout，单例，不渲染；ADR-0238）。
 *
 * `CoreEvmTransferDialog` 关掉即卸载，检测不能跟着它走：Flow 落盘在 `@sigla/funds`，本宿主常驻持有
 * `useCoreEvmTransferFlowWatch`，关弹窗 / 换页后照常判到账，重开弹窗读到的是最新进度或结论。
 */
import { useMasterAddress } from "@sigla/account";
import { useCoreEvmTransferFlowWatch } from "@sigla/funds";

export function CoreEvmTransferFlowHost() {
  useCoreEvmTransferFlowWatch(useMasterAddress());
  return null;
}
