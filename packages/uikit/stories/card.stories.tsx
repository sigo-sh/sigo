import type { Meta, StoryObj } from "@storybook/react-vite";

import { Button } from "../src/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "../src/ui/card";

const meta: Meta<typeof Card> = {
  title: "BASE COMPONENTS/Card",
  component: Card,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof Card>;

export const Default: Story = {
  render: () => (
    <Card className="w-[380px]">
      <CardHeader>
        <CardTitle>Account Overview</CardTitle>
        <CardDescription>Your trading account summary</CardDescription>
      </CardHeader>
      <CardContent>
        <p className="text-muted-foreground text-sm">
          Total balance across all assets and open positions.
        </p>
      </CardContent>
      <CardFooter>
        <Button variant="secondary">View Details</Button>
      </CardFooter>
    </Card>
  ),
};

export const WithAction: Story = {
  render: () => (
    <Card className="w-[380px]">
      <CardHeader>
        <CardTitle>Notifications</CardTitle>
        <CardDescription>Manage your alert preferences</CardDescription>
        <CardAction>
          <Button variant="secondary" size="small">
            Settings
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        <p className="text-muted-foreground text-sm">
          Configure which notifications you want to receive.
        </p>
      </CardContent>
    </Card>
  ),
};
