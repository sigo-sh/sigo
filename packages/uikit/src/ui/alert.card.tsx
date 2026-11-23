import { AlertTriangleIcon, InfoIcon } from "lucide-react";

import { Row, type ComponentCard } from "../card";
import { Alert, AlertDescription, AlertTitle } from "./alert";

const noop = () => undefined;

export const card: ComponentCard = {
  name: "Alert",
  group: "Display",
  height: 576,
  render: () => (
    <div className="flex max-w-3xl flex-col gap-3">
      <Row label="default">
        <Alert>
          <InfoIcon />
          <AlertTitle>Heads up</AlertTitle>
          <AlertDescription>Orders placed while offline are queued.</AlertDescription>
        </Alert>
      </Row>
      <Row label="destructive">
        <Alert variant="destructive">
          <AlertTriangleIcon />
          <AlertTitle>Order rejected</AlertTitle>
          <AlertDescription>Insufficient margin for this size.</AlertDescription>
        </Alert>
      </Row>
      <Row label="dismissible">
        <Alert onDismiss={noop} dismissLabel="Dismiss">
          <InfoIcon />
          <AlertTitle>New agent approved</AlertTitle>
          <AlertDescription>You can close this notice.</AlertDescription>
        </Alert>
      </Row>
      <Row label="banner">
        <Alert variant="banner">
          <AlertDescription>Maintenance window starts in 10 minutes.</AlertDescription>
        </Alert>
      </Row>
      <Row label="destructive-banner">
        <Alert variant="destructive-banner">
          <AlertDescription>This market has been delisted.</AlertDescription>
        </Alert>
      </Row>
    </div>
  ),
};
