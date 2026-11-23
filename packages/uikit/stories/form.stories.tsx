import { useForm } from "react-hook-form";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { Button } from "../src/ui/button";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "../src/ui/form";
import { Input } from "../src/ui/input";

const meta: Meta = {
  title: "BASE COMPONENTS/Form",
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj;

interface WalletForm {
  label: string;
}

function FormDemo() {
  const form = useForm<WalletForm>({ defaultValues: { label: "" } });
  return (
    <Form {...form}>
      <form
        className="flex w-80 flex-col gap-4"
        noValidate
        onSubmit={(event) => void form.handleSubmit(() => undefined)(event)}
      >
        <FormField
          control={form.control}
          name="label"
          rules={{ required: "Enter a wallet label" }}
          render={({ field }) => (
            <FormItem>
              <FormLabel>Wallet Label</FormLabel>
              <FormControl>
                <Input placeholder="Main account" {...field} />
              </FormControl>
              <FormDescription>Only you can see this label.</FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        <Button type="submit">Save</Button>
      </form>
    </Form>
  );
}

// 提交空值可看校验失败态
export const Validation: Story = {
  render: () => <FormDemo />,
};
