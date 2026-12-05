import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { test } from "./console";
import { startServer } from "./server";

test.use({
  expectedConsoleErrors: { patterns: [/\/api\/student\/sessions\/[^/]+\/start: .*status of 409/] },
});

let server: Awaited<ReturnType<typeof startServer>>;
let sessionToken = "";
let sessionId = "";
let dbPath = "";

function dbHelper<T>(cmd: string, attemptId = "", arg = ""): T {
  const args = [join(process.cwd(), "e2e/db-helper.ts"), cmd, dbPath];
  if (attemptId) args.push(attemptId);
  if (arg) args.push(arg);
  const out = execFileSync("bun", args, { encoding: "utf8" });
  return JSON.parse(out.trim()) as T;
}

test.beforeAll(async ({ request }) => {
  server = await startServer(8204);
  dbPath = join(server.dataDir, "lokalcbt.db");
  const h = { "X-Requested-With": "e2e" };

  // Setup school + admin
  expect(
    (
      await request.post(`${server.url}/api/setup`, {
        headers: h,
        data: { schoolName: "SMA Nusantara", adminUsername: "admin", adminPassword: "admin12345" },
      })
    ).ok(),
  ).toBe(true);

  const post = async (path: string, data: unknown) => {
    const r = await request.post(`${server.url}/api${path}`, { headers: h, data });
    expect(r.status(), `POST ${path}`).toBe(201);
    return (await r.json()) as Record<string, unknown>;
  };

  const classId = (await post("/classes", { name: "XI-IPA-1" })).id as string;
  const roomId = (await post("/rooms", { name: "Lab Komputer 1" })).id as string;
  const subjectId = (await post("/subjects", { code: "MTK", name: "Matematika" })).id as string;

  // Create 3 students for the 5 scenarios
  for (const [username, fullName] of [
    ["sari", "Sari Dewi"],
    ["budi", "Budi Santoso"],
    ["citra", "Citra Lestari"],
  ]) {
    await post("/users", {
      role: "student",
      username,
      fullName,
      classId,
      password: "siswa12345",
    });
  }

  // Create bank with 20 MCQ questions + 1 stimulus
  const bankId = (await post("/banks", { name: "Bank Phase 4", subjectId })).id as string;
  const stimId = (
    await post(`/banks/${bankId}/stimuli`, {
      title: "Teks Bacaan 1",
      contentMd: "Bacalah informasi berikut dengan saksama untuk menjawab soal nomor 1.",
    })
  ).id as string;

  const qIds: string[] = [];
  for (let i = 1; i <= 20; i++) {
    const q = await post(`/banks/${bankId}/questions`, {
      type: "mcq",
      stemMd: `Berapakah hasil dari ${i} + ${i}?`,
      stimulusId: i === 1 ? stimId : null,
      options: [
        { id: "A", text_md: String(i * 2) },
        { id: "B", text_md: String(i * 2 + 1) },
        { id: "C", text_md: String(i * 2 + 2) },
      ],
      answerKey: { correct: "A" },
      defaultPoints: 1,
    });
    qIds.push(q.id as string);
  }

  // Create exam with all 20 questions and mark ready
  const examId = (
    await post("/exams", {
      name: "Ujian Tengah Semester",
      subjectId,
      durationMinutes: 60,
      selection: { mode: "fixed" },
      items: qIds.map((questionId, position) => ({ questionId, position })),
      shuffleQuestions: false,
      shuffleOptions: false,
      instructionsMd: "Kerjakan semua soal dengan jujur.",
    })
  ).id as string;
  expect(
    (
      await request.patch(`${server.url}/api/exams/${examId}`, {
        headers: h,
        data: { status: "ready" },
      })
    ).ok(),
  ).toBe(true);

  // Create and open a session for class XI-IPA-1
  const now = Date.now();
  const sess = await post("/sessions", {
    examId,
    name: "Sesi Pagi",
    roomId,
    participants: { classIds: [classId] },
    startsAt: now - 60_000,
    endsAt: now + 3 * 3600_000,
    requireToken: true,
  });
  sessionId = sess.id as string;
  const opened = await request.post(`${server.url}/api/sessions/${sessionId}/open`, {
    headers: h,
    data: {},
  });
  expect(opened.ok()).toBe(true);
  const openedJson = (await opened.json()) as { token: string };
  sessionToken = openedJson.token;
  expect(sessionToken).toBeTruthy();
});

test.afterAll(() => server?.stop());

