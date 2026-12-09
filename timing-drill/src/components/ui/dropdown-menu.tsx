import { Menu } from "@base-ui/react/menu";
import { Check, ChevronRight } from "lucide-react";
import type { ComponentProps } from "react";

/**
 * shadcn/ui Base Dropdown Menu (https://ui.shadcn.com/docs/components/base/dropdown-menu)
 * 와 같은 구성·API를 이 프로젝트의 토큰 CSS로 구현한 래퍼다.
 * 실제 포커스 이동·키보드 탐색·포지셔닝은 Base UI Menu 프리미티브가 담당한다.
 */

export type DropdownMenuProps = ComponentProps<typeof Menu.Root>;
export type DropdownMenuTriggerProps = ComponentProps<typeof Menu.Trigger>;
export type DropdownMenuGroupProps = ComponentProps<typeof Menu.Group>;
export type DropdownMenuLabelProps = ComponentProps<typeof Menu.GroupLabel>;
export type DropdownMenuItemProps = ComponentProps<typeof Menu.Item>;
export type DropdownMenuSeparatorProps = ComponentProps<typeof Menu.Separator>;
export type DropdownMenuRadioGroupProps = ComponentProps<typeof Menu.RadioGroup>;
export type DropdownMenuRadioItemProps = ComponentProps<typeof Menu.RadioItem>;
export type DropdownMenuCheckboxItemProps = ComponentProps<typeof Menu.CheckboxItem>;
export type DropdownMenuSubProps = ComponentProps<typeof Menu.SubmenuRoot>;
export type DropdownMenuSubTriggerProps = ComponentProps<typeof Menu.SubmenuTrigger>;

type PositionerAlign = ComponentProps<typeof Menu.Positioner>["align"];
type PositionerSide = ComponentProps<typeof Menu.Positioner>["side"];

export interface DropdownMenuContentProps extends ComponentProps<typeof Menu.Popup> {
  align?: PositionerAlign;
  side?: PositionerSide;
  sideOffset?: number;
}

export function DropdownMenu(props: DropdownMenuProps) {
  return <Menu.Root {...props} />;
}

export function DropdownMenuTrigger({ className, ...props }: DropdownMenuTriggerProps) {
  return <Menu.Trigger className={className} {...props} />;
}

export function DropdownMenuContent({
  align = "end",
  side = "bottom",
  sideOffset = 6,
  className,
  children,
  ...props
}: DropdownMenuContentProps) {
  return (
    <Menu.Portal>
      <Menu.Positioner align={align} side={side} sideOffset={sideOffset} className="dropdown-menu-positioner">
        <Menu.Popup className={`dropdown-menu-content ${className ?? ""}`.trim()} {...props}>
          {children}
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  );
}

export function DropdownMenuGroup({ className, ...props }: DropdownMenuGroupProps) {
  return <Menu.Group className={className} {...props} />;
}

export function DropdownMenuLabel({ className, ...props }: DropdownMenuLabelProps) {
  return <Menu.GroupLabel className={`dropdown-menu-label ${className ?? ""}`.trim()} {...props} />;
}

export function DropdownMenuItem({ className, ...props }: DropdownMenuItemProps) {
  return <Menu.Item className={`dropdown-menu-item ${className ?? ""}`.trim()} {...props} />;
}

export function DropdownMenuSeparator({ className, ...props }: DropdownMenuSeparatorProps) {
  return <Menu.Separator className={`dropdown-menu-separator ${className ?? ""}`.trim()} {...props} />;
}

export function DropdownMenuRadioGroup({ className, ...props }: DropdownMenuRadioGroupProps) {
  return <Menu.RadioGroup className={className} {...props} />;
}

export function DropdownMenuRadioItem({ className, children, ...props }: DropdownMenuRadioItemProps) {
  return (
    <Menu.RadioItem
      className={`dropdown-menu-item dropdown-menu-radio-item ${className ?? ""}`.trim()}
      {...props}
    >
      <Menu.RadioItemIndicator className="dropdown-menu-item-indicator" aria-hidden="true">
        <Check size={14} strokeWidth={2.5} />
      </Menu.RadioItemIndicator>
      {children}
    </Menu.RadioItem>
  );
}

export function DropdownMenuCheckboxItem({ className, children, ...props }: DropdownMenuCheckboxItemProps) {
  return (
    <Menu.CheckboxItem
      className={`dropdown-menu-item dropdown-menu-checkbox-item ${className ?? ""}`.trim()}
      {...props}
    >
      <Menu.CheckboxItemIndicator className="dropdown-menu-item-indicator" aria-hidden="true">
        <Check size={14} strokeWidth={2.5} />
      </Menu.CheckboxItemIndicator>
      {children}
    </Menu.CheckboxItem>
  );
}

export function DropdownMenuShortcut({ className, ...props }: ComponentProps<"span">) {
  return (
    <span className={`dropdown-menu-shortcut ${className ?? ""}`.trim()} aria-hidden="true" {...props} />
  );
}

export function DropdownMenuSub(props: DropdownMenuSubProps) {
  return <Menu.SubmenuRoot {...props} />;
}

export function DropdownMenuSubTrigger({ className, children, ...props }: DropdownMenuSubTriggerProps) {
  return (
    <Menu.SubmenuTrigger
      className={`dropdown-menu-item dropdown-menu-sub-trigger ${className ?? ""}`.trim()}
      {...props}
    >
      {children}
      <ChevronRight size={14} className="dropdown-menu-sub-chevron" aria-hidden="true" />
    </Menu.SubmenuTrigger>
  );
}

export function DropdownMenuSubContent({
  className,
  children,
  ...props
}: Omit<DropdownMenuContentProps, "align" | "side" | "sideOffset">) {
  return (
    <Menu.Portal>
      <Menu.Positioner side="inline-end" align="start" sideOffset={-4} className="dropdown-menu-positioner">
        <Menu.Popup className={`dropdown-menu-content ${className ?? ""}`.trim()} {...props}>
          {children}
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  );
}
