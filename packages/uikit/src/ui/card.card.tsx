import type { ComponentCard } from "../card";
import { Button } from "./button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "./card";

export const card: ComponentCard = {
  name: "Card",
  group: "Display",
  height: 300,
  render: () => (
    <div className="flex flex-wrap gap-4">
      <Card className="w-80">
        <CardHeader>
          <CardTitle>Account value</CardTitle>
          <CardDescription>Across perps and spot.</CardDescription>
        </CardHeader>
        <CardContent className="type-display-sm">$12,480.32</CardContent>
      </Card>
      <Card className="w-80">
        <CardHeader>
          <CardTitle>Agent wallet</CardTitle>
          <CardDescription>Signs orders on your behalf.</CardDescription>
          <CardAction>
            <Button size="small" variant="outline">
              Manage
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="type-body text-muted-foreground">
          Approved 3 days ago, expires in 87 days.
        </CardContent>
        <CardFooter className="gap-2">
          <Button size="small" variant="secondary">
            Renew
          </Button>
          <Button size="small" variant="ghost">
            Revoke
          </Button>
        </CardFooter>
      </Card>
    </div>
  ),
};
