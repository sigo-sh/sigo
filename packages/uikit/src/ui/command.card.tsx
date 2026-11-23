import type { ComponentCard } from "../card";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "./command";

export const card: ComponentCard = {
  name: "Command",
  group: "Navigation",
  height: 400,
  render: () => (
    <Command className="rounded-container border-border h-80 w-96 border" value="eth">
      <CommandInput placeholder="Search markets or actions…" />
      <CommandList>
        <CommandGroup heading="Markets">
          <CommandItem value="btc">BTC-PERP</CommandItem>
          <CommandItem value="eth">ETH-PERP</CommandItem>
          <CommandItem value="sol">SOL-PERP</CommandItem>
        </CommandGroup>
        <CommandSeparator />
        <CommandGroup heading="Actions">
          <CommandItem value="deposit">
            Deposit <CommandShortcut>⌘D</CommandShortcut>
          </CommandItem>
          <CommandItem value="settings">
            Settings <CommandShortcut>⌘,</CommandShortcut>
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </Command>
  ),
};
