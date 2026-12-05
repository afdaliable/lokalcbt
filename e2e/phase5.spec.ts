import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { type Page, expect } from "@playwright/test";
import { test } from "./console";
import { startServer } from "./server";

test.use({
  expectedConsoleErrors: {
    patterns: [
      /\/api\/student\/sessions\/[^/]+\/start: .*status of 409/,
      /\/api\/sessions\/[^/]+\/stream: .*ERR_INCOMPLETE_CHUNKED_ENCODING/,
    ],
  },
});

let server: Awaited<ReturnType<typeof startServer>>;
let sessionId: string;
let token: string;
const headers = { "X-Requested-With": "e2e" };

test.beforeAll(async ({ request }) => {
  server = await startServer(8205);
  const post = async (path: string, data: unknown, expected = 201) => {
    const response = await request.post(`${server.url}/api${path}`, { headers, data });
    expect(response.status(), `POST ${path}`).toBe(expected);
    return response.json();
  };
  await post(
    "/setup",
    { schoolName: "SMA Nusantara", adminUsername: "admin", adminPassword: "admin12345" },
    200,
  );
  const { id: classId } = await post("/classes", { name: "XI IPA" });
  const { id: roomId } = await post("/rooms", { name: "Lab Komputer" });
  await post("/users", {
    role: "proctor",
    username: "pengawas",
    fullName: "Dewi Pengawas",
    password: "pengawas123",
  });
  for (const [username, fullName] of [
    ["sari", "Sari Dewi"],
    ["budi", "Budi Santoso"],
  ]) {
    await post("/users", { role: "student", username, fullName, classId, password: "siswa12345" });
  }
  const { id: bankId } = await post("/banks", { name: "Bank monitoring" });
  const { id: questionId } = await post(`/banks/${bankId}/questions`, {
    type: "mcq",
    stemMd: "Berapa 2 + 2?",
    options: [
      { id: "A", text_md: "4" },
      { id: "B", text_md: "6" },
    ],
    answerKey: { correct: "A" },
  });
  const { id: examId } = await post("/exams", {
    name: "Ujian Pemantauan",
    durationMinutes: 30,
    selection: { mode: "fixed" },
    items: [{ questionId, position: 0 }],
  });
  expect(
    (
      await request.patch(`${server.url}/api/exams/${examId}`, {
        headers,
        data: { status: "ready" },
      })
    ).ok(),
  ).toBe(true);
  const now = Date.now();
  const { id } = await post("/sessions", {
    examId,
    roomId,
    name: "Sesi Monitoring",
    startsAt: now - 5000,
    endsAt: now + 3600_000,
    participants: { classIds: [classId] },
  });
  sessionId = id;
  ({ token } = await post(`/sessions/${id}/open`, {}, 200));
});

test.afterAll(() => server?.stop());

async function login(page: Page, path: string, username: string, password: string) {
  await page.goto(server.url + path);
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
}

async function startExam(page: Page, resume = false) {
  await page.getByRole("button", { name: resume ? "Lanjutkan ujian" : "Pilih ujian" }).click();
  await page.getByLabel("Token ujian").fill(token);
  await page.getByRole("button", { name: "Mulai ujian" }).click();
}

