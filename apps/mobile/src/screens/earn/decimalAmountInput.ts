// Explore 写动作 sheet 金额框的键入期闸（SIGLA-1048 起于 Earn，SIGLA-1051 上提供 Vault 存取共用）——对位 web `useSilentDecimalGate`（ADR-0140）：
// 超过小数位上限（Earn 为资产 `weiDecimals`，Vault 为包根输入精度）的整次编辑整体否决、保留上一版，不做前缀截断；非十进制形状同样否决。
// 小数分隔键归一成 `.`：`decimal-pad` 出的是设备 locale 键盘，de-DE / fr-FR 等发 `,`（同 `PerpOrderModifySheet`）。
// 提交前的业务校验（超余额 / 非正数）仍归各 context 包根（`@sigla/lending` 的 `resolve*Intent` / `@sigla/vaults` 的 `validateVaultTransferAmount`），这里只管「能不能打进去」。

/** 纯十进制、至多一个小数点。 */
const EDITABLE_DECIMAL_PATTERN = /^\d*(?:\.\d*)?$/;

export function admitDecimalAmountInput(raw: string, previous: string, decimals: number): string {
  const next = raw.replace(/,/g, ".");
  if (!EDITABLE_DECIMAL_PATTERN.test(next)) return previous;
  const fraction = next.split(".")[1];
  return fraction !== undefined && fraction.length > decimals ? previous : next;
}
