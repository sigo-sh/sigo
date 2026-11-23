import { Row, type ComponentCard } from "../card";
import { LogoLoading } from "./logo-loading";

export const card: ComponentCard = {
  name: "LogoLoading",
  group: "Display",
  height: 200,
  render: () => (
    <Row label="size">
      <LogoLoading className="size-12" />
      <LogoLoading />
      <LogoLoading className="size-32" />
    </Row>
  ),
};
