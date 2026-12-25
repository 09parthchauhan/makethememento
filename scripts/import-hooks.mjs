// Lets plain Node (type stripping, no bundler) load the app's server modules
// from a script: the "@/" alias, extensionless relative imports inside src/,
// and the server-only marker, which throws outside Next.js on purpose.
import { existsSync, statSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const sourceRoot = new URL("../src/", import.meta.url);

function resolveFile(base) {
  for (const candidate of [base, `${base}.ts`, `${base}/index.ts`]) {
    const path = fileURLToPath(candidate);
    if (existsSync(path) && statSync(path).isFile()) {
      return pathToFileURL(path).href;
    }
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") {
      return {
        url: "data:text/javascript,",
        format: "module",
        shortCircuit: true,
      };
    }
    if (specifier.startsWith("@/")) {
      const url = resolveFile(new URL(specifier.slice(2), sourceRoot));
      if (url) return { url, shortCircuit: true };
    } else if (
      specifier.startsWith(".") &&
      context.parentURL?.startsWith(sourceRoot.href)
    ) {
      const url = resolveFile(new URL(specifier, context.parentURL));
      if (url) return { url, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
