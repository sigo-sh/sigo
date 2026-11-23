import { View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { Blockie } from "./Blockie";

const ADDRESSES = [
  "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed",
  "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359",
  "0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB",
];

function Default() {
  return (
    <View className="flex-row items-center gap-3">
      {ADDRESSES.map((address) => (
        <Blockie key={address} address={address} />
      ))}
      <Blockie address={ADDRESSES[0]} size={24} />
    </View>
  );
}

export const story = defineStory({
  components: ["Blockie"],
  summary: "地址派生的像素头像（账户身份块 / 账户切换行），同地址恒同图。",
  cases: [{ label: "addresses · size 24", Demo: Default }],
});
