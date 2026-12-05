import { expect } from "@playwright/test";
import * as XLSX from "xlsx";
import { test } from "./console";
import { startServer } from "./server";

let srv: Awaited<ReturnType<typeof startServer>>;
test.beforeAll(async () => {
  srv = await startServer(8201);
});
test.afterAll(() => srv?.stop());

function studentsXlsx(): Buffer {
  const rows: string[][] = [["NISN", "NIS", "Nama", "L/P", "Kelas", "Username", "Password"]];
  for (let i = 0; i < 300; i++)
    rows.push([
      `00${1000 + i}`,
      `${2000 + i}`,
      `Siswa Contoh ${i + 1}`,
      i % 2 ? "L" : "P",
      `X-${(i % 6) + 1}`,
      "",
      "",
    ]);
  rows.push(["9", "9001", "", "L", "X-1", "", ""]); // error row: no name
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "Siswa");
  return Buffer.from(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }));
}

test("setup wizard -> import 300 students with preview -> print cards", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(srv.url);
  await page.getByLabel("Nama sekolah").fill("SMA Negeri Contoh");
  await page.getByLabel("Username admin").fill("admin");
  await page.getByLabel(/Password admin/).fill("admin12345");
  await page.getByRole("button", { name: "Pasang aplikasi" }).click();
  await expect(page.getByRole("heading", { name: "Langkah berikutnya" })).toBeVisible();

  await page.getByRole("link", { name: "Siswa", exact: true }).click();
  await page.locator('input[type="file"]').setInputFiles({
    name: "siswa.xlsx",
    mimeType: "application/octet-stream",
    buffer: studentsXlsx(),
  });
  await page.getByRole("button", { name: "Pratinjau" }).click();
  await expect(page.getByText("Nama: Nama wajib diisi")).toBeVisible();
  await expect(page.getByText(/Valid\s*300/)).toBeVisible();
  await page.getByRole("button", { name: /Import 300 baris valid/ }).click();
  await expect(page.getByText("300 siswa diimport, 1 baris dilewati.")).toBeVisible();

  // Phone-sized viewport still usable
  await page.setViewportSize({ width: 360, height: 640 });
  await expect(page.getByRole("heading", { name: "Siswa" })).toBeVisible();

  // Printable cards: 8 per A4 page
  await page.setViewportSize({ width: 794, height: 1123 });
  await page.goto(`${srv.url}/api/users/cards?classId=`);
  await page.emulateMedia({ media: "print" });
  expect(await page.locator(".card").count()).toBe(300);
  await page.screenshot({ path: "test-results/cards-a4.png" });
  const pdf = await page.pdf({ format: "A4", printBackground: true });
  const pages = (pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length;
  expect(pages).toBe(Math.ceil(300 / 8));
  expect(errors.filter((e) => !e.includes("401"))).toEqual([]);
});
