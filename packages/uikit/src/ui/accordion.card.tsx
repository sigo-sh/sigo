import type { ComponentCard } from "../card";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "./accordion";

export const card: ComponentCard = {
  name: "Accordion",
  group: "Navigation",
  height: 280,
  render: () => (
    <Accordion type="single" collapsible defaultValue="margin" className="w-full max-w-xl">
      <AccordionItem value="margin">
        <AccordionTrigger>How is margin calculated?</AccordionTrigger>
        <AccordionContent className="type-body text-muted-foreground">
          Initial margin is notional divided by leverage; maintenance margin follows the
          asset&apos;s tier schedule.
        </AccordionContent>
      </AccordionItem>
      <AccordionItem value="funding">
        <AccordionTrigger>When is funding paid?</AccordionTrigger>
        <AccordionContent className="type-body text-muted-foreground">Every hour.</AccordionContent>
      </AccordionItem>
      <AccordionItem value="fees">
        <AccordionTrigger>What are the fees?</AccordionTrigger>
        <AccordionContent className="type-body text-muted-foreground">
          Maker and taker fees depend on 14-day volume.
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  ),
};
