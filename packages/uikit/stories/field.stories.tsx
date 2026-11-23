import type { Meta, StoryObj } from "@storybook/react-vite";

import { Button } from "../src/ui/button";
import { Checkbox } from "../src/ui/checkbox";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSeparator,
  FieldSet,
  FieldTitle,
} from "../src/ui/field";
import { Input } from "../src/ui/input";
import { RadioGroup, RadioGroupItem } from "../src/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../src/ui/select";
import { Switch } from "../src/ui/switch";
import { Textarea } from "../src/ui/textarea";

const meta: Meta = {
  title: "BASE COMPONENTS/Form&Field",
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component:
          "Field components for building forms with labels, descriptions, errors, and various orientations.",
      },
    },
  },
};

export default meta;
type Story = StoryObj;

// ---- Basic Field ----

export const Basic: Story = {
  name: "Basic Field",
  render: () => (
    <div className="w-[320px] space-y-2">
      <Field>
        <FieldLabel htmlFor="email">Email</FieldLabel>
        <Input id="email" placeholder="Enter your email" />
      </Field>
      <Field>
        <FieldLabel htmlFor="password">Password</FieldLabel>
        <Input id="password" type="password" placeholder="Enter your password" />
      </Field>
    </div>
  ),
};

// ---- Orientations ----

export const OrientationVertical: Story = {
  name: "Orientation - Vertical (Default)",
  render: () => (
    <div className="w-[320px] space-y-2">
      <Field orientation="vertical">
        <FieldLabel htmlFor="username">Username</FieldLabel>
        <Input id="username" placeholder="Enter username" />
      </Field>
      <Field orientation="vertical">
        <FieldLabel htmlFor="password">Password</FieldLabel>
        <Input id="password" type="password" placeholder="Enter your password" />
      </Field>
    </div>
  ),
};

export const OrientationHorizontal: Story = {
  name: "Orientation - Horizontal",
  render: () => (
    <div className="w-[400px]">
      <Field orientation="horizontal">
        <FieldLabel htmlFor="name">Full Name</FieldLabel>
        <Input id="name" placeholder="Enter your name" />
      </Field>
    </div>
  ),
};

export const OrientationResponsive: Story = {
  name: "Orientation - Responsive",
  render: () => (
    <div className="w-full max-w-md">
      <FieldGroup>
        <Field orientation="responsive">
          <FieldLabel htmlFor="resp-email">Email Address</FieldLabel>
          <Input id="resp-email" placeholder="Vertical on mobile, horizontal on desktop" />
        </Field>
      </FieldGroup>
    </div>
  ),
};

// ---- With Description ----

export const WithDescription: Story = {
  name: "With Description",
  render: () => (
    <div className="w-[320px]">
      <Field>
        <FieldLabel htmlFor="password">Password</FieldLabel>
        <Input id="password" type="password" placeholder="Enter password" />
        <FieldDescription>Must be at least 8 characters long.</FieldDescription>
      </Field>
    </div>
  ),
};

// ---- With Error ----

export const WithError: Story = {
  name: "With Error",
  render: () => (
    <div className="w-[320px]">
      <Field data-invalid="true">
        <FieldLabel htmlFor="email-error">Email</FieldLabel>
        <Input id="email-error" defaultValue="invalid-email" destructive />
        <FieldError>Please enter a valid email address.</FieldError>
      </Field>
    </div>
  ),
};

export const WithMultipleErrors: Story = {
  name: "With Multiple Errors",
  render: () => (
    <div className="w-[320px]">
      <Field data-invalid="true">
        <FieldLabel htmlFor="pwd-errors">Password</FieldLabel>
        <Input id="pwd-errors" type="password" destructive />
        <FieldError
          errors={[
            { message: "Password is required" },
            { message: "Must contain at least one uppercase letter" },
            { message: "Must contain at least one number" },
          ]}
        />
      </Field>
    </div>
  ),
};

// ---- FieldContent ----

export const WithFieldContent: Story = {
  name: "With FieldContent",
  render: () => (
    <div className="w-[320px]">
      <Field>
        <FieldLabel htmlFor="bio">Bio</FieldLabel>
        <FieldContent>
          <Input id="bio" placeholder="Tell us about yourself" />
          <FieldDescription>Write a short bio about yourself.</FieldDescription>
        </FieldContent>
      </Field>
    </div>
  ),
};

// ---- FieldTitle ----

