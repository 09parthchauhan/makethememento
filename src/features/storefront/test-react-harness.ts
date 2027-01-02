/**
 * Zero-dependency React hook harness for testing interactive storefront
 * handlers, refs, and state transitions under Vitest without jsdom.
 */

type HookSlot =
  | { kind: "state"; value: unknown }
  | { kind: "ref"; ref: { current: unknown } }
  | { kind: "callback"; deps: readonly unknown[]; fn: unknown };

function depsEqual(
  prev: readonly unknown[] | undefined,
  next: readonly unknown[] | undefined,
): boolean {
  if (!prev || !next || prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i += 1) {
    if (!Object.is(prev[i], next[i])) return false;
  }
  return true;
}

export class HookHarness {
  private hooks: HookSlot[] = [];
  private cursor = 0;

  useState<T>(
    initial: T | (() => T),
  ): [T, (action: T | ((prev: T) => T)) => void] {
    const idx = this.cursor++;
    if (!this.hooks[idx]) {
      const value =
        typeof initial === "function" ? (initial as () => T)() : initial;
      this.hooks[idx] = { kind: "state", value };
    }
    const slot = this.hooks[idx];
    if (!slot || slot.kind !== "state") {
      throw new Error("Hook order mismatch in useState.");
    }
    const setState = (action: T | ((prev: T) => T)) => {
      const current = this.hooks[idx];
      if (!current || current.kind !== "state") return;
      const prev = current.value as T;
      const next =
        typeof action === "function"
          ? (action as (prev: T) => T)(prev)
          : action;
      if (!Object.is(prev, next)) current.value = next;
    };
    return [slot.value as T, setState];
  }

  useRef<T>(initial: T): { current: T } {
    const idx = this.cursor++;
    const existing = this.hooks[idx];
    if (!existing) {
      const ref = { current: initial };
      this.hooks[idx] = { kind: "ref", ref };
      return ref;
    }
    if (existing.kind !== "ref") {
      throw new Error("Hook order mismatch in useRef.");
    }
    return existing.ref as { current: T };
  }

  useCallback<T>(fn: T, deps: readonly unknown[]): T {
    const idx = this.cursor++;
    const existing = this.hooks[idx];
    if (
      existing &&
      existing.kind === "callback" &&
      depsEqual(existing.deps, deps)
    ) {
      return existing.fn as T;
    }
    this.hooks[idx] = { kind: "callback", deps, fn };
    return fn;
  }

  render<T>(fn: () => T): T {
    this.cursor = 0;
    return withActiveHarness(this, fn);
  }
}

let activeHarness: HookHarness | null = null;

function withActiveHarness<T>(harness: HookHarness | null, fn: () => T): T {
  const prev = activeHarness;
  activeHarness = harness;
  try {
    return fn();
  } finally {
    activeHarness = prev;
  }
}

export function getActiveHarness(): HookHarness | null {
  return activeHarness;
}

export function withNoHarness<T>(fn: () => T): T {
  return withActiveHarness(null, fn);
}
