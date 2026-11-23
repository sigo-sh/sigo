import { Stage, type ComponentCard } from "../card";
import {
  Menubar,
  MenubarCheckboxItem,
  MenubarContent,
  MenubarItem,
  MenubarMenu,
  MenubarRadioGroup,
  MenubarRadioItem,
  MenubarSeparator,
  MenubarShortcut,
  MenubarSub,
  MenubarSubContent,
  MenubarSubTrigger,
  MenubarTrigger,
} from "./menubar";

const noop = () => undefined;

export const card: ComponentCard = {
  name: "Menubar",
  group: "Navigation",
  height: 360,
  render: () => (
    <Stage width={640} height={310}>
      <div className="p-4">
        {/* value 受控住在 View 菜单的打开态 */}
        <Menubar value="view" onValueChange={noop}>
          <MenubarMenu value="file">
            <MenubarTrigger>File</MenubarTrigger>
            <MenubarContent>
              <MenubarItem>New order</MenubarItem>
            </MenubarContent>
          </MenubarMenu>
          <MenubarMenu value="view">
            <MenubarTrigger>View</MenubarTrigger>
            <MenubarContent>
              <MenubarCheckboxItem checked>Show order book</MenubarCheckboxItem>
              <MenubarCheckboxItem>Show trades</MenubarCheckboxItem>
              <MenubarSeparator />
              <MenubarRadioGroup value="dense">
                <MenubarRadioItem value="dense">Dense rows</MenubarRadioItem>
                <MenubarRadioItem value="comfortable">Comfortable rows</MenubarRadioItem>
              </MenubarRadioGroup>
              <MenubarSeparator />
              <MenubarSub open>
                <MenubarSubTrigger>Layout</MenubarSubTrigger>
                <MenubarSubContent>
                  <MenubarItem>Classic</MenubarItem>
                  <MenubarItem>Focus</MenubarItem>
                </MenubarSubContent>
              </MenubarSub>
              <MenubarItem variant="destructive">
                Reset layout <MenubarShortcut>⌘R</MenubarShortcut>
              </MenubarItem>
            </MenubarContent>
          </MenubarMenu>
        </Menubar>
      </div>
    </Stage>
  ),
};
