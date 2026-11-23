// 可点按复制的完整地址行（切换账户 sheet · 账户详情共用）。
// 显示与复制都走 EIP-55 checksum（粘进钱包可校验）；首尾 4 位加重，便于与头部短地址 `0x6098…4012` 对照。
// 复制后地址原位保留、整行转 accent + 勾号，不把地址换成「已复制」文字——复制了什么用户始终看得见。
// 容器（底色 / 圆角 / 内边距）归调用方：sheet 里是 fill-2 块，详情页是 Card 内行。
import { Pressable, Text } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { checksumAddress, type Address } from "@sigla/shared-kernel";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { useCopy } from "../../infra/use-copy/useCopy";
import { Icon } from "../icon/Icon";

/** `0x` + 首 4 位 / 末 4 位 = 短地址 `0x6098…4012` 露出的那几位。 */
const HEAD_LENGTH = 6;
const TAIL_LENGTH = 4;

export function CopyableAddress({
  address,
  testID,
  className,
}: {
  readonly address: Address;
  readonly testID?: string;
  readonly className?: string;
}) {
  const colors = useThemeColors();
  const { t } = useLingui();
  const { copy, isCopied } = useCopy();
  const value = checksumAddress(address);
  const copied = isCopied(value);
  const edgeClass = copied ? "text-primary" : "text-foreground";

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={copied ? t`Address copied` : t`Copy address`}
      onPress={() => copy(value)}
      className={`flex-row items-center gap-3 ${className ?? ""}`}
    >
      <Text
        className={`flex-1 font-mono text-body leading-5 ${copied ? "text-primary" : "text-text-3"}`}
      >
        <Text className={`font-mono-semibold ${edgeClass}`}>{value.slice(0, HEAD_LENGTH)}</Text>
        {value.slice(HEAD_LENGTH, -TAIL_LENGTH)}
        <Text className={`font-mono-semibold ${edgeClass}`}>{value.slice(-TAIL_LENGTH)}</Text>
      </Text>
      <Icon
        name={copied ? "checkmark" : "copy-outline"}
        size={16}
        color={copied ? colors.primary : colors.text3}
      />
    </Pressable>
  );
}
