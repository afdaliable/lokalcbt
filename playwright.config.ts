import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

// Use a cached Chromium when the pinned revision is not installed (offline machines).
const cached = join(homedir(), ".cache/ms-playwright/chromium-1248/chrome-linux64/chrome");
const executablePath = process.env.CHROMIUM_PATH ?? (existsSync(cached) ? cached : undefined);

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  workers: 1,
  reporter: "list",
  use: { launchOptions: { executablePath } },
});
