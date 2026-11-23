import type { Meta, StoryObj } from "@storybook/react-vite";

import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
} from "../src/ui/carousel";

const SLIDES = ["BTC-PERP", "ETH-PERP", "SOL-PERP", "HYPE-PERP"];

const meta: Meta<typeof Carousel> = {
  title: "BASE COMPONENTS/Carousel",
  component: Carousel,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof Carousel>;

export const Default: Story = {
  render: () => (
    <div className="mx-12 w-72">
      <Carousel>
        <CarouselContent>
          {SLIDES.map((slide) => (
            <CarouselItem key={slide}>
              <div className="bg-card rounded-container text-body flex h-32 items-center justify-center">
                {slide}
              </div>
            </CarouselItem>
          ))}
        </CarouselContent>
        <CarouselPrevious />
        <CarouselNext />
      </Carousel>
    </div>
  ),
};
