import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    // Each test file builds its own app + store, so files can run in parallel,
    // but every test file uses a private actions log in a temp directory.
  },
});
