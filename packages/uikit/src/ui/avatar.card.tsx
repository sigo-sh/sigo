import { CheckIcon } from "lucide-react";

import { Row, type ComponentCard } from "../card";
import { Avatar, AvatarBadge, AvatarFallback, AvatarGroup, AvatarGroupCount } from "./avatar";

const sizes = ["sm", "default", "lg"] as const;

export const card: ComponentCard = {
  name: "Avatar",
  group: "Display",
  height: 220,
  render: () => (
    <div>
      <Row label="size">
        {sizes.map((size) => (
          <Avatar key={size} size={size}>
            <AvatarFallback>BT</AvatarFallback>
          </Avatar>
        ))}
      </Row>
      <Row label="badge">
        {sizes.map((size) => (
          <Avatar key={size} size={size}>
            <AvatarFallback>ZY</AvatarFallback>
            <AvatarBadge>
              <CheckIcon />
            </AvatarBadge>
          </Avatar>
        ))}
      </Row>
      <Row label="group">
        {sizes.map((size) => (
          <AvatarGroup key={size}>
            <Avatar size={size}>
              <AvatarFallback>A</AvatarFallback>
            </Avatar>
            <Avatar size={size}>
              <AvatarFallback>B</AvatarFallback>
            </Avatar>
            <Avatar size={size}>
              <AvatarFallback>C</AvatarFallback>
            </Avatar>
            <AvatarGroupCount>+3</AvatarGroupCount>
          </AvatarGroup>
        ))}
      </Row>
    </div>
  ),
};
