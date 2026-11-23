import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { Slider } from "../src/ui/slider";

const meta: Meta<typeof Slider> = {
  title: "BASE COMPONENTS/Slider",
  component: Slider,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof Slider>;

export const Default: Story = {
  render: () => {
    const [value, setValue] = useState([50]);
    return (
      <div className="w-full max-w-sm">
        <Slider value={value} onValueChange={setValue} valueSuffix="%" min={0} max={100} step={1} />
      </div>
    );
  },
};

export const WithStepDots: Story = {
  render: () => {
    const [value, setValue] = useState([50]);
    const current = value[0] ?? 0;
    const step = 25;
    const stepCount = 5;
    return (
      <div className="w-full max-w-sm">
        <Slider
          value={value}
          onValueChange={setValue}
          valueSuffix="%"
          min={0}
          max={100}
          step={step}
          trackExtraClassName="h-0.5 flex justify-between items-center"
          trackExtra={Array.from({ length: stepCount }, (_, i) => (
            <div
              key={i}
              className={`size-1.5 rounded-full ${i <= current / step ? "bg-foreground" : "bg-fill-2"}`}
            />
          ))}
        />
      </div>
    );
  },
};

export const WithTrackLabels: Story = {
  render: () => {
    const [value, setValue] = useState([50]);
    const current = value[0] ?? 0;
    const step = 25;
    const stepCount = 5;
    const labels = ["0%", "25%", "50%", "75%", "100%"];
    return (
      <div className="w-full max-w-sm">
        <Slider
          value={value}
          onValueChange={setValue}
          valueSuffix="%"
          min={0}
          max={100}
          step={step}
          className="mb-4"
          trackExtraClassName="h-0.5 flex justify-between items-center"
          trackExtra={Array.from({ length: stepCount }, (_, i) => (
            <div
              key={i}
              className={`size-1.5 rounded-full ${i <= current / step ? "bg-foreground" : "bg-fill-2"}`}
            />
          ))}
          rootExtraClassName="top-full mt-4 flex justify-between items-center pointer-events-none"
          rootExtra={labels.map((label, i) => (
            <span
              key={i}
              className={`text-xs ${i <= current / step ? "text-foreground" : "text-muted-foreground"}`}
            >
              {label}
            </span>
          ))}
        />
      </div>
    );
  },
};

export const Disabled: Story = {
  render: () => (
    <div className="w-full max-w-sm">
      <Slider defaultValue={[50]} valueSuffix="%" disabled />
    </div>
  ),
};
