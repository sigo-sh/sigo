import { defineStory } from "../../gallery-kit/story";
import { CopyableAddress } from "./CopyableAddress";

function Default() {
  return <CopyableAddress address="0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed" />;
}

export const story = defineStory({
  components: ["CopyableAddress"],
  summary:
    "完整 checksum 地址行 + 点按复制（账户切换 sheet / 账户详情）。只要长按快捷复制用 useLongPressCopyAddress。",
  cases: [{ label: "default", Demo: Default }],
});
