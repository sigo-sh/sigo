import {
  ArrowDownUpIcon,
  BellIcon,
  BotIcon,
  CandlestickChartIcon,
  CopyIcon,
  SearchIcon,
  SettingsIcon,
  WalletIcon,
} from "lucide-react";

import { Row, type ComponentCard } from "../card";
import { Icon } from "./icon";

const icons = [
  ["Wallet", WalletIcon],
  ["Chart", CandlestickChartIcon],
  ["Swap", ArrowDownUpIcon],
  ["Bot", BotIcon],
  ["Bell", BellIcon],
  ["Search", SearchIcon],
  ["Copy", CopyIcon],
  ["Settings", SettingsIcon],
] as const;

export const card: ComponentCard = {
  name: "Icon",
  group: "Display",
  height: 230,
  render: () => (
    <div>
      <Row label="lucide 16">
        {icons.map(([name, icon]) => (
          <Icon key={name} icon={icon} className="size-4" aria-label={name} />
        ))}
      </Row>
      <Row label="size 20">
        {icons.map(([name, icon]) => (
          <Icon key={name} icon={icon} className="size-5" aria-label={name} />
        ))}
      </Row>
      <Row label="color">
        <Icon icon={WalletIcon} className="text-muted-foreground size-5" />
        <Icon icon={WalletIcon} className="text-primary size-5" />
        <Icon icon={WalletIcon} className="text-long size-5" />
        <Icon icon={WalletIcon} className="text-short size-5" />
      </Row>
    </div>
  ),
};
