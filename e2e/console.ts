import { type BrowserContext, type Page, test as base, expect } from "@playwright/test";

export const test = base.extend<{
  watchConsole: (context: BrowserContext) => void;
  expectedConsoleErrors: { patterns: RegExp[] };
}>({
  expectedConsoleErrors: [{ patterns: [] }, { option: true }],
  watchConsole: [
    async ({ context, expectedConsoleErrors }, use) => {
      const errors: string[] = [];
      const observed = new Set<BrowserContext>();
      const watch = (target: BrowserContext) => {
        if (observed.has(target)) return;
        observed.add(target);
        const attach = (page: Page) => {
          page.on("pageerror", (error) => errors.push(error.message));
          page.on("console", (message) => {
            if (message.type() !== "error") return;
            if (message.text().includes("net::ERR_INTERNET_DISCONNECTED")) return;
            const error = `${message.location().url}: ${message.text()}`;
            if (!expectedConsoleErrors.patterns.some((expected) => expected.test(error)))
              errors.push(error);
          });
        };
        for (const page of target.pages()) attach(page);
        target.on("page", attach);
      };
      watch(context);
      await use(watch);
      expect(errors).toEqual([]);
    },
    { auto: true },
  ],
});
