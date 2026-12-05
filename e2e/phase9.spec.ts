import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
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
    const noPageOverflow = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth === document.documentElement.clientWidth,
      );
    await expect.poll(noPageOverflow).toBe(true);
    await page.getByRole("link", { name: /Bank Word/ }).click();
    const importFile = page.getByLabel("File impor soal");
    const entries = unzipSync(readFileSync("templates/import-soal.docx"));
    const xml = "word/document.xml";
    entries[xml] = strToU8(strFromU8(entries[xml]).replace("Kunci: B", "Kunci: Z"));
    await importFile.setInputFiles({
      name: "invalid.docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      buffer: Buffer.from(zipSync(entries)),
    });
    await page.getByRole("button", { name: "Pratinjau", exact: true }).click();
    const previewList = page.getByRole("list", { name: "Pratinjau impor" });
    const preview = previewList.getByRole("listitem").first();
    const error = preview.getByText(/Kunci harus satu huruf A/);
    await expect(error).toBeVisible();
    expect(
      await error.evaluate((node) => {
        const area = node.closest("ul")?.parentElement;
        if (!area) return false;
        const error = node.getBoundingClientRect();
        const bounds = area.getBoundingClientRect();
        return (
          area.scrollWidth === area.clientWidth &&
          error.left >= bounds.left &&
          error.right <= bounds.right
        );
      }),
    ).toBe(true);
    await expect.poll(noPageOverflow).toBe(true);
    await importFile.setInputFiles("templates/import-soal.docx");
    await page.getByRole("button", { name: "Pratinjau", exact: true }).click();
    await expect(page.getByText("Total 40 · Valid 40 · Error 0")).toBeVisible();
    const stimulus = "Tambahkan satu pada bilangan awal.";
    await expect(preview.getByText(stimulus)).toBeVisible();
    await expect(preview.locator(".katex")).toBeVisible();
    const previewImage = preview.locator("img");
    await previewImage.scrollIntoViewIfNeeded();
    await expect(previewImage).toHaveJSProperty("naturalWidth", 1);
    await page.getByRole("button", { name: "Import 40 soal valid" }).click();
    await expect(page.getByText("40 soal diimport, 0 dilewati.")).toBeVisible();
    await page.getByRole("link", { name: "Ubah", exact: true }).first().click();
    const saved = page.getByRole("complementary", { name: "Pratinjau" });
    await expect(saved.getByText(stimulus)).toBeVisible();
    await expect(saved.locator(".katex")).toBeVisible();
    const savedImage = saved.locator("img");
    await savedImage.scrollIntoViewIfNeeded();
    await expect(savedImage).toHaveJSProperty("naturalWidth", 1);
    await page.goBack();
    const downloadReady = page.waitForEvent("download");
    await page.getByRole("link", { name: /Ekspor paket dengan kunci/ }).click();
    const download = await downloadReady;
    expect(download.suggestedFilename()).toBe("bank-soal.lokalcbt");
    const file = info.outputPath(download.suggestedFilename());
    await download.saveAs(file);
    await page.getByRole("link", { name: "← Bank soal" }).click();
    const packageInput = page.getByLabel("Impor paket bank (.lokalcbt)");
    await packageInput.setInputFiles(file);
    await expect.poll(noPageOverflow).toBe(true);
    expect(
      await packageInput.evaluate((input) => {
        const form = input.closest("form");
        if (!form) return false;
        const contentRight =
          form.getBoundingClientRect().right -
          Number.parseFloat(getComputedStyle(form).paddingRight);
        return input.getBoundingClientRect().right <= contentRight;
      }),
    ).toBe(true);
    await page.getByRole("button", { name: "Impor paket", exact: true }).click();
    await page.getByRole("link", { name: "Buka bank hasil impor (40 soal)" }).click();
    await expect(page.locator("li").getByText("Pilihan Ganda", { exact: true })).toHaveCount(40);
  } finally {
    server.stop();
  }
});
