import { Row, type ComponentCard } from "../card";
import { Spinner } from "./spinner";

export const card: ComponentCard = {
  name: "Spinner",
  group: "Display",
  height: 130,
  render: () => (
    <Row label="size">
      <Spinner className="size-3" />
      <Spinner />
      <Spinner className="size-6" />
      <Spinner className="text-primary size-8" />
    </Row>
  ),
};
