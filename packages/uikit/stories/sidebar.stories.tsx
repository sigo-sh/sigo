import type { Meta, StoryObj } from "@storybook/react-vite";
import { CandlestickChartIcon, HomeIcon, SettingsIcon, WalletIcon } from "lucide-react";

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarProvider,
  SidebarSeparator,
  SidebarTrigger,
} from "../src/ui/sidebar";

const NAV = [
  { label: "Home", icon: HomeIcon, active: false, badge: null },
  { label: "Trade", icon: CandlestickChartIcon, active: true, badge: "3" },
  { label: "Portfolio", icon: WalletIcon, active: false, badge: null },
];

const meta: Meta<typeof Sidebar> = {
  title: "BASE COMPONENTS/Sidebar",
  component: Sidebar,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof Sidebar>;

function SidebarDemo({
  variant,
  collapsible,
}: {
  variant: "sidebar" | "floating" | "inset";
  collapsible: "offcanvas" | "icon";
}) {
  return (
    // transform 让 Sidebar 的 `position: fixed` 容器以本框为包含块，不盖住 Storybook 画布
    <div
      className="rounded-container border-border h-[480px] overflow-hidden border"
      style={{ transform: "translateZ(0)" }}
    >
      <SidebarProvider className="min-h-full">
        <Sidebar variant={variant} collapsible={collapsible} className="h-full">
          <SidebarHeader>
            <span className="text-body px-2 font-semibold">Sigla</span>
          </SidebarHeader>
          <SidebarSeparator />
          <SidebarContent>
            <SidebarGroup>
              <SidebarGroupLabel>Navigation</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {NAV.map(({ label, icon: NavIcon, active, badge }) => (
                    <SidebarMenuItem key={label}>
                      <SidebarMenuButton isActive={active} tooltip={label}>
                        <NavIcon />
                        <span>{label}</span>
                      </SidebarMenuButton>
                      {badge ? <SidebarMenuBadge>{badge}</SidebarMenuBadge> : null}
                    </SidebarMenuItem>
                  ))}
                  <SidebarMenuItem>
                    <SidebarMenuSkeleton showIcon />
                  </SidebarMenuItem>
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          </SidebarContent>
          <SidebarFooter>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton tooltip="Settings">
                  <SettingsIcon />
                  <span>Settings</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarFooter>
        </Sidebar>
        <SidebarInset>
          <div className="flex items-center gap-2 p-2">
            <SidebarTrigger />
            <span className="text-body text-muted-foreground">Toggle sidebar</span>
          </div>
        </SidebarInset>
      </SidebarProvider>
    </div>
  );
}

export const Offcanvas: Story = {
  render: () => <SidebarDemo variant="sidebar" collapsible="offcanvas" />,
};

export const IconCollapse: Story = {
  render: () => <SidebarDemo variant="sidebar" collapsible="icon" />,
};

export const Floating: Story = {
  render: () => <SidebarDemo variant="floating" collapsible="icon" />,
};

export const Inset: Story = {
  render: () => <SidebarDemo variant="inset" collapsible="icon" />,
};