test("1 & 5: offline 20 answers + reload offline + reconnect + submit + zero key leakage", async ({
  browser,
  watchConsole,
}) => {
  const context = await browser.newContext();
  watchConsole(context);
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);

  // Monitor every API response to assert zero answer-key leakage (Scenario 5)
  const leakedBodies: string[] = [];
  let capturedAttemptId = "";
  page.on("response", async (res) => {
    const url = res.url();
    if (!url.includes("/api/")) return;
    const text = await res.text().catch(() => "");
    if (url.includes("/start") && res.ok()) {
      try {
        capturedAttemptId = (JSON.parse(text) as { attemptId?: string }).attemptId ?? "";
      } catch {}
    }
    for (const forbidden of [
      "answer_key_json",
      "answerKey",
      "scoring_json",
      "scoringJson",
      "rubric",
      "tolerance",
    ]) {
      if (text.includes(forbidden)) leakedBodies.push(`${url}: ${forbidden}`);
    }
  });

  await page.goto(`${server.url}/ujian/`);
  await page.getByLabel("Username").fill("sari");
  await page.getByLabel("Password").fill("siswa12345");
  await page.getByRole("button", { name: "Masuk" }).click();

  await expect(page.getByText("Ujian Tengah Semester")).toBeVisible();
  await expect(page.getByText(/20 soal/)).toBeVisible();
  await page.getByRole("combobox", { name: "Bahasa" }).selectOption("en");
  await expect(page.getByText(/20 questions/)).toBeVisible();
  await expect(page.getByText(/20 soal/)).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Language" })).toHaveValue("en");
  await expect(page.getByText(/20 questions/)).toBeVisible();
  await page.getByRole("combobox", { name: "Language" }).selectOption("school");
  await expect(page.getByText(/20 soal/)).toBeVisible();
  await page.getByRole("button", { name: "Pilih ujian" }).click();
  await page.getByLabel("Token ujian").fill(sessionToken);
  await page.getByRole("button", { name: "Mulai ujian" }).click();

  // Wait for exam workspace & Service Worker activation
  await expect(page.getByText("Soal 1 dari 20")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Teks Bacaan 1" })).toBeVisible();
  await page.evaluate(async () => {
    if ("serviceWorker" in navigator) {
      await navigator.serviceWorker.ready;
    }
  });
  // Reload once online so the SW controls this page cleanly before going offline
  await page.reload();
  await expect(page.getByText("Soal 1 dari 20")).toBeVisible();

  // Go offline!
  await context.setOffline(true);

  // Answer first 10 questions offline
  for (let i = 1; i <= 10; i++) {
    await expect(page.getByText(`Soal ${i} dari 20`)).toBeVisible();
    await page.locator('input[type="radio"]').first().check();
    if (i < 10) await page.getByRole("button", { name: /Berikutnya/ }).click();
  }
  await expect(page.getByTestId("connection-status")).toHaveAttribute("data-pending", "10");

  const examHeader = page.getByRole("banner");
  await examHeader.getByRole("combobox", { name: "Bahasa" }).selectOption("en");
  await expect(page.getByText("Question 10 of 20")).toBeVisible();
  await expect(page.locator('input[type="radio"]').first()).toBeChecked();
  await expect(page.getByTestId("connection-status")).toHaveAttribute("data-pending", "10");

  // Reload while STILL offline — SW serves SPA shell and Dexie restores answers
  await page.reload();
  await expect(page.getByText("Question 1 of 20")).toBeVisible();
  await expect(examHeader.getByRole("combobox", { name: "Language" })).toHaveValue("en");
  await examHeader.getByRole("combobox", { name: "Language" }).selectOption("id");
  await expect(page.getByText("Soal 1 dari 20")).toBeVisible();
  await expect(page.locator('input[type="radio"]').first()).toBeChecked();

  // Navigate to question 11..20 and answer them offline
  await page.getByRole("button", { name: "11", exact: true }).click();
  for (let i = 11; i <= 20; i++) {
    await expect(page.getByText(`Soal ${i} dari 20`)).toBeVisible();
    await page.locator('input[type="radio"]').first().check();
    if (i < 20) await page.getByRole("button", { name: /Berikutnya/ }).click();
  }

  // Reconnect and wait for green synced indicator
  await context.setOffline(false);
  await expect(page.getByTestId("connection-status")).toHaveAttribute("data-status", "synced", {
    timeout: 15_000,
  });

  // Submit exam
  await page.getByRole("button", { name: "Selesai", exact: true }).first().click();
  await expect(page.getByText("Ringkasan Jawaban")).toBeVisible();
  await page.getByRole("button", { name: "Kumpulkan ujian" }).click();
  await expect(page.getByText("Jawaban kamu sudah tersimpan.")).toBeVisible({ timeout: 15_000 });

  // Assert zero key leakage across all API responses
  expect(leakedBodies).toEqual([]);

  // Verify in SQLite DB that all 20/20 answers were persisted and attempt is submitted
  expect(capturedAttemptId).toBeTruthy();
  const dbState = dbHelper<{
    attempt: { submittedAt: number | null; submitReason: string | null };
    answers: { questionId: string; valueJson: string }[];
  }>("inspect", capturedAttemptId);
  expect(dbState.attempt.submittedAt).not.toBeNull();
  expect(dbState.attempt.submitReason).toBe("student");
  expect(dbState.answers).toHaveLength(20);
  for (const row of dbState.answers) {
    expect(JSON.parse(row.valueJson)).toBe("A");
  }

  await context.close();
});

