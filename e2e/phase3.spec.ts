import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { type Locator, type Page, expect } from "@playwright/test";
import { test } from "./console";
import { startServer } from "./server";

test.use({ expectedConsoleErrors: { patterns: [/\/api\/exams\/[^/:]+: .*status of 409/] } });

const screenshots = process.env.PHASE3_SCREENSHOTS;
let server: Awaited<ReturnType<typeof startServer>>;
test.beforeAll(async () => {
  server = await startServer(8203);
});
test.afterAll(() => server?.stop());

async function capture(page: Page, name: string, focus?: Locator) {
  const original = page.viewportSize();
  for (const [size, width, height] of [
    ["desktop", 1280, 900],
    ["mobile", 360, 640],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    const overflow = await page.evaluate(() =>
      Array.from(document.querySelectorAll("body *"))
        .filter(
          (el) => !el.closest(".sr-only") && el.getBoundingClientRect().right > innerWidth + 1,
        )
        .slice(0, 10)
        .map((el) => `${el.tagName}[${el.getAttribute("class") ?? ""}]`),
    );
    expect(overflow, `${name} ${size}: horizontally overflowing elements`).toEqual([]);
    if (screenshots) {
      if (focus && size === "mobile") {
        await focus.evaluate((el) => el.scrollIntoView({ block: "center" }));
      }
      await page.screenshot({
        path: join(screenshots, `${name}-${size}.png`),
        fullPage: !(focus && size === "mobile"),
      });
    }
  }
  if (original) await page.setViewportSize(original);
}

test("teacher makes a bank-based exam ready; admin schedules one class and sees its token", async ({
  page,
  request,
}) => {
  page.setDefaultTimeout(8000);
  const h = { "X-Requested-With": "e2e" };
  const create = async (path: string, data: unknown) => {
    const response = await request.post(`${server.url}/api${path}`, { headers: h, data });
    expect(response.status()).toBe(201);
    return (await response.json()).id as string;
  };
  expect(
    (
      await request.post(`${server.url}/api/setup`, {
        headers: h,
        data: { schoolName: "SMA Nusantara", adminUsername: "admin", adminPassword: "admin12345" },
      })
    ).ok(),
  ).toBe(true);
  await create("/users", {
    role: "teacher",
    username: "guru",
    fullName: "Guru Fisika",
    password: "guru12345",
  });
  await create("/users", {
    role: "proctor",
    username: "pengawas",
    fullName: "Pengawas Utama",
    password: "proctor12345",
  });
  const classId = await create("/classes", { name: "X-1" });
  await create("/rooms", { name: "Laboratorium" });
  await create("/users", {
    role: "student",
    username: "ayu",
    fullName: "Ayu",
    classId,
    password: "siswa12345",
  });
  await create("/users", {
    role: "student",
    username: "bima",
    fullName: "Bima",
    classId,
    password: "siswa12345",
  });
  expect(
    (
      await request.patch(`${server.url}/api/settings`, {
        headers: h,
        data: { timezone: "Asia/Makassar" },
      })
    ).ok(),
  ).toBe(true);
  const login = async (username: string, password: string) => {
    await page.goto(server.url);
    await page.getByLabel("Username").fill(username);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Masuk" }).click();
  };
  await login("guru", "guru12345");
  await page.getByLabel("Nama bank soal").fill("Fisika Dasar");
  await page.getByRole("button", { name: "Buat bank" }).click();
  await page.getByRole("link", { name: /Fisika Dasar/ }).click();
  await page.getByRole("link", { name: "+ Soal baru" }).click();
  await page.getByLabel(/Teks soal/).fill("Berapakah percepatan benda?");
  await page.getByLabel("Opsi A", { exact: true }).fill("Dua meter per detik kuadrat");
  await page.getByLabel("Opsi B", { exact: true }).fill("Empat meter per detik kuadrat");
  await page.getByLabel("Opsi C", { exact: true }).fill("Enam meter per detik kuadrat");
  await page.getByLabel("Opsi D", { exact: true }).fill("Delapan meter per detik kuadrat");
  await page.getByLabel("Kunci A").check();
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2sKcAAAAASUVORK5CYII=",
    "base64",
  );
  await page
    .getByLabel("+ Gambar/audio — A", { exact: true })
    .setInputFiles({ name: "diagram.png", mimeType: "image/png", buffer: png });
  await expect(page.getByLabel("Opsi A", { exact: true })).toHaveValue(/media:/);
  await capture(page, "bank-option-media", page.getByLabel("Opsi A", { exact: true }));
  await page.getByRole("button", { name: "Simpan soal" }).click();
  await expect(
    page.getByRole("listitem").filter({ hasText: "Berapakah percepatan benda?" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Arsipkan" }).click();
  await page.getByLabel("Tampilkan soal yang diarsipkan").check();
  await expect(page.getByText("Berapakah percepatan benda?")).toBeVisible();
  await capture(page, "bank-archive");
  await page.getByRole("button", { name: "Pulihkan" }).click();
  await page.getByLabel("Tampilkan soal yang diarsipkan").uncheck();
  await expect(page.getByText("Berapakah percepatan benda?")).toBeVisible();
  expect(
    (
      await page.request.post(`${page.url().replace("/bank/", "/api/banks/")}/questions`, {
        headers: h,
        data: {
          type: "short_answer",
          stemMd: "Apa satuan gaya?",
          answerKey: { accepted: ["newton"] },
          defaultPoints: 1,
          tags: ["mekanika"],
        },
      })
    ).status(),
  ).toBe(201);
  await page.reload();
  await expect(
    page
      .getByRole("listitem")
      .filter({ hasText: "Apa satuan gaya?" })
      .getByRole("button", { name: "Naik" }),
  ).toBeEnabled();
  await page
    .getByRole("listitem")
    .filter({ hasText: "Apa satuan gaya?" })
    .getByRole("button", { name: "Naik" })
    .click();
  await expect(page.locator("ol").first().getByRole("listitem").first()).toContainText(
    "Apa satuan gaya?",
  );

  await page.getByRole("link", { name: "Ujian", exact: true }).click();
  await expect(page.getByText(/Belum ada ujian/)).toBeVisible();
  await page.getByRole("link", { name: "Buat ujian" }).click();
  await page.getByLabel("Nama ujian").fill("Evaluasi Fisika");
  await page.getByRole("button", { name: "Soal", exact: true }).click();
  await page.getByLabel("Cara memilih soal").selectOption("random_from_banks");
  await page.getByLabel("Bank soal", { exact: true }).selectOption({ label: "Fisika Dasar" });
  await page.getByLabel("Jawaban singkat").check();
  await expect(page.getByText("1 soal cocok")).toBeVisible();
  await capture(page, "exam-random");
  await page.getByLabel("Cara memilih soal").selectOption("fixed");
  await page.getByLabel("Bank soal", { exact: true }).selectOption({ label: "Fisika Dasar" });
  await page.getByRole("button", { name: "Tambah", exact: true }).first().click();
  await page.getByRole("button", { name: "Tambah", exact: true }).last().click();
  await page.getByRole("button", { name: "Naik", exact: true }).last().click();
  await expect(
    page.getByRole("listitem").filter({ hasText: "Berapakah percepatan benda?" }).last(),
  ).toContainText("Bobot soal 1");
  await page.getByLabel("Bobot soal 1").fill("3");
  await page.getByRole("button", { name: "Pratinjau sebagai siswa" }).click();
  const preview = page.getByRole("heading", { name: "Pratinjau ujian Evaluasi Fisika" });
  await expect(preview).toBeVisible();
  await expect(page.getByText("Dua meter per detik kuadrat")).toBeVisible();
  expect((await (await request.get(`${server.url}/api/exams`)).json()).items).toEqual([]);
  await capture(page, "exam-preview");
  await page.getByRole("button", { name: "Simpan", exact: true }).click();
  await page.getByRole("button", { name: "Tandai siap" }).click();
  await expect(page.getByRole("button", { name: "Tandai siap" })).toHaveCount(0);
  const examId = new URL(page.url()).pathname.split("/").at(-1);

  await page.getByRole("button", { name: "Keluar" }).click();
  await expect(page.getByLabel("Username")).toBeVisible();
  await login("admin", "admin12345");
  await page.getByRole("link", { name: "Sesi", exact: true }).click();
  await page.getByRole("link", { name: "Jadwalkan sesi" }).click();
  await page.getByLabel("Nama sesi").fill("Fisika — sesi pagi");
  await page.getByLabel("Ujian siap", { exact: true }).selectOption({ label: "Evaluasi Fisika" });
  await page.getByLabel("Ruang", { exact: true }).selectOption({ label: "Laboratorium" });
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  await page.getByLabel("Waktu mulai").fill(`${tomorrow}T09:00`);
  await page.getByLabel("Waktu selesai").fill(`${tomorrow}T10:30`);
  await page.getByLabel("X-1").check();
  await page.getByLabel("Bima (bima)").check();
  await expect(page.getByText("1 siswa akan ikut")).toBeVisible();
  await capture(page, "session-schedule");
  await page.getByRole("button", { name: "Simpan", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Fisika — sesi pagi" })).toBeVisible();
  const token = page.locator("p.font-mono");
  await expect(token).toHaveText(/^[A-Z]{6}$/);
  await expect(page.getByText(/Terjadwal · Evaluasi Fisika/)).toBeVisible();
  await expect(page.getByText("Ayu (ayu)")).toBeVisible();
  await expect(page.getByText("Bima (bima)")).toHaveCount(0);
  await expect(page.getByText(/09.00.*Asia\/Makassar/)).toBeVisible();
  const sessions = await (await request.get(`${server.url}/api/sessions`)).json();
  expect(sessions.items[0].startsAt).toBe(Date.parse(`${tomorrow}T01:00:00Z`));
  const participantResponse = await request.get(
    `${server.url}/api/sessions/${sessions.items[0].id}/participants`,
  );
  expect(participantResponse.ok()).toBe(true);
  const { items: roster } = await participantResponse.json();
  expect(roster).toEqual([expect.objectContaining({ username: "ayu", classId })]);
  await page.getByRole("link", { name: "Media", exact: true }).click();
  await expect(page.getByText("diagram.png")).toBeVisible();
  await expect(page.getByRole("button", { name: "Hapus", exact: true })).toBeDisabled();
  await capture(page, "media-inventory");

  await page.getByRole("button", { name: "Keluar" }).click();
  await expect(page.getByLabel("Username")).toBeVisible();
  await login("pengawas", "proctor12345");
  await expect(page.getByRole("heading", { name: "Sesi", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Jadwalkan sesi" })).toHaveCount(0);
  await page.getByRole("link", { name: "Lihat detail" }).click();
  await expect(token).toHaveText(/^[A-Z]{6}$/);
  const original = await token.textContent();
  await page.getByRole("button", { name: "Buka sesi" }).click();
  await expect(page.getByRole("button", { name: "Tutup sesi" })).toBeVisible();
  await page.getByRole("button", { name: "Rotasi token" }).click();
  await expect(token).not.toHaveText(original ?? "");
  await capture(page, "session-proctor");
  execFileSync("bun", [
    join(__dirname, "seed-attempt.ts"),
    join(server.dataDir, "lokalcbt.db"),
    roster[0].id,
  ]);
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Tutup sesi" }).click();
  await expect(page.getByText(/Ditutup · Evaluasi Fisika/)).toBeVisible();

  await test.step("an actual attempt locks item edits and the offered duplicate is editable", async () => {
    await page.getByRole("button", { name: "Keluar" }).click();
    await expect(page.getByLabel("Username")).toBeVisible();
    await login("guru", "guru12345");
    await page.getByRole("link", { name: "Ujian", exact: true }).click();
    await page
      .getByRole("listitem")
      .filter({ hasText: "Evaluasi Fisika" })
      .getByRole("link", { name: "Lihat detail" })
      .click();
    await page.getByRole("button", { name: "Soal", exact: true }).click();
    await page.getByLabel("Bobot soal 1").fill("4");
    const patch = page.waitForResponse(
      (response) =>
        response.url() === `${server.url}/api/exams/${examId}` &&
        response.request().method() === "PATCH",
    );
    await page.getByRole("button", { name: "Simpan", exact: true }).click();
    const rejected = await patch;
    expect(rejected.status()).toBe(409);
    expect((await rejected.json()).error.code).toBe("UJIAN_TERKUNCI");
    const lock = page.getByRole("dialog", { name: "Ujian terkunci" });
    await expect(lock).toBeVisible();
    await lock.getByRole("button", { name: "Duplikat ujian" }).click();
    await expect(page.getByRole("heading", { name: "Evaluasi Fisika (salinan)" })).toBeVisible();
    await page.getByRole("button", { name: "Soal", exact: true }).click();
    await expect(page.getByLabel("Bobot soal 1")).toHaveValue("3");
    await page.getByLabel("Bobot soal 1").fill("4");
    await page.getByRole("button", { name: "Simpan", exact: true }).click();
    await expect(page.getByText("Perubahan tersimpan.")).toBeVisible();
  });
});
