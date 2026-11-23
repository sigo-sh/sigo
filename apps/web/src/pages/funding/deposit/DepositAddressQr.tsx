/**
 * DepositAddressQr — 充值收款地址的二维码块（ADR-0145 Addendum：凡展示收款地址必附 QR，不看钱包类型、不按壳）。
 *
 * 只编码纯地址（不走 EIP-681）：CEX 提币页普遍不认 URI 形态，链 / 币种约束由各表单的红字注记承担。
 * 骨架与实码同尺寸（140 码 + 两侧 15 内边距），地址回来时只换内容不换高度。
 */
import { QRCodeSVG } from "qrcode.react";

import { Skeleton } from "@sigla/uikit/ui/skeleton";

export function DepositAddressQr({ address }: { readonly address: string }) {
  return (
    <div className="flex justify-center py-2" data-testid="deposit-address-qr">
      <div className="rounded-container bg-white p-[15px]">
        <QRCodeSVG value={address} size={140} level="M" />
      </div>
    </div>
  );
}

export function DepositAddressQrSkeleton() {
  return (
    <div className="flex justify-center py-2">
      <Skeleton className="rounded-container size-[170px]" />
    </div>
  );
}
