// 可点按复制的完整地址行。显示与复制都走 EIP-55 checksum；首尾 4 位加重。
// 复制后地址原位保留、整行转 accent + 勾号，不把地址换成「已复制」文字。
// 容器（底色 / 圆角 / 内边距）归调用方。
import { Pressable, Text } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import { useCopy } from "../../infra/use-copy/useCopy.ts";
import { Icon } from "../icon/Icon.tsx";
import { checksumAddress } from "./addressFormat.ts";

/** `0x` + 首 4 位 / 末 4 位 = 短地址 `0x6098…4012` 露出的那几位。 */
const HEAD_LENGTH = 6;
const TAIL_LENGTH = 4;

interface CopyableAddressProps {
  readonly address: string;
  readonly testID?: string;
  readonly className?: string;
}

export function CopyableAddress({ address, testID, className }: CopyableAddressProps) {
  const colors = useThemeColors();
  const { copy, isCopied, error } = useCopy();
  const value = checksumAddress(address);
  const copied = isCopied(value);
  const failed = error === value;
  const edgeClass = copied ? "text-primary" : "text-foreground";

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={failed ? "复制地址失败" : copied ? "地址已复制" : "复制地址"}
      onPress={() => copy(value)}
      className={`flex-row items-center gap-3 ${className ?? ""}`}
    >
      <Text
        className={`flex-1 font-mono text-body leading-5 ${copied ? "text-primary" : "text-text-3"}`}
      >
        {value.length <= HEAD_LENGTH + TAIL_LENGTH ? (
          value
        ) : (
          <>
            <Text className={`font-mono-semibold ${edgeClass}`}>{value.slice(0, HEAD_LENGTH)}</Text>
            {value.slice(HEAD_LENGTH, -TAIL_LENGTH)}
            <Text className={`font-mono-semibold ${edgeClass}`}>{value.slice(-TAIL_LENGTH)}</Text>
          </>
        )}
      </Text>
      <Icon
        name={failed ? "alert-circle-outline" : copied ? "checkmark" : "copy-outline"}
        size={16}
        color={failed ? colors.destructive : copied ? colors.primary : colors.text3}
      />
    </Pressable>
  );
}
