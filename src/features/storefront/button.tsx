import Link from "next/link";
import type { ComponentPropsWithRef, ReactNode } from "react";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "inverse";
export type ButtonSize = "sm" | "md" | "lg";

const BASE_CLASSES =
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[var(--sf-radius-soft)] font-semibold tracking-[0.01em] transition-[background-color,border-color,color,transform] duration-[var(--sf-duration-fast)] ease-[var(--sf-ease-press)] active:translate-y-px disabled:cursor-not-allowed disabled:opacity-55 disabled:active:translate-y-0";

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "sf-btn-sheen bg-[var(--sf-chocolate)] text-[var(--sf-white)] hover:bg-[var(--sf-chocolate-deep)]",
  secondary:
    "border border-[var(--sf-chocolate)] bg-transparent text-[var(--sf-chocolate)] hover:bg-[var(--sf-papaya)]/70",
  ghost:
    "bg-transparent text-[var(--sf-ink)] hover:bg-[var(--sf-papaya)]/60 hover:text-[var(--sf-chocolate)]",
  inverse:
    "bg-[var(--sf-white)] text-[var(--sf-ink)] hover:bg-[var(--sf-papaya)]",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "min-h-9 px-3.5 text-xs uppercase tracking-[0.12em]",
  md: "min-h-11 px-5 text-sm",
  lg: "min-h-12 px-7 text-sm uppercase tracking-[0.1em]",
};

export function buttonClasses({
  variant = "primary",
  size = "md",
  fullWidth = false,
  className = "",
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  className?: string;
} = {}): string {
  return [
    BASE_CLASSES,
    VARIANT_CLASSES[variant],
    SIZE_CLASSES[size],
    fullWidth ? "w-full" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");
}

function LoadingSpinner() {
  return (
    <span
      aria-hidden="true"
      className="sf-spinner inline-block h-3.5 w-3.5 rounded-full border-2 border-current border-r-transparent"
    />
  );
}

export type ButtonProps = ComponentPropsWithRef<"button"> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  loading?: boolean;
  loadingLabel?: string;
};

export function Button({
  type = "button",
  variant = "primary",
  size = "md",
  fullWidth = false,
  loading = false,
  loadingLabel,
  disabled = false,
  className = "",
  children,
  ...props
}: ButtonProps) {
  const isDisabled = disabled || loading;

  return (
    <button
      {...props}
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={buttonClasses({ variant, size, fullWidth, className })}
    >
      {loading ? <LoadingSpinner /> : null}
      <span>{loading && loadingLabel ? loadingLabel : children}</span>
    </button>
  );
}

export type ButtonLinkProps = Omit<
  ComponentPropsWithRef<typeof Link>,
  "className" | "children"
> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  className?: string;
  /** Optional alias for `aria-label`; preserved for existing callers. */
  ariaLabel?: string;
  children: ReactNode;
};

export function ButtonLink({
  variant = "primary",
  size = "md",
  fullWidth = false,
  className = "",
  ariaLabel,
  "aria-label": ariaLabelAttr,
  children,
  ...props
}: ButtonLinkProps) {
  return (
    <Link
      {...props}
      aria-label={ariaLabelAttr ?? ariaLabel}
      className={buttonClasses({ variant, size, fullWidth, className })}
    >
      {children}
    </Link>
  );
}
