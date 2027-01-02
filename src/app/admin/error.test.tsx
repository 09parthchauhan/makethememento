import { isValidElement, type ReactElement } from "react";
import { describe, expect, test, vi } from "vitest";

import { AdminErrorBanner } from "@/features/admin/admin-feedback";

import AdminError from "./error";

function findBannerProps(node: unknown): { onRetry?: () => void } | undefined {
  if (!isValidElement(node)) return undefined;
  const el = node as ReactElement<{
    children?: unknown;
    onRetry?: () => void;
  }>;
  if (el.type === AdminErrorBanner) {
    return el.props;
  }
  const children = el.props.children;
  if (Array.isArray(children)) {
    for (const child of children) {
      const found = findBannerProps(child);
      if (found) return found;
    }
  } else {
    return findBannerProps(children);
  }
  return undefined;
}

describe("AdminError boundary", () => {
  test("wires retry action to Next.js retry() rather than reset()", () => {
    const retry = vi.fn();
    const reset = vi.fn();

    const tree = AdminError({
      error: new Error("boom"),
      retry,
      reset,
    });

    const bannerProps = findBannerProps(tree);
    expect(bannerProps?.onRetry).toBeTypeOf("function");
    bannerProps?.onRetry?.();

    expect(retry).toHaveBeenCalledTimes(1);
    expect(reset).not.toHaveBeenCalled();
  });
});
