import type { Meta, StoryObj } from "@storybook/react-vite";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "../src/ui/tabs";

const meta: Meta<typeof Tabs> = {
  title: "BASE COMPONENTS/Tabs",
  tags: ["autodocs"],
  component: Tabs,
};

export default meta;
type Story = StoryObj<typeof Tabs>;

const pageTitleTabs = [
  { label: "Overview", value: "overview" },
  { label: "Rewards", value: "rewards" },
  { label: "Ranking", value: "ranking" },
];

export const Default: Story = {
  render: () => (
    <Tabs defaultValue="positions">
      <TabsList>
        <TabsTrigger value="positions">Positions</TabsTrigger>
        <TabsTrigger value="orders">Orders</TabsTrigger>
        <TabsTrigger value="history">History</TabsTrigger>
      </TabsList>
      <TabsContent value="positions">Positions content</TabsContent>
      <TabsContent value="orders">Orders content</TabsContent>
      <TabsContent value="history">History content</TabsContent>
    </Tabs>
  ),
};

export const Line: Story = {
  render: () => (
    <Tabs defaultValue="positions">
      <TabsList variant="line">
        <TabsTrigger value="positions">Positions</TabsTrigger>
        <TabsTrigger value="orders">Orders</TabsTrigger>
        <TabsTrigger value="history">History</TabsTrigger>
      </TabsList>
      <TabsContent value="positions">Positions content</TabsContent>
      <TabsContent value="orders">Orders content</TabsContent>
      <TabsContent value="history">History content</TabsContent>
    </Tabs>
  ),
};

export const Big: Story = {
  render: () => (
    <Tabs defaultValue="overview">
      <TabsList variant="big">
        <TabsTrigger value="overview">Overview</TabsTrigger>
        <TabsTrigger value="perps2">Perps 2.0</TabsTrigger>
        <TabsTrigger value="perps1">Perps 1.0</TabsTrigger>
        <TabsTrigger value="spot">Spot</TabsTrigger>
        <TabsTrigger value="predict">Predict</TabsTrigger>
      </TabsList>
      <TabsContent value="overview" className="text-muted-foreground p-2 text-sm">
        Overview content
      </TabsContent>
      <TabsContent value="perps2" className="text-muted-foreground p-2 text-sm">
        Perps 2.0 content
      </TabsContent>
      <TabsContent value="perps1" className="text-muted-foreground p-2 text-sm">
        Perps 1.0 content
      </TabsContent>
      <TabsContent value="spot" className="text-muted-foreground p-2 text-sm">
        Spot content
      </TabsContent>
      <TabsContent value="predict" className="text-muted-foreground p-2 text-sm">
        Predict content
      </TabsContent>
    </Tabs>
  ),
};

export const BigMobile: Story = {
  render: () => (
    <Tabs defaultValue="overview">
      <TabsList variant="big" size="sm">
        <TabsTrigger value="overview">Overview</TabsTrigger>
        <TabsTrigger value="perps2">Perps 2.0</TabsTrigger>
        <TabsTrigger value="perps1">Perps 1.0</TabsTrigger>
        <TabsTrigger value="spot">Spot</TabsTrigger>
        <TabsTrigger value="predict">Predict</TabsTrigger>
      </TabsList>
      <TabsContent value="overview" className="text-muted-foreground p-2 text-sm">
        Overview content
      </TabsContent>
      <TabsContent value="perps2" className="text-muted-foreground p-2 text-sm">
        Perps 2.0 content
      </TabsContent>
      <TabsContent value="perps1" className="text-muted-foreground p-2 text-sm">
        Perps 1.0 content
      </TabsContent>
      <TabsContent value="spot" className="text-muted-foreground p-2 text-sm">
        Spot content
      </TabsContent>
      <TabsContent value="predict" className="text-muted-foreground p-2 text-sm">
        Predict content
      </TabsContent>
    </Tabs>
  ),
};

