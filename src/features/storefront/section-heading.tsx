import type { ReactNode } from "react";

export type SectionHeadingAlign = "start" | "center" | "split";
export type SectionHeadingSize = "display" | "section";
export type HeadingLevel = "h1" | "h2" | "h3" | "h4";

const SIZE_CLASSES: Record<SectionHeadingSize, string> = {
  display: "sf-heading-display",
  section: "sf-heading-section",
};

export function SectionHeading({
  id,
  as = "h2",
  eyebrow,
  title,
  description,
  align = "start",
  size = "section",
  action,
  className = "",
}: {
  id?: string;
  as?: HeadingLevel;
  eyebrow?: string;
  title: string;
  description?: string;
  align?: SectionHeadingAlign;
  size?: SectionHeadingSize;
  action?: ReactNode;
  className?: string;
}) {
  const Heading = as;

  if (align === "split") {
    return (
      <div
        className={`flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between ${className}`.trim()}
      >
        <div className="min-w-0 max-w-2xl">
          {eyebrow ? <p className="sf-eyebrow mb-3">{eyebrow}</p> : null}
          <Heading
            id={id}
            className={`${SIZE_CLASSES[size]} text-[var(--sf-ink)]`}
          >
            {title}
          </Heading>
          {description ? (
            <p className="mt-4 max-w-xl text-[var(--sf-text-lead)] leading-relaxed text-[var(--sf-ink-soft)]">
              {description}
            </p>
          ) : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
    );
  }

  const alignment =
    align === "center"
      ? "mx-auto max-w-2xl text-center items-center"
      : "max-w-2xl items-start";

  return (
    <div className={`flex flex-col ${alignment} ${className}`.trim()}>
      {eyebrow ? <p className="sf-eyebrow mb-3">{eyebrow}</p> : null}
      <Heading id={id} className={`${SIZE_CLASSES[size]} text-[var(--sf-ink)]`}>
        {title}
      </Heading>
      {description ? (
        <p className="mt-4 text-[var(--sf-text-lead)] leading-relaxed text-[var(--sf-ink-soft)]">
          {description}
        </p>
      ) : null}
      {action ? <div className="mt-6">{action}</div> : null}
    </div>
  );
}
