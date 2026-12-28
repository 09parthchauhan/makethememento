"use client";

import { useSyncExternalStore } from "react";

import { formatAdminDateTime } from "./catalogue/admin-format";

const emptySubscribe = () => () => {};

/** Renders localized timestamps only after hydration to avoid SSR mismatches. */
export function AdminTimestamp({ isoString }: { isoString: string }) {
  const hydrated = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );
  return (
    <time dateTime={isoString}>
      {hydrated ? formatAdminDateTime(isoString) : "—"}
    </time>
  );
}