test("2 & 3: deadline extension updates timer, and offline timeout auto-submits on reconnect", async ({
  browser,
  watchConsole,
}) => {
  const context = await browser.newContext();
  watchConsole(context);
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);

  let attemptId = "";
  page.on("response", async (res) => {
    if (res.url().includes("/start") && res.ok()) {
      const json = (await res.json().catch(() => ({}))) as { attemptId?: string };
      if (json.attemptId) attemptId = json.attemptId;
    }
  });

  await page.goto(`${server.url}/ujian/`);
  await page.getByLabel("Username").fill("budi");
  await page.getByLabel("Password").fill("siswa12345");
  await page.getByRole("button", { name: "Masuk" }).click();

  await page.getByRole("button", { name: "Pilih ujian" }).click();
  await page.getByLabel("Token ujian").fill(sessionToken);
  await page.getByRole("button", { name: "Mulai ujian" }).click();
  await expect(page.getByText("Soal 1 dari 20")).toBeVisible();
  expect(attemptId).toBeTruthy();

  // Scenario 3: Extend deadline by +10 minutes in DB and verify timer jumps up (> 01:05:00)
  dbHelper("extend-deadline", attemptId, String(10 * 60_000));
  // Answering triggers outbox sync within 2s which returns updated deadlineAt
  await page.locator('input[type="radio"]').first().check();
  await expect(page.getByTestId("exam-timer")).toContainText(/^01:0[89]:/, { timeout: 10_000 });

  // Scenario 2: Shorten deadline to now + 6s, sync it, then go offline before 00:00
  dbHelper("set-deadline", attemptId, String(Date.now() + 6_000));
  await page.locator('input[type="radio"]').nth(1).check();
  await expect(page.getByTestId("exam-timer")).toContainText(/^00:0[1-6]$/, { timeout: 10_000 });

  // Go offline before timer hits 00:00
  await context.setOffline(true);
  await expect(page.getByText(/Menunggu koneksi untuk mengirim/)).toBeVisible({
    timeout: 12_000,
  });

  // Reconnect -> queued timeout submit automatically flushes & confirms
  await context.setOffline(false);
  await expect(page.getByText("Jawaban kamu sudah tersimpan.")).toBeVisible({ timeout: 15_000 });

  const dbState = dbHelper<{
    attempt: { submittedAt: number | null; submitReason: string | null };
    answers: { questionId: string; valueJson: string }[];
  }>("inspect", attemptId);
  expect(dbState.attempt.submittedAt).not.toBeNull();
  expect(dbState.attempt.submitReason).toBe("timeout");
  expect(dbState.answers).toHaveLength(1);
  expect(JSON.parse(dbState.answers[0]?.valueJson ?? "null")).toBe("B");

  await context.close();
});

test("4: multi-device login block rejects second device while attempt is active", async ({
  browser,
  watchConsole,
}) => {
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  watchConsole(ctxA);
  watchConsole(ctxB);
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();

  // Device A logs in and starts exam
  await pageA.goto(`${server.url}/ujian/`);
  await pageA.getByLabel("Username").fill("citra");
  await pageA.getByLabel("Password").fill("siswa12345");
  await pageA.getByRole("button", { name: "Masuk" }).click();
  await pageA.getByRole("button", { name: "Pilih ujian" }).click();
  await pageA.getByLabel("Token ujian").fill(sessionToken);
  await pageA.getByRole("button", { name: "Mulai ujian" }).click();
  await expect(pageA.getByText("Soal 1 dari 20")).toBeVisible();

  // Device B logs in as the same student and tries to start the same session
  await pageB.goto(`${server.url}/ujian/`);
  await pageB.getByLabel("Username").fill("citra");
  await pageB.getByLabel("Password").fill("siswa12345");
  await pageB.getByRole("button", { name: "Masuk" }).click();
  await pageB.getByRole("button", { name: "Lanjutkan ujian" }).click();
  await pageB.getByLabel("Token ujian").fill(sessionToken);
  await pageB.getByRole("button", { name: "Mulai ujian" }).click();

  await expect(pageB.getByText(/Akun sedang dipakai di perangkat lain/)).toBeVisible();

  await ctxA.close();
  await ctxB.close();
});
