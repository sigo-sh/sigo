// 只需「打到这个地址」的入金路径（本机另一账户转入 / HyperEVM USDC）的地址 sheet：地址块（QR + 地址 + 复制）+ 路径说明。
import { Text, View } from "react-native";

import { SheetHeader } from "../../../ui";
import { ReceiveAddressBlock } from "../ReceiveAddressBlock";

export interface ReceiveAddressSheetProps {
  readonly title: string;
  readonly addressTitle: string;
  readonly address: string;
  readonly notes: readonly string[];
}

export function ReceiveAddressSheet({
  title,
  addressTitle,
  address,
  notes,
}: ReceiveAddressSheetProps) {
  return (
    <>
      <SheetHeader title={title} />
      <View testID="receive-address-sheet" className="gap-3 px-5 pb-4">
        <ReceiveAddressBlock address={address} title={addressTitle} />
        {notes.map((note) => (
          <Text key={note} className="font-normal text-label leading-4 text-muted-foreground">
            {note}
          </Text>
        ))}
      </View>
    </>
  );
}
