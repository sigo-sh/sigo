import { Search } from "lucide-react";

import { Row, type ComponentCard } from "../card";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  InputGroupText,
  InputGroupTextarea,
} from "./input-group";

export const card: ComponentCard = {
  name: "InputGroup",
  group: "Inputs",
  height: 360,
  render: () => (
    <div>
      <Row label="inline">
        <InputGroup className="w-72">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput placeholder="Search" />
        </InputGroup>
        <InputGroup className="w-72">
          <InputGroupInput defaultValue="0.50" />
          <InputGroupAddon align="inline-end">
            <InputGroupText>USDC</InputGroupText>
          </InputGroupAddon>
        </InputGroup>
        <InputGroup className="w-72">
          <InputGroupInput placeholder="Referral code" />
          <InputGroupAddon align="inline-end">
            <InputGroupButton variant="secondary">Apply</InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
      </Row>
      <Row label="block">
        <InputGroup className="w-72">
          <InputGroupAddon align="block-start">
            <InputGroupText>Note</InputGroupText>
          </InputGroupAddon>
          <InputGroupInput placeholder="Block start" />
        </InputGroup>
        <InputGroup className="w-72">
          <InputGroupTextarea placeholder="Textarea" rows={3} />
          <InputGroupAddon align="block-end">
            <InputGroupText>0 / 280</InputGroupText>
          </InputGroupAddon>
        </InputGroup>
      </Row>
      <Row label="state">
        <InputGroup className="w-72">
          <InputGroupInput aria-invalid defaultValue="Invalid" />
        </InputGroup>
        <InputGroup className="w-72">
          <InputGroupInput disabled defaultValue="Disabled" />
        </InputGroup>
      </Row>
    </div>
  ),
};
