import { Row, type ComponentCard } from "../card";
import { Badge } from "./badge";
import { Button } from "./button";
import { BuyButton, SellButton } from "./buy-sell-button";
import {
  FlatBadge,
  FlatButton,
  FlatBuyButton,
  FlatSellButton,
  FlatTabsList,
  FlatToggleGroup,
} from "./flat";
import { Tabs, TabsList, TabsTrigger } from "./tabs";
import { ToggleGroup, ToggleGroupItem } from "./toggle-group";

export const card: ComponentCard = {
  name: "Flat",
  group: "Display",
  height: 430,
  render: () => (
    <div>
      <Row label="Button">
        <Button>Base</Button>
        <FlatButton>Flat</FlatButton>
        <Button variant="outline">Base</Button>
        <FlatButton variant="outline">Flat</FlatButton>
      </Row>
      <Row label="Buy / Sell">
        <BuyButton>Base buy</BuyButton>
        <FlatBuyButton>Flat buy</FlatBuyButton>
        <SellButton>Base sell</SellButton>
        <FlatSellButton>Flat sell</FlatSellButton>
      </Row>
      <Row label="Badge">
        <Badge color="brand">Base</Badge>
        <FlatBadge color="brand">Flat</FlatBadge>
        <Badge variant="secondary" color="green">
          Base
        </Badge>
        <FlatBadge variant="secondary" color="green">
          Flat
        </FlatBadge>
      </Row>
      <Row label="Tabs">
        <Tabs defaultValue="a">
          <TabsList variant="secondary">
            <TabsTrigger value="a">Base</TabsTrigger>
            <TabsTrigger value="b">Tabs</TabsTrigger>
          </TabsList>
        </Tabs>
        <Tabs defaultValue="a">
          <FlatTabsList variant="secondary">
            <TabsTrigger value="a">Flat</TabsTrigger>
            <TabsTrigger value="b">Tabs</TabsTrigger>
          </FlatTabsList>
        </Tabs>
      </Row>
      <Row label="ToggleGroup">
        <ToggleGroup type="single" variant="outline" defaultValue="a">
          <ToggleGroupItem value="a">Base</ToggleGroupItem>
          <ToggleGroupItem value="b">Group</ToggleGroupItem>
        </ToggleGroup>
        <FlatToggleGroup type="single" variant="outline" defaultValue="a">
          <ToggleGroupItem value="a">Flat</ToggleGroupItem>
          <ToggleGroupItem value="b">Group</ToggleGroupItem>
        </FlatToggleGroup>
      </Row>
    </div>
  ),
};
