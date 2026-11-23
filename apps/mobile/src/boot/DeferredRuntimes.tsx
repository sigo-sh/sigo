// 首屏之后才挂的根部运行件（SIG-155，ADR-0331 §6）。
//
// 判据：只做「后台对账 / 补传 / 常驻订阅」，首帧与首屏交互不依赖它们——挂在首屏路径上只会多付
// 一次 Query / 钱包快照 / WS 接线的冷启成本。启动必需的（用户会话绑定、资料缓存生命周期、Bot 线程清理、
// active-market 自愈、推送冷启回应、Chase runner、写意图门）仍留在 `RootLayout`，盘点表见
// `apps/mobile/docs/startup/FINDINGS.md`。
// 住在单独文件也是 react-doctor `jsx-max-depth` 的出路（见 `MobileShellProviders`）。
import { CoreEvmTransferFlowRuntime } from "../platform/funds/CoreEvmTransferFlowRuntime";
import { CloudBackupReconciler } from "../platform/key-vault/CloudBackupReconciler";
import { CloudBackupSync } from "../platform/key-vault/CloudBackupSync";
import { DeferredMount } from "../platform/startup/DeferredMount";
import { TradeCapacityLease } from "../platform/trade-capacity/TradeCapacityLease";
import { RestoredComputersPrompt } from "../screens/settings/account/pairing/RestoredComputersPrompt";
import { PhoneSignRuntime } from "../screens/settings/account/sign-requests/PhoneSignRuntime";

export function DeferredRuntimes() {
  return (
    <DeferredMount>
      {/* 手机待签请求前台送达（ADR-0207 §2）：实时通道 + 回前台补拉 + 新请求直接弹确认 sheet。 */}
      <PhoneSignRuntime />
      {/* 换机恢复 / 导入后名下有陌生电脑 ⇒ 提示全部登出（ADR-0207 §6）。 */}
      <RestoredComputersPrompt />
      {/* 云备份清单核对（SIGLA-1486）：回到前台即核对，云端文件被删 ⇒ 备份状态回退并提示。 */}
      <CloudBackupReconciler />
      {/* 云备份静默同步（SIGLA-1551）：开关开着时新增条目与元数据变化自动入备份，失败排队重试。 */}
      <CloudBackupSync />
      {/* 当前交易对 + 持仓币的 activeAssetData 前台常驻：改杠杆 / 保证金模式零等待。 */}
      <TradeCapacityLease />
      {/* 账户内划转 Flow 到账检测常驻（ADR-0238）：关掉划转 sheet 后照常判到账。 */}
      <CoreEvmTransferFlowRuntime />
    </DeferredMount>
  );
}
