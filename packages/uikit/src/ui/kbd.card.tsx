import { CommandIcon } from "lucide-react";

import { Row, type ComponentCard } from "../card";
import { Kbd, KbdGroup } from "./kbd";

export const card: ComponentCard = {
  name: "Kbd",
  group: "Display",
  height: 150,
  render: () => (
    <div>
      <Row label="single">
        <Kbd>Esc</Kbd>
        <Kbd>Enter</Kbd>
        <Kbd>K</Kbd>
      </Row>
      <Row label="group">
        <KbdGroup>
          <Kbd>
            <CommandIcon />
          </Kbd>
          <Kbd>K</Kbd>
        </KbdGroup>
        <KbdGroup>
          <Kbd>Ctrl</Kbd>
          <Kbd>Shift</Kbd>
          <Kbd>P</Kbd>
        </KbdGroup>
      </Row>
    </div>
  ),
};
