// 账户内划转 Flow 到账检测的常驻持有方（根布局单例，不渲染；ADR-0238）。
//
// EVM ⇄ Core 划转 sheet 关掉即卸载，检测不能跟着它走：Flow 落盘在 `@sigla/funds`，本组件常驻持有
// `useCoreEvmTransferFlowWatch`，关 sheet / 切 tab / 冷启恢复后照常判到账；sheet 只读视图。
import { useMasterAddress } from "@sigla/account";
import { useCoreEvmTransferFlowWatch } from "@sigla/funds";

export function CoreEvmTransferFlowRuntime() {
  useCoreEvmTransferFlowWatch(useMasterAddress());
  return null;
}
