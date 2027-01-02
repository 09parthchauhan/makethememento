import type { ReactNode } from "react";

export function StorefrontShell({
  skipTargetId = "storefront-main",
  header,
  footer,
  className = "",
  children,
}: {
  skipTargetId?: string;
  header?: ReactNode;
  footer?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={[
        "storefront-shell flex min-h-screen flex-col bg-[var(--sf-surface-canvas)] text-[var(--sf-ink)]",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <a
        href={`#${skipTargetId}`}
        className="sr-only focus:not-sr-only focus:fixed focus:start-4 focus:top-4 focus:z-50 focus:rounded-[var(--sf-radius-soft)] focus:bg-[var(--sf-chocolate)] focus:px-4 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-[var(--sf-white)]"
      >
        Skip to content
      </a>
      {header}
      <main id={skipTargetId} tabIndex={-1} className="flex-1">
        {children}
      </main>
      {footer}
    </div>
  );
}
