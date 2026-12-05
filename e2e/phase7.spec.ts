import { readFile } from "node:fs/promises";
import { expect } from "@playwright/test";
import { test } from "./console";
import { startServer } from "./server";

test.use({
  expectedConsoleErrors: {
    patterns: [/\/api\/health: .*(?:status of 503|ERR_CONNECTION_REFUSED)/],
  },
});

test("demo admin changes the initial password, edits settings, and restores a ZIP after restart", async ({
  page,
}, info) => {
  let server = await startServer(8207, undefined, ["--demo"]);
  const headers = { "X-Requested-With": "e2e" };
  try {
    await page.clock.install();
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto(server.url);
    await page.getByLabel("Username").fill("admin");
    await page.getByLabel("Password", { exact: true }).fill("admin12345");
    await page.getByRole("button", { name: "Masuk", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Ganti password" })).toBeVisible();
    expect((await page.request.get(`${server.url}/api/system/info`)).status()).toBe(403);
    await page.getByLabel("Password lama").fill("admin12345");
    await page.getByLabel("Password baru").fill("admin-ujian-123");
    await page.getByRole("button", { name: "Simpan", exact: true }).click();

    await page.getByRole("link", { name: "Pengaturan" }).click();
    await expect(page.getByRole("checkbox", { name: /Periksa pembaruan/ })).not.toBeChecked();
    await page.getByLabel("Rotasi token bawaan (menit)").fill("12");
    await page.getByRole("button", { name: "Simpan", exact: true }).click();
    await expect(page.getByText("Pengaturan disimpan.")).toBeVisible();

    await page.getByRole("link", { name: "Sistem" }).click();
    const qr = page.getByRole("img", { name: "Kode QR untuk membuka ujian" });
    await expect
      .poll(() => qr.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
    await expect(page.getByRole("contentinfo")).toContainText("LokalCBT · versi");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.getByRole("button", { name: "Buat cadangan sekarang" }).click();
    await expect(page.getByRole("link", { name: "Unduh ZIP + media" })).toHaveCount(1);
    await page.screenshot({ path: info.outputPath("sistem-operator.png"), fullPage: true });

    const download = await page
      .getByRole("link", { name: "Unduh ZIP + media" })
      .getAttribute("href");
    expect(download).toBeTruthy();
    const backupFile = info.outputPath("cadangan.zip");
    const saved = page.waitForEvent("download");
    await page.getByRole("link", { name: "Unduh ZIP + media" }).click();
    await (await saved).saveAs(backupFile);
    expect((await readFile(backupFile)).subarray(0, 2).toString()).toBe("PK");

    const extra = await page.request.post(`${server.url}/api/classes`, {
      headers,
      data: { name: "Kelas setelah cadangan" },
    });
    expect(extra.status()).toBe(201);
    const classesLink = page.getByRole("link", { name: "Kelas", exact: true });
    const extraClass = page.getByRole("cell", { name: "Kelas setelah cadangan", exact: true });
    await classesLink.click();
    await expect(extraClass).toBeVisible();
    await page.getByRole("link", { name: "Sistem" }).click();
    await page.getByLabel("File cadangan (.zip atau .db)").setInputFiles(backupFile);
    const restore = page.getByRole("button", { name: "Pulihkan cadangan" });
    await expect(restore).toBeDisabled();
    await page.getByLabel("Ketik RESTORE").fill("RESTORE");
    page.once("dialog", (dialog) => dialog.accept());
    await restore.click();
    await expect(page.getByText(/Cadangan siap dipulihkan/)).toBeVisible();
    expect(await server.exited).toBe(75);

    const systemQueries = "**/api/system/{info,lan,backups}";
    const offlineRequests: string[] = [];
    await page.route(systemQueries, async (route) => {
      offlineRequests.push(route.request().url());
      await route.fulfill({ status: 503, body: "Server sedang memulihkan cadangan." });
    });
    const offlineProbe = page.waitForEvent("requestfailed", {
      predicate: (request) => request.url() === `${server.url}/api/health`,
    });
    await page.clock.runFor(6000);
    await offlineProbe;
    await expect(page.getByRole("status")).toContainText("buka kembali LokalCBT lalu muat ulang");
    await expect(page.getByRole("alert")).toHaveCount(0);
    expect(offlineRequests).toEqual([]);

    await page.unroute(systemQueries);
    const reload = page.waitForEvent("framenavigated", {
      predicate: (frame) => frame === page.mainFrame(),
    });
    server = await startServer(8207, server.dataDir);
    await reload;
    await expect(page.getByRole("heading", { name: "Sistem", exact: true })).toBeVisible();
    await classesLink.click();
    await expect(page.getByRole("table")).toBeVisible();
    await expect(extraClass).toHaveCount(0);

    const restoredSettings = await page.request.get(`${server.url}/api/settings`);
    expect(restoredSettings.status()).toBe(200);
    expect((await restoredSettings.json()).tokenRotationMinutes).toBe(12);
    const classes = await page.request.get(`${server.url}/api/classes`);
    expect(await classes.text()).not.toContain("Kelas setelah cadangan");
  } finally {
    server.stop();
  }
});