export const PageTitle: Story = {
  render: () => (
    <div className="border-border h-[100px] border px-10">
      <Tabs defaultValue="overview" className="h-full">
        <TabsList
          variant="big"
          className="h-full w-full justify-start overflow-x-auto bg-transparent"
        >
          {pageTitleTabs.map((tab) => (
            <TabsTrigger key={tab.value} value={tab.value} className="flex-none">
              {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
    </div>
  ),
};

export const Secondary: Story = {
  render: () => (
    <Tabs defaultValue="label-1">
      <TabsList variant="secondary">
        <TabsTrigger value="label-1">Label</TabsTrigger>
        <TabsTrigger value="label-2">Label</TabsTrigger>
        <TabsTrigger value="label-3">Label</TabsTrigger>
        <TabsTrigger value="label-4">Label</TabsTrigger>
        <TabsTrigger value="label-5">Label</TabsTrigger>
        <TabsTrigger value="label-6">Label</TabsTrigger>
      </TabsList>
      <TabsContent value="label-1" className="text-muted-foreground p-2 text-sm">
        Label 1 content
      </TabsContent>
      <TabsContent value="label-2" className="text-muted-foreground p-2 text-sm">
        Label 2 content
      </TabsContent>
      <TabsContent value="label-3" className="text-muted-foreground p-2 text-sm">
        Label 3 content
      </TabsContent>
      <TabsContent value="label-4" className="text-muted-foreground p-2 text-sm">
        Label 4 content
      </TabsContent>
      <TabsContent value="label-5" className="text-muted-foreground p-2 text-sm">
        Label 5 content
      </TabsContent>
      <TabsContent value="label-6" className="text-muted-foreground p-2 text-sm">
        Label 6 content
      </TabsContent>
    </Tabs>
  ),
};

export const Filter: Story = {
  render: () => (
    <Tabs defaultValue="all">
      <TabsList variant="secondary">
        <TabsTrigger value="all">All</TabsTrigger>
        <TabsTrigger value="favorites">Favorites</TabsTrigger>
      </TabsList>
    </Tabs>
  ),
};

export const Third: Story = {
  render: () => (
    <Tabs defaultValue="market-limit">
      <TabsList variant="third">
        <TabsTrigger value="market-limit">Market & Limit</TabsTrigger>
        <TabsTrigger value="trigger">Market & Limit</TabsTrigger>
        <TabsTrigger value="conditional">Market & Limit</TabsTrigger>
      </TabsList>
      <TabsContent value="market-limit" className="text-muted-foreground p-2 text-xs">
        Market & Limit content
      </TabsContent>
      <TabsContent value="trigger" className="text-muted-foreground p-2 text-xs">
        Trigger content
      </TabsContent>
      <TabsContent value="conditional" className="text-muted-foreground p-2 text-xs">
        Conditional content
      </TabsContent>
    </Tabs>
  ),
};

export const Trade: Story = {
  render: () => (
    <Tabs defaultValue="positions" className="w-full">
      <TabsList
        variant="trade"
        extra={<span className="text-muted-foreground text-xs">Extra slot</span>}
      >
        <TabsTrigger value="positions">Positions</TabsTrigger>
        <TabsTrigger value="open-orders">Open Orders</TabsTrigger>
        <TabsTrigger value="order-history">Order History</TabsTrigger>
        <TabsTrigger value="trade-history">Trade History</TabsTrigger>
        <TabsTrigger value="position-history">Position History</TabsTrigger>
        <TabsTrigger value="funding-fees">Funding Fees</TabsTrigger>
      </TabsList>
      <TabsContent value="positions" className="text-muted-foreground p-2 text-sm">
        Positions content
      </TabsContent>
      <TabsContent value="open-orders" className="text-muted-foreground p-2 text-sm">
        Open Orders content
      </TabsContent>
      <TabsContent value="order-history" className="text-muted-foreground p-2 text-sm">
        Order History content
      </TabsContent>
      <TabsContent value="trade-history" className="text-muted-foreground p-2 text-sm">
        Trade History content
      </TabsContent>
      <TabsContent value="position-history" className="text-muted-foreground p-2 text-sm">
        Position History content
      </TabsContent>
      <TabsContent value="funding-fees" className="text-muted-foreground p-2 text-sm">
        Funding Fees content
      </TabsContent>
    </Tabs>
  ),
};

export const WithDisabled: Story = {
  render: () => (
    <Tabs defaultValue="positions">
      <TabsList>
        <TabsTrigger value="positions">Positions</TabsTrigger>
        <TabsTrigger value="orders">Orders</TabsTrigger>
        <TabsTrigger value="history">History</TabsTrigger>
        <TabsTrigger value="disabled" disabled>
          Disabled
        </TabsTrigger>
      </TabsList>
      <TabsContent value="positions" className="text-muted-foreground p-2 text-sm">
        Positions content
      </TabsContent>
      <TabsContent value="orders" className="text-muted-foreground p-2 text-sm">
        Orders content
      </TabsContent>
      <TabsContent value="history" className="text-muted-foreground p-2 text-sm">
        History content
      </TabsContent>
    </Tabs>
  ),
};
