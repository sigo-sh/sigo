import type { Meta, StoryObj } from "@storybook/react-vite";

import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "../src/ui/accordion";

const meta: Meta<typeof Accordion> = {
  title: "BASE COMPONENTS/Accordion",
  component: Accordion,
  tags: ["autodocs"],
  decorators: [
    (Story) => (
      <div className="bg-background rounded-lg p-6">
        <Story />
      </div>
    ),
  ],
};

export default meta;
type Story = StoryObj<typeof Accordion>;

const faqItems = [
  {
    question: "What is XP?",
    answer:
      "A: XP is a reward used during the Pre-TGE Season to incentivize user activities, including but not limited to inviting users to download the mobile app, product engagement, and providing liquidity.",
  },
  {
    question: "How can I boost my XP?",
    answer:
      "A: You can boost your XP by actively participating in trading activities, referring friends, providing liquidity, and completing daily tasks on the platform.",
  },
  {
    question: "When does the season end?",
    answer:
      "A: The season duration is announced at the start of each season. Please check the official announcements for the most up-to-date information.",
  },
];

export const Default: Story = {
  render: () => (
    <Accordion type="single" collapsible defaultValue="item-0" className="w-full max-w-3xl">
      {faqItems.map((item, index) => (
        <AccordionItem key={index} value={`item-${index}`}>
          <AccordionTrigger>{item.question}</AccordionTrigger>
          <AccordionContent>{item.answer}</AccordionContent>
        </AccordionItem>
      ))}
    </Accordion>
  ),
};

export const Multiple: Story = {
  render: () => (
    <Accordion type="multiple" defaultValue={["item-0", "item-1"]} className="w-full max-w-3xl">
      {faqItems.map((item, index) => (
        <AccordionItem key={index} value={`item-${index}`}>
          <AccordionTrigger>{item.question}</AccordionTrigger>
          <AccordionContent>{item.answer}</AccordionContent>
        </AccordionItem>
      ))}
    </Accordion>
  ),
};

export const AllCollapsed: Story = {
  render: () => (
    <Accordion type="single" collapsible className="w-full max-w-3xl">
      {faqItems.map((item, index) => (
        <AccordionItem key={index} value={`item-${index}`}>
          <AccordionTrigger>{item.question}</AccordionTrigger>
          <AccordionContent>{item.answer}</AccordionContent>
        </AccordionItem>
      ))}
    </Accordion>
  ),
};
