import type { PurchaseMode } from "@/server/validators/catalog";

const usdFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

export function formatUsdCents(cents: number): string {
  return usdFormatter.format(cents / 100);
}

export function formatAdminDateTime(
  isoString: string,
  timeZone?: string,
): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}

/**
 * Backend text validation allows LF (\n) in descriptions but rejects CR (\r).
 * Normalize browser-emitted CRLF/CR before validating or sending.
 */
export function normalizeDescription(value: string): string {
  return value.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
}

export function slugifyProductName(value: string): string {
  return value
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .replace(/-+$/, "");
}

export type ActivationChecklistItem = {
  id: "category" | "image" | "size";
  label: string;
  met: boolean;
};

export function buildActivationChecklist(input: {
  purchaseMode: PurchaseMode;
  categoryActive: boolean;
  imageCount: number;
  activeSizeCount: number;
}): { canActivate: boolean; items: ActivationChecklistItem[] } {
  const items: ActivationChecklistItem[] = [
    {
      id: "category",
      label: "Assigned to an active category",
      met: input.categoryActive,
    },
    {
      id: "image",
      label: "At least one gallery image uploaded",
      met: input.imageCount > 0,
    },
  ];
  if (input.purchaseMode === "buy") {
    items.push({
      id: "size",
      label: "At least one active priced size",
      met: input.activeSizeCount > 0,
    });
  }
  return { canActivate: items.every((item) => item.met), items };
}
