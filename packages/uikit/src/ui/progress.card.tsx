import { Row, type ComponentCard } from "../card";
import { Progress } from "./progress";

export const card: ComponentCard = {
  name: "Progress",
  group: "Display",
  height: 190,
  render: () => (
    <div className="max-w-md">
      {[0, 25, 60, 100].map((value) => (
        <Row key={value} label={`${value}%`}>
          <Progress value={value} className="flex-1" />
        </Row>
      ))}
    </div>
  ),
};
