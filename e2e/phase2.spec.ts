import { expect } from "@playwright/test";
import { test } from "./console";
import { startServer } from "./server";

let srv: Awaited<ReturnType<typeof startServer>>;
test.beforeAll(async () => {
  srv = await startServer(8202);
});
test.afterAll(() => srv?.stop());

test("teacher builds a question bank: editor + live phone preview + KaTeX + export", async ({
  page,
  request,
}) => {
  const h = { "X-Requested-With": "e2e" };
  await request.post(`${srv.url}/api/setup`, {
    headers: h,
    data: { schoolName: "S", adminUsername: "admin", adminPassword: "admin12345" },
  });
  const r = await request.post(`${srv.url}/api/users`, {
    headers: h,
    data: { role: "teacher", username: "guru1", fullName: "Guru Satu", password: "guru12345" },
  });
  expect(r.status()).toBe(201);

  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(srv.url);
  await page.getByLabel("Username").fill("guru1");
  await page.getByLabel("Password").fill("guru12345");
  await page.getByRole("button", { name: "Masuk" }).click();
  await expect(page.getByRole("heading", { name: "Bank Soal" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Siswa", exact: true })).toHaveCount(0); // teacher nav

  await page.getByLabel("Nama bank soal").fill("Matematika X");
  await page.getByRole("button", { name: "Buat bank" }).click();
  await page.getByRole("link", { name: /Matematika X/ }).click();
  await expect(page.getByText("Belum ada soal")).toBeVisible();

  await page.getByRole("link", { name: "+ Soal baru" }).click();
  await page
    .getByLabel(/Teks soal/)
    .fill("Hasil dari $\\frac{1}{2}+\\frac{1}{2}$ adalah <script>alert(1)</script>");
  await page.getByLabel("Opsi A").fill("1");
  await page.getByLabel("Opsi B").fill("2");
  await page.getByLabel("Opsi C").fill("0");
  await page.getByLabel("Opsi D").fill("3");
  await page.getByLabel("Kunci A").check();
  await page.getByLabel(/Tag/).fill("bab1");
  const preview = page.getByLabel("Pratinjau");
  await expect(preview.locator(".katex").first()).toBeVisible(); // KaTeX lazy-loaded
  await expect(preview.locator("script")).toHaveCount(0);
  await expect(preview).toContainText("<script>"); // shown as text, not executed
  await page.screenshot({ path: "test-results/editor.png" });

  await page.getByRole("button", { name: "Simpan soal" }).click();
  await expect(page.locator("li").getByText("Pilihan Ganda")).toBeVisible();
  await expect(page.locator("li").getByText("bab1")).toBeVisible();

  const [dl] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: /Export Excel/ }).click(),
  ]);
  expect(dl.suggestedFilename()).toBe("bank-soal.zip");

  // phone viewport
  await page.setViewportSize({ width: 360, height: 640 });
  await expect(page.getByRole("link", { name: "+ Soal baru" })).toBeVisible();
  expect(errors.filter((e) => !e.includes("401"))).toEqual([]);
});
