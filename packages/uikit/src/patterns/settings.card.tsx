import type { ComponentCard } from "../card";
import { Switch } from "../ui/switch";
import { SettingsGroup, SettingsRow, SettingsSection } from "./settings";

export const card: ComponentCard = {
  name: "Settings",
  group: "Patterns",
  height: 300,
  render: () => (
    <div className="rounded-container bg-background max-w-180 p-4">
      <SettingsSection title="Trading" description="Applies to every market.">
        <SettingsGroup>
          <SettingsRow
            label="Confirm before placing orders"
            description="Show a summary dialog for every order."
            htmlFor="card-settings-confirm"
          >
            <Switch id="card-settings-confirm" defaultChecked />
          </SettingsRow>
          <SettingsRow
            label="Show fills as notifications"
            description="Toast when an order is filled."
            htmlFor="card-settings-fills"
          >
            <Switch id="card-settings-fills" />
          </SettingsRow>
          <SettingsRow label="Default leverage" description="Applied to new markets.">
            <span>10x</span>
          </SettingsRow>
        </SettingsGroup>
      </SettingsSection>
    </div>
  ),
};
