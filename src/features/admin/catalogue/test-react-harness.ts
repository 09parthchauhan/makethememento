/**
 * Zero-dependency React hook harness for testing real client component
 * handlers, state transitions, and effects under Vitest (node environment)
 * without adding jsdom or Testing Library.
 */

type Cleanup = void | (() => void);

type HookState =
  | { kind: "state"; value: unknown }
  | { kind: "ref"; ref: { current: unknown } }
  | { kind: "memo"; deps: readonly unknown[]; value: unknown }
  | { kind: "callback"; deps: readonly unknown[]; fn: unknown }
  | {
      kind: "effect";
      deps: readonly unknown[] | undefined;
      effect: () => Cleanup;
      cleanup: Cleanup;
      pending: boolean;
    };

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
  private hooks: HookState[] = [];
  private cursor = 0;

  useState<T>(
    initial: T | (() => T),
  ): [T, (action: T | ((prev: T) => T)) => void] {
    const idx = this.cursor++;
    const existing = this.hooks[idx];
    if (!existing) {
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
      if (!Object.is(prev, next)) {
        current.value = next;
      }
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

  useMemo<T>(factory: () => T, deps: readonly unknown[]): T {
    const idx = this.cursor++;
    const existing = this.hooks[idx];
    if (
      existing &&
      existing.kind === "memo" &&
      depsEqual(existing.deps, deps)
    ) {
      return existing.value as T;
    }
    const value = factory();
    this.hooks[idx] = { kind: "memo", deps, value };
    return value;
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

  useEffect(effect: () => Cleanup, deps?: readonly unknown[]): void {
    const idx = this.cursor++;
    const existing = this.hooks[idx];
    if (!existing) {
      this.hooks[idx] = {
        kind: "effect",
        deps,
        effect,
        cleanup: undefined,
        pending: true,
      };
      return;
    }
    if (existing.kind !== "effect") {
      throw new Error("Hook order mismatch in useEffect.");
    }
    if (!depsEqual(existing.deps, deps)) {
      existing.deps = deps;
      existing.effect = effect;
      existing.pending = true;
    }
  }

  render<T>(fn: () => T): T {
    this.cursor = 0;
    return withActiveHarness(this, fn);
  }

  flushEffects(): void {
    for (const slot of this.hooks) {
      if (slot.kind === "effect" && slot.pending) {
        slot.pending = false;
        if (typeof slot.cleanup === "function") {
          slot.cleanup();
        }
        slot.cleanup = slot.effect();
      }
    }
  }

  unmount(): void {
    for (const slot of this.hooks) {
      if (slot.kind === "effect" && typeof slot.cleanup === "function") {
        slot.cleanup();
        slot.cleanup = undefined;
      }
    }
    this.hooks = [];
    this.cursor = 0;
  }
}

let activeHarness: HookHarness | null = null;

export function getActiveHarness(): HookHarness | null {
  return activeHarness;
}

export function withActiveHarness<T>(
  harness: HookHarness | null,
  fn: () => T,
): T {
  const prev = activeHarness;
  activeHarness = harness;
  try {
    return fn();
  } finally {
    activeHarness = prev;
  }
}

export async function flushMicrotasks(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i += 1) {
    await Promise.resolve();
  }
}
