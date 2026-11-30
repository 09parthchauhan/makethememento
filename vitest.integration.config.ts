import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Integration tests share one *_test database that global setup rebuilds, so
// files run one at a time against it.
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["tests/integration/**/*.test.ts"],
    globalSetup: ["tests/integration/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 15_000,
    hookTimeout: 30_000,
    clearMocks: true,
    restoreMocks: true,
  },
});