test("live dashboard updates, recovers SSE, and audits student actions", async ({
  browser,
  watchConsole,
}, info) => {
  test.setTimeout(110_000);
  const classroom = await browser.newContext({ viewport: { width: 768, height: 1024 } });
  watchConsole(classroom);
  const monitor = await classroom.newPage();
  monitor.setDefaultTimeout(8_000);
  await login(monitor, "/", "pengawas", "pengawas123");
  await monitor.getByLabel("Ruang").selectOption({ label: "Lab Komputer" });
  await monitor.getByRole("link", { name: "Lihat detail" }).click();
  await expect(monitor.getByText("Pemantauan tersambung")).toBeVisible();
  await expect(monitor.locator("p.font-mono")).toHaveText(token);
  const row = monitor.getByRole("row").filter({ hasText: "Sari Dewi" });
  await expect(row).toContainText("0/1");

  const first = await browser.newContext();
  watchConsole(first);
  const student = await first.newPage();
  student.setDefaultTimeout(8_000);
  await login(student, "/ujian/", "sari", "siswa12345");
  await startExam(student);
  const answer = student.locator('input[type="radio"]').first();
  await expect(answer).toBeVisible();
  await expect(
    student.locator('[aria-hidden="true"]').getByText("Sari Dewi · sari").first(),
  ).toBeVisible();
  const beforeAnswer = Date.now();
  await answer.check();
  await expect(row).toContainText("1/1", { timeout: 3000 });
  expect(Date.now() - beforeAnswer).toBeLessThanOrEqual(3000);
  await expect(row).toContainText("Online");

  // Real browser events, not direct writes to the attempt log.
  await student.evaluate(() => {
    for (let i = 0; i < 3; i++) window.dispatchEvent(new Event("blur"));
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("lokalcbt:android-exit"));
  });
  await expect(row.locator("span.bg-red-100")).toHaveText(/^(?:[3-9]|\d{2,})$/);
  await row.locator("summary").click();
  for (const [size, width, height] of [
    ["phone", 360, 640],
    ["tablet", 768, 1024],
  ] as const) {
    await monitor.setViewportSize({ width, height });
    await expect(row.getByRole("button", { name: "Tambah waktu", exact: true })).toBeVisible();
    const layout = await row.getByRole("button").evaluateAll((buttons) => {
      const table = buttons[0]?.closest("table")?.parentElement;
      return {
        viewportOverflow: document.documentElement.scrollWidth > window.innerWidth,
        tableOverflow: table ? table.scrollWidth > table.clientWidth : true,
        brokenWords: buttons.flatMap((button) =>
          Array.from(button.childNodes).flatMap((node) => {
            if (node.nodeType !== Node.TEXT_NODE) return [];
            return Array.from((node.textContent ?? "").matchAll(/\S+/g)).flatMap((match) => {
              const range = document.createRange();
              range.setStart(node, match.index);
              range.setEnd(node, match.index + match[0].length);
              const rect = range.getBoundingClientRect();
              const bounds = button.getBoundingClientRect();
              return range.getClientRects().length > 1 ||
                rect.left < bounds.left ||
                rect.right > bounds.right
                ? [match[0]]
                : [];
            });
          }),
        ),
      };
    });
    expect(layout).toEqual({ viewportOverflow: false, tableOverflow: false, brokenWords: [] });
    await row.scrollIntoViewIfNeeded();
    await monitor.screenshot({ path: info.outputPath(`monitor-actions-${size}.png`) });
  }
  const action = (name: string) => row.getByRole("button", { name, exact: true }).click();
  const dialog = monitor.getByRole("dialog");
  const confirm = () => dialog.getByRole("button", { name: "Konfirmasi" }).click();
  await action("Log peristiwa");
  await expect(dialog.getByText("Jendela kehilangan fokus").nth(2)).toBeVisible();
  await expect(dialog.getByText("Visibilitas berubah").first()).toBeVisible();
  await expect(dialog.getByText("Keluar dari browser ujian Android")).toBeVisible();
  await dialog.getByRole("button", { name: "Tutup", exact: true }).click();

  const second = await browser.newContext();
  watchConsole(second);
  const resumed = await second.newPage();
  resumed.setDefaultTimeout(8_000);
  await login(resumed, "/ujian/", "sari", "siswa12345");
  await startExam(resumed, true);
  await expect(resumed.getByText(/Akun sedang dipakai di perangkat lain/)).toBeVisible();
  await action("Reset login");
  await confirm();
  await expect(monitor.getByText("Aksi berhasil.")).toBeVisible();
  // Reset revokes both the existing device and the rejected device's login.
  await second.clearCookies();
  await login(resumed, "/ujian/", "sari", "siswa12345");
  const sameAttempt = resumed.waitForResponse((r) => r.url().endsWith("/start") && r.ok());
  await startExam(resumed, true);
  const { attemptId } = await (await sameAttempt).json();
  await expect(resumed.locator('input[type="radio"]').first()).toBeChecked();
  await first.close();

  const timer = resumed.getByTestId("exam-timer");
  const previousMinutes = Number((await timer.innerText()).split(":")[0]);
  await action("Tambah waktu");
  await dialog.getByRole("button", { name: "+10 menit", exact: true }).click();
  await confirm();
  await expect
    .poll(async () => Number((await timer.innerText()).split(":")[0]), {
      timeout: 20_000,
      intervals: [250, 500, 1000],
    })
    .toBeGreaterThanOrEqual(previousMinutes + 9);
  await monitor.getByRole("button", { name: "Tambah waktu semua" }).click();
  await expect(dialog.getByText(/Lab Komputer/)).toBeVisible();
  await confirm();
  await expect(monitor.getByText("Aksi berhasil.")).toBeVisible();

  await action("Kirim pesan");
  await dialog.getByLabel("Isi pesan").fill("Tetap tenang dan lanjutkan.");
  await confirm();
  await action("Blokir");
  await expect(dialog.getByText(/Kunci layar ujian/)).toBeVisible();
  await confirm();
  await expect(resumed.getByRole("heading", { name: "Ujian Ditangguhkan" })).toBeVisible({
    timeout: 20_000,
  });
  await expect(resumed.getByText(/Tetap tenang dan lanjutkan/)).toBeVisible();
  await action("Buka blokir");
  await confirm();
  await expect(resumed.locator('input[type="radio"]').first()).toBeChecked({ timeout: 20_000 });
  await action("Paksa selesai");
  await expect(dialog.getByText(/kumpulkan jawaban yang telah tersimpan/)).toBeVisible();
  await confirm();
  await expect(resumed.getByText("Ujian diselesaikan oleh pengawas.")).toBeVisible({
    timeout: 20_000,
  });

  const dbPath = join(server.dataDir, "lokalcbt.db");
  const db = (command: string, ...args: string[]) =>
    JSON.parse(
      execFileSync("bun", [join(process.cwd(), "e2e/db-helper.ts"), command, dbPath, ...args], {
        encoding: "utf8",
      }),
    );
  expect(db("inspect", attemptId)).toMatchObject({
    attempt: { submitReason: "proctor" },
    answers: [{ valueJson: '"A"' }],
  });
  const audit = db("audit") as { actorId: string; entityId: string; action: string }[];
  for (const name of [
    "reset_login",
    "add_time",
    "block",
    "unblock",
    "force_submit",
    "message",
    "add_time_all",
  ]) {
    expect(audit).toContainEqual(
      expect.objectContaining({ actorId: expect.any(String), action: name }),
    );
  }
  await second.close();

  const { dataDir } = server;
  server.stop();
  await expect(monitor.getByText("Terputus, menyambung ulang…")).toBeVisible();
  await expect
    .poll(() =>
      fetch(`${server.url}/api/health`, { signal: AbortSignal.timeout(500) }).then(
        () => true,
        () => false,
      ),
    )
    .toBe(false);
  server = await startServer(8205, dataDir);
  await expect(monitor.getByText("Pemantauan tersambung")).toBeVisible({ timeout: 10_000 });
  await expect(row).toContainText("1/1");
  await monitor.getByRole("button", { name: /Rotasi sekarang/ }).click();
  await expect(monitor.locator("p.font-mono")).not.toHaveText(token);
  await expect
    .poll(() =>
      monitor
        .getByRole("table")
        .evaluate(({ parentElement }) =>
          parentElement
            ? parentElement.scrollWidth - parentElement.clientWidth
            : Number.POSITIVE_INFINITY,
        ),
    )
    .toBe(0);
  await monitor.screenshot({ path: info.outputPath("monitor-tablet.png") });
  await monitor.setViewportSize({ width: 360, height: 640 });
  await expect(monitor.getByRole("button", { name: "Berita acara" })).toBeVisible();
  await monitor.screenshot({ path: info.outputPath("monitor-phone.png"), fullPage: true });

  await monitor.getByRole("button", { name: "Berita acara" }).click();
  await expect(dialog.getByText("Hadir: 1 · Tidak hadir: 1")).toBeVisible();
  await dialog.getByLabel("Nama pengawas").fill("Dewi Pengawas");
  await dialog.getByLabel("Catatan kejadian").fill("Sesi selesai dalam keadaan tertib.");
  await dialog.getByRole("button", { name: "Simpan" }).click();
  await expect(dialog.getByText("Berita acara tersimpan.")).toBeVisible();
  const pop = monitor.waitForEvent("popup");
  await dialog.getByRole("link", { name: "Buka halaman cetak" }).click();
  const print = await pop;
  await expect(print.getByRole("heading", { name: "Berita Acara Ujian" })).toBeVisible();
  await expect(print.getByRole("row").filter({ hasText: "Budi Santoso" })).toContainText(
    "Tidak hadir",
  );
  await expect(print.getByRole("row").filter({ hasText: "Sari Dewi" })).toContainText("Hadir");
  await expect(print.getByText("Sesi selesai dalam keadaan tertib.")).toBeVisible();
  await print.setViewportSize({ width: 800, height: 1120 });
  await print.emulateMedia({ media: "print" });
  await print.screenshot({ path: info.outputPath("berita-acara.png"), fullPage: true });
  const pdf = await print.pdf({
    path: info.outputPath("berita-acara.pdf"),
    preferCSSPageSize: true,
  });
  expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  await expect(monitor).toHaveURL(new RegExp(`/sesi/${sessionId}$`));
  await classroom.close();
});