export const WithFieldTitle: Story = {
  name: "With FieldTitle",
  render: () => (
    <div className="w-[320px] space-y-4">
      <Field>
        <FieldTitle>Account Settings</FieldTitle>
        <Input placeholder="Enter setting value" />
      </Field>
      <Field>
        <FieldTitle>
          <span>Notifications</span>
          <span className="text-muted-foreground text-xs">(Optional)</span>
        </FieldTitle>
        <Input placeholder="Notification preference" />
      </Field>
    </div>
  ),
};

// ---- FieldGroup ----

export const FieldGroupExample: Story = {
  name: "FieldGroup",
  render: () => (
    <FieldGroup className="w-[320px]">
      <Field>
        <FieldLabel htmlFor="first">First Name</FieldLabel>
        <Input id="first" placeholder="John" />
      </Field>
      <Field>
        <FieldLabel htmlFor="last">Last Name</FieldLabel>
        <Input id="last" placeholder="Doe" />
      </Field>
      <Field>
        <FieldLabel htmlFor="email-group">Email</FieldLabel>
        <Input id="email-group" placeholder="john@example.com" />
      </Field>
    </FieldGroup>
  ),
};

// ---- FieldSet & FieldLegend ----

export const FieldSetExample: Story = {
  name: "FieldSet with Legend",
  render: () => (
    <FieldSet className="w-[320px]">
      <FieldLegend>Personal Information</FieldLegend>
      <Field>
        <FieldLabel htmlFor="fs-name">Full Name</FieldLabel>
        <Input id="fs-name" placeholder="Enter your name" />
      </Field>
      <Field>
        <FieldLabel htmlFor="fs-email">Email</FieldLabel>
        <Input id="fs-email" placeholder="Enter your email" />
      </Field>
    </FieldSet>
  ),
};

export const FieldLegendVariants: Story = {
  name: "FieldLegend Variants",
  render: () => (
    <div className="flex w-[400px] flex-col gap-4">
      <FieldSet>
        <FieldLegend variant="legend">Legend Variant (Default)</FieldLegend>
        <Field>
          <FieldLabel htmlFor="leg1">Input</FieldLabel>
          <Input id="leg1" placeholder="Placeholder" />
        </Field>
      </FieldSet>
      <FieldSet>
        <FieldLegend variant="label">Label Variant</FieldLegend>
        <Field>
          <FieldLabel htmlFor="leg2">Input</FieldLabel>
          <Input id="leg2" placeholder="Placeholder" />
        </Field>
      </FieldSet>
    </div>
  ),
};

// ---- FieldSeparator ----

export const WithSeparator: Story = {
  name: "With FieldSeparator",
  render: () => (
    <FieldGroup className="w-[320px]">
      <Field>
        <FieldLabel htmlFor="sep-name">Name</FieldLabel>
        <Input id="sep-name" placeholder="Your name" />
      </Field>
      <FieldSeparator />
      <Field>
        <FieldLabel htmlFor="sep-email">Email</FieldLabel>
        <Input id="sep-email" placeholder="Your email" />
      </Field>
      <FieldSeparator>or</FieldSeparator>
      <Field>
        <FieldLabel htmlFor="sep-phone">Phone</FieldLabel>
        <Input id="sep-phone" placeholder="Your phone" />
      </Field>
    </FieldGroup>
  ),
};

// ---- With Checkbox ----

export const WithCheckbox: Story = {
  name: "With Checkbox",
  render: () => (
    <div className="w-[320px] space-y-2">
      <Field orientation="horizontal">
        <Checkbox id="terms" />
        <FieldLabel htmlFor="terms">Accept terms and conditions</FieldLabel>
      </Field>
      <Field orientation="horizontal">
        <Checkbox id="newsletter" />
        <FieldContent>
          <FieldLabel htmlFor="newsletter">Subscribe to newsletter</FieldLabel>
          <FieldDescription>Receive weekly updates about new features.</FieldDescription>
        </FieldContent>
      </Field>
    </div>
  ),
};

// ---- With Radio Group ----

