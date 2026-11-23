import { Row, type ComponentCard } from "../card";
import { Skeleton } from "./skeleton";

export const card: ComponentCard = {
  name: "Skeleton",
  group: "Display",
  height: 190,
  render: () => (
    <div>
      <Row label="shapes">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="size-10 rounded-full" />
        <Skeleton className="h-10 w-28" />
      </Row>
      <Row label="row">
        <div className="flex w-80 items-center gap-3">
          <Skeleton className="size-10 rounded-full" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-3 w-2/3" />
          </div>
        </div>
      </Row>
    </div>
  ),
};
