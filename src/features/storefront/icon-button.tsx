import type { ComponentPropsWithRef, ReactNode } from "react";

export type IconButtonVariant = "surface" | "ghost" | "inverse";
export type IconButtonSize = "sm" | "md" | "lg";

const VARIANT_CLASSES: Record<IconButtonVariant, string> = {
  surface:
    "border border-[var(--sf-rule-strong)] bg-[var(--sf-white)] text-[var(--sf-ink)] hover:border-[var(--sf-chocolate)] hover:bg-[var(--sf-surface-warm)]",
  ghost:
    "bg-transparent text-[var(--sf-ink)] hover:bg-[var(--sf-papaya)]/65 hover:text-[var(--sf-chocolate)]",
  inverse:
    "border border-[var(--sf-white)]/35 bg-transparent text-[var(--sf-white)] hover:bg-[var(--sf-white)]/15",
};

const SIZE_CLASSES: Record<IconButtonSize, string> = {
  sm: "h-9 w-9",
  md: "h-10 w-10",
  lg: "h-11 w-11",
};

export type IconButtonProps = Omit<
  ComponentPropsWithRef<"button">,
  "aria-label" | "children"
> & {
  /** Required accessible name for screen readers. */
  label: string;
  variant?: IconButtonVariant;
  size?: IconButtonSize;
  children: ReactNode;
};

export function IconButton({
  type = "button",
  label,
  variant = "surface",
  size = "md",
  className = "",
  children,
  ...props
}: IconButtonProps) {
  return (
    <button
      {...props}
      type={type}
      aria-label={label}
      className={[
        "inline-flex shrink-0 items-center justify-center rounded-[var(--sf-radius-pill)] transition-[background-color,border-color,color,transform] duration-[var(--sf-duration-fast)] ease-[var(--sf-ease-press)] active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100",
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {children}
    </button>
  );
}