export const WithRadioGroup: Story = {
  name: "With RadioGroup",
  render: () => (
    <FieldSet className="w-[320px]">
      <FieldLegend>Select your plan</FieldLegend>
      <RadioGroup defaultValue="free">
        <Field orientation="horizontal">
          <RadioGroupItem value="free" id="plan-free" />
          <FieldContent>
            <FieldLabel htmlFor="plan-free">Free</FieldLabel>
            <FieldDescription>Basic features, limited usage</FieldDescription>
          </FieldContent>
        </Field>
        <Field orientation="horizontal">
          <RadioGroupItem value="pro" id="plan-pro" />
          <FieldContent>
            <FieldLabel htmlFor="plan-pro">Pro</FieldLabel>
            <FieldDescription>All features, unlimited usage</FieldDescription>
          </FieldContent>
        </Field>
        <Field orientation="horizontal">
          <RadioGroupItem value="enterprise" id="plan-enterprise" />
          <FieldContent>
            <FieldLabel htmlFor="plan-enterprise">Enterprise</FieldLabel>
            <FieldDescription>Custom solutions, dedicated support</FieldDescription>
          </FieldContent>
        </Field>
      </RadioGroup>
    </FieldSet>
  ),
};

// ---- With Switch ----

export const WithSwitch: Story = {
  name: "With Switch",
  render: () => (
    <div className="w-[320px] space-y-4">
      <Field orientation="horizontal">
        <FieldLabel htmlFor="dark-mode">Dark Mode</FieldLabel>
        <Switch id="dark-mode" />
      </Field>
      <Field orientation="horizontal">
        <FieldContent>
          <FieldLabel htmlFor="notifications">Push Notifications</FieldLabel>
          <FieldDescription>Get notified about important updates</FieldDescription>
        </FieldContent>
        <Switch id="notifications" />
      </Field>
    </div>
  ),
};

// ---- Disabled State ----

export const Disabled: Story = {
  name: "Disabled State",
  render: () => (
    <div className="w-[320px] space-y-4">
      <Field data-disabled="true">
        <FieldLabel htmlFor="disabled-input">Disabled Field</FieldLabel>
        <Input id="disabled-input" disabled placeholder="Cannot edit" />
        <FieldDescription>This field is disabled.</FieldDescription>
      </Field>
      <Field orientation="horizontal" data-disabled="true">
        <Checkbox id="disabled-checkbox" disabled />
        <FieldLabel htmlFor="disabled-checkbox">Disabled checkbox</FieldLabel>
      </Field>
    </div>
  ),
};

// ---- Complex Form Example ----

export const ComplexForm: Story = {
  name: "Complex Form Example",
  render: () => (
    <div className="w-[400px]">
      <FieldSet>
        <FieldLegend>Create Account</FieldLegend>
        <FieldDescription>Fill in your details to create a new account.</FieldDescription>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="cf-email">Email</FieldLabel>
            <Input id="cf-email" type="email" placeholder="you@example.com" />
          </Field>
          <Field>
            <FieldLabel htmlFor="cf-password">Password</FieldLabel>
            <Input id="cf-password" type="password" placeholder="Create a password" />
            <FieldDescription>Must be at least 8 characters.</FieldDescription>
          </Field>
          <FieldSeparator>Account Options</FieldSeparator>
          <Field orientation="horizontal">
            <Checkbox id="cf-terms" />
            <FieldContent>
              <FieldLabel htmlFor="cf-terms">I agree to the Terms of Service</FieldLabel>
              <FieldDescription>
                By checking this, you agree to our{" "}
                <a href="#" className="underline">
                  terms
                </a>
                .
              </FieldDescription>
            </FieldContent>
          </Field>
          <Field orientation="horizontal">
            <Checkbox id="cf-newsletter" defaultChecked />
            <FieldLabel htmlFor="cf-newsletter">Send me product updates</FieldLabel>
          </Field>
        </FieldGroup>
      </FieldSet>
    </div>
  ),
};

// ---- All Orientations Comparison ----

export const AllOrientations: Story = {
  name: "All Orientations Comparison",
  render: () => (
    <div className="space-y-8">
      <div>
        <p className="text-muted-foreground mb-2 text-xs">Vertical (default)</p>
        <div className="border-border w-[300px] rounded border p-4">
          <Field orientation="vertical">
            <FieldLabel htmlFor="v1">Label</FieldLabel>
            <Input id="v1" placeholder="Input" />
            <FieldDescription>Description text</FieldDescription>
          </Field>
        </div>
      </div>
      <div>
        <p className="text-muted-foreground mb-2 text-xs">Horizontal</p>
        <div className="border-border w-[400px] rounded border p-4">
          <Field orientation="horizontal">
            <FieldLabel htmlFor="h1">Label</FieldLabel>
            <Input id="h1" placeholder="Input" />
          </Field>
        </div>
      </div>
      <div>
        <p className="text-muted-foreground mb-2 text-xs">Responsive (resize window to see)</p>
        <div className="border-border w-full max-w-md rounded border p-4">
          <FieldGroup>
            <Field orientation="responsive">
              <FieldLabel htmlFor="r1">Label</FieldLabel>
              <Input id="r1" placeholder="Input" />
            </Field>
          </FieldGroup>
        </div>
      </div>
    </div>
  ),
};

