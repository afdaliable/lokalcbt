import { expect } from "@playwright/test";
import { test } from "./console";
import { startServer } from "./server";

test("teacher imports Word and shares a bank package from the staff UI", async ({
  page,
  request,
}, info) => {
  const server = await startServer(8209);
  const headers = { "X-Requested-With": "e2e" };
  try {
    const setup = await request.post(`${server.url}/api/setup`, {
      headers,
      data: { schoolName: "Sekolah Uji", adminUsername: "admin", adminPassword: "admin12345" },
    });
    expect(setup.ok()).toBeTruthy();
    const teacher = await request.post(`${server.url}/api/users`, {
      headers,
      data: { role: "teacher", username: "guru", fullName: "Guru Uji", password: "guru12345" },
    });
    expect(teacher.status()).toBe(201);
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto(server.url);
    await page.getByLabel("Username").fill("guru");
    await page.getByLabel("Password").fill("guru12345");
    await page.getByRole("button", { name: "Masuk", exact: true }).click();
    await page.getByLabel("Nama bank soal").fill("Bank Word");
    await page.getByRole("button", { name: "Buat bank" }).click();
    await page.getByRole("link", { name: /Bank Word/ }).click();
    await page.getByLabel("File impor soal").setInputFiles("templates/import-soal.docx");
    await page.getByRole("button", { name: "Pratinjau", exact: true }).click();
    await expect(page.getByText("Total 40 · Valid 40 · Error 0")).toBeVisible();
    await page.getByRole("button", { name: "Import 40 soal valid" }).click();
    await expect(page.getByText("40 soal diimport, 0 dilewati.")).toBeVisible();
    const downloadReady = page.waitForEvent("download");
    await page.getByRole("link", { name: /Ekspor paket dengan kunci/ }).click();
    const download = await downloadReady;
    expect(download.suggestedFilename()).toBe("bank-soal.lokalcbt");
    const file = info.outputPath(download.suggestedFilename());
    await download.saveAs(file);
    await page.getByRole("link", { name: "← Bank soal" }).click();
    await page.getByLabel("Impor paket bank (.lokalcbt)").setInputFiles(file);
    await page.getByRole("button", { name: "Impor paket", exact: true }).click();
    await page.getByRole("link", { name: "Buka bank hasil impor (40 soal)" }).click();
    await expect(page.locator("li").getByText("Pilihan Ganda", { exact: true })).toHaveCount(40);
  } finally {
    server.stop();
  }
});
