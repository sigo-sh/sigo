import { Row, type ComponentCard } from "../card";
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
  PaginationRoot,
} from "./pagination";

const noop = () => undefined;

export const card: ComponentCard = {
  name: "Pagination",
  group: "Navigation",
  height: 254,
  render: () => (
    <div>
      <Row label="few pages">
        <Pagination total={5} current={2} onPageChange={noop} />
      </Row>
      <Row label="many pages">
        <Pagination total={42} current={20} onPageChange={noop} />
      </Row>
      <Row label="composed">
        <PaginationRoot>
          <PaginationContent>
            <PaginationItem>
              <PaginationPrevious href="#" />
            </PaginationItem>
            <PaginationItem>
              <PaginationLink href="#">1</PaginationLink>
            </PaginationItem>
            <PaginationItem>
              <PaginationLink href="#" isActive>
                2
              </PaginationLink>
            </PaginationItem>
            <PaginationItem>
              <PaginationEllipsis />
            </PaginationItem>
            <PaginationItem>
              <PaginationNext href="#" />
            </PaginationItem>
          </PaginationContent>
        </PaginationRoot>
      </Row>
    </div>
  ),
};
