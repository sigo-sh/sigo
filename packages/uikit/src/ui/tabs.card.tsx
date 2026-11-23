import { Row, type ComponentCard } from "../card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./tabs";

const variants = ["default", "line", "secondary", "third", "trade", "big"] as const;
const sizes = ["sm", "md", "lg"] as const;

export const card: ComponentCard = {
  name: "Tabs",
  group: "Navigation",
  height: 640,
  render: () => (
    <div>
      {variants.map((variant) => (
        <Row key={variant} label={variant}>
          <Tabs defaultValue="positions" className="w-full max-w-xl">
            <TabsList variant={variant}>
              <TabsTrigger value="positions">Positions</TabsTrigger>
              <TabsTrigger value="orders">Orders</TabsTrigger>
              <TabsTrigger value="fills">Fills</TabsTrigger>
              <TabsTrigger value="funding" disabled>
                Funding
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </Row>
      ))}
      {sizes.map((size) => (
        <Row key={size} label={`size ${size}`}>
          <Tabs defaultValue="a">
            <TabsList variant="secondary" size={size}>
              <TabsTrigger value="a">All</TabsTrigger>
              <TabsTrigger value="b">Long</TabsTrigger>
              <TabsTrigger value="c">Short</TabsTrigger>
            </TabsList>
          </Tabs>
        </Row>
      ))}
      <Row label="content">
        <Tabs defaultValue="a" className="w-80">
          <TabsList variant="line">
            <TabsTrigger value="a">Overview</TabsTrigger>
            <TabsTrigger value="b">Activity</TabsTrigger>
          </TabsList>
          <TabsContent value="a" className="type-body text-muted-foreground">
            Active tab content renders below the list.
          </TabsContent>
          <TabsContent value="b">Activity</TabsContent>
        </Tabs>
      </Row>
    </div>
  ),
};
