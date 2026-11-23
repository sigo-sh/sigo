import { Stage, type ComponentCard } from "../card";
import {
  NavigationMenu,
  NavigationMenuContent,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
  NavigationMenuTrigger,
  navigationMenuTriggerStyle,
} from "./navigation-menu";

const noop = () => undefined;

export const card: ComponentCard = {
  name: "NavigationMenu",
  group: "Navigation",
  height: 300,
  render: () => (
    <Stage width={640} height={250}>
      <div className="p-4">
        {/* value 受控住在打开态，viewport 以 Stage 为定位祖先 */}
        <NavigationMenu value="markets" onValueChange={noop}>
          <NavigationMenuList>
            <NavigationMenuItem value="markets">
              <NavigationMenuTrigger>Markets</NavigationMenuTrigger>
              <NavigationMenuContent>
                <ul className="grid w-80 gap-1">
                  <li>
                    <NavigationMenuLink href="#">
                      <span className="type-body font-medium">Perpetuals</span>
                      <span className="type-label text-muted-foreground">
                        Leveraged contracts on HyperCore.
                      </span>
                    </NavigationMenuLink>
                  </li>
                  <li>
                    <NavigationMenuLink href="#">
                      <span className="type-body font-medium">Spot</span>
                      <span className="type-label text-muted-foreground">
                        Trade listed tokens directly.
                      </span>
                    </NavigationMenuLink>
                  </li>
                </ul>
              </NavigationMenuContent>
            </NavigationMenuItem>
            <NavigationMenuItem value="earn">
              <NavigationMenuTrigger>Earn</NavigationMenuTrigger>
              <NavigationMenuContent>
                <NavigationMenuLink href="#">Vaults</NavigationMenuLink>
              </NavigationMenuContent>
            </NavigationMenuItem>
            <NavigationMenuItem>
              <NavigationMenuLink href="#" className={navigationMenuTriggerStyle()}>
                Leaderboard
              </NavigationMenuLink>
            </NavigationMenuItem>
          </NavigationMenuList>
        </NavigationMenu>
      </div>
    </Stage>
  ),
};
