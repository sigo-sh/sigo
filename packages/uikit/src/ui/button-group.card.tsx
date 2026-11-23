import { ChevronDown, Minus, Plus } from "lucide-react";

import { Row, type ComponentCard } from "../card";
import { Button } from "./button";
import { ButtonGroup, ButtonGroupSeparator, ButtonGroupText } from "./button-group";

export const card: ComponentCard = {
  name: "ButtonGroup",
  group: "Actions",
  height: 240,
  render: () => (
    <div>
      <Row label="horizontal">
        <ButtonGroup>
          <Button variant="outline">Day</Button>
          <Button variant="outline">Week</Button>
          <Button variant="outline">Month</Button>
        </ButtonGroup>
        <ButtonGroup>
          <Button variant="secondary">Archive</Button>
          <ButtonGroupSeparator />
          <Button variant="secondary" size="regular" iconOnly aria-label="More">
            <ChevronDown />
          </Button>
        </ButtonGroup>
      </Row>
      <Row label="text">
        <ButtonGroup>
          <ButtonGroupText>Leverage</ButtonGroupText>
          <Button variant="outline" size="regular" iconOnly aria-label="Decrease">
            <Minus />
          </Button>
          <ButtonGroupText>10x</ButtonGroupText>
          <Button variant="outline" size="regular" iconOnly aria-label="Increase">
            <Plus />
          </Button>
        </ButtonGroup>
      </Row>
      <Row label="vertical">
        <ButtonGroup orientation="vertical">
          <Button variant="outline">Long</Button>
          <Button variant="outline">Short</Button>
          <Button variant="outline">Close</Button>
        </ButtonGroup>
      </Row>
    </div>
  ),
};
