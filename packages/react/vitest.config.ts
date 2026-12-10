import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@bima-labs/vaults-sdk/viem": fileURLToPath(
        new URL("../sdk/src/viem/index.ts", import.meta.url),
      ),
      "@bima-labs/vaults-sdk": fileURLToPath(new URL("../sdk/src/index.ts", import.meta.url)),
    },
  },
  test: { environment: "jsdom", include: ["test/**/*.test.{ts,tsx}"] },
});