// ---- All-In-One ----
export const AllInOne: Story = {
  name: "All-In-One Example",
  render: () => (
    <div className="w-full max-w-md">
      <form>
        <FieldGroup>
          <FieldSet>
            <FieldLegend>Payment Method</FieldLegend>
            <FieldDescription>All transactions are secure and encrypted</FieldDescription>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="checkout-7j9-card-name-43j">Name on Card</FieldLabel>
                <Input id="checkout-7j9-card-name-43j" placeholder="Evil Rabbit" required />
              </Field>
              <Field>
                <FieldLabel htmlFor="checkout-7j9-card-number-uw1">Card Number</FieldLabel>
                <Input
                  id="checkout-7j9-card-number-uw1"
                  placeholder="1234 5678 9012 3456"
                  required
                />
                <FieldDescription>Enter your 16-digit card number</FieldDescription>
              </Field>
              <div className="grid grid-cols-3 gap-4">
                <Field>
                  <FieldLabel htmlFor="checkout-exp-month-ts6">Month</FieldLabel>
                  <Select defaultValue="">
                    <SelectTrigger
                      id="checkout-exp-month-ts6"
                      className="border-border min-h-10 border"
                    >
                      <SelectValue placeholder="MM" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="01">01</SelectItem>
                        <SelectItem value="02">02</SelectItem>
                        <SelectItem value="03">03</SelectItem>
                        <SelectItem value="04">04</SelectItem>
                        <SelectItem value="05">05</SelectItem>
                        <SelectItem value="06">06</SelectItem>
                        <SelectItem value="07">07</SelectItem>
                        <SelectItem value="08">08</SelectItem>
                        <SelectItem value="09">09</SelectItem>
                        <SelectItem value="10">10</SelectItem>
                        <SelectItem value="11">11</SelectItem>
                        <SelectItem value="12">12</SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel htmlFor="checkout-7j9-exp-year-f59">Year</FieldLabel>
                  <Select defaultValue="">
                    <SelectTrigger
                      id="checkout-7j9-exp-year-f59"
                      className="border-border min-h-10 border"
                    >
                      <SelectValue placeholder="YYYY" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="2024">2024</SelectItem>
                        <SelectItem value="2025">2025</SelectItem>
                        <SelectItem value="2026">2026</SelectItem>
                        <SelectItem value="2027">2027</SelectItem>
                        <SelectItem value="2028">2028</SelectItem>
                        <SelectItem value="2029">2029</SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel htmlFor="checkout-7j9-cvv">CVV</FieldLabel>
                  <Input id="checkout-7j9-cvv" placeholder="123" required />
                </Field>
              </div>
            </FieldGroup>
          </FieldSet>
          <FieldSeparator />
          <FieldSet>
            <FieldLegend>Billing Address</FieldLegend>
            <FieldDescription>
              The billing address associated with your payment method
            </FieldDescription>
            <FieldGroup>
              <Field orientation="horizontal">
                <Checkbox id="checkout-7j9-same-as-shipping-wgm" defaultChecked />
                <FieldLabel htmlFor="checkout-7j9-same-as-shipping-wgm" className="font-normal">
                  Same as shipping address
                </FieldLabel>
              </Field>
            </FieldGroup>
          </FieldSet>
          <FieldSet>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="checkout-7j9-optional-comments">Comments</FieldLabel>
                <Textarea
                  id="checkout-7j9-optional-comments"
                  placeholder="Add any additional comments"
                  className="resize-none"
                />
              </Field>
            </FieldGroup>
          </FieldSet>
          <Field orientation="horizontal">
            <Button type="submit">Submit</Button>
            <Button variant="outline" type="button">
              Cancel
            </Button>
          </Field>
        </FieldGroup>
      </form>
    </div>
  ),
};
