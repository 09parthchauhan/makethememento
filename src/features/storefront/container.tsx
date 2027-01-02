import type { ReactNode } from "react";

export type ContainerSize = "default" | "wide" | "narrow" | "full";
export type ContainerElement =
  "div" | "section" | "article" | "header" | "footer";

const SIZE_CLASSES: Record<ContainerSize, string> = {
  default: "mx-auto w-full max-w-[var(--sf-max-page)] px-[var(--sf-gutter)]",
  wide: "mx-auto w-full max-w-[var(--sf-max-wide)] px-[var(--sf-gutter)]",
  narrow: "mx-auto w-full max-w-[var(--sf-max-narrow)] px-[var(--sf-gutter)]",
  full: "w-full px-[var(--sf-gutter)]",
};

export function Container({
  as = "div",
  size = "default",
  className = "",
  children,
}: {
  as?: ContainerElement;
  size?: ContainerSize;
  className?: string;
  children: ReactNode;
}) {
  const Component = as;
  const classes = className
    ? `${SIZE_CLASSES[size]} ${className}`
    : SIZE_CLASSES[size];
  return <Component className={classes}>{children}</Component>;
}
