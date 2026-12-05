import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { type Browser, expect } from "@playwright/test";
import { test } from "./console";
import { startServer } from "./server";

// A non-localhost host name makes the origin insecure, as on a school LAN over plain HTTP.
const LAN_HOST = "lan.lokalcbt.test";
const PORT = 8210;
const LAN_URL = `http://${LAN_HOST}:${PORT}`;

test.use({
  expectedConsoleErrors: { patterns: [/net::ERR_CONNECTION_REFUSED/] },
});

let server: Awaited<ReturnType<typeof startServer>>;
let lanBrowser: Browser;
let sessionToken = "";

test.beforeAll(async ({ request, playwright }) => {
  lanBrowser = await playwright.chromium.launch({
    ...test.info().project.use.launchOptions,
    args: [`--host-resolver-rules=MAP ${LAN_HOST} 127.0.0.1`],
  });
  server = await startServer(PORT);
  const h = { "X-Requested-With": "e2e" };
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
  await post("/users", {
    role: "student",
    username: "sari",
    fullName: "Sari Dewi",
    classId,
    password: "siswa12345",
  });
  const bankId = (await post("/banks", { name: "Bank LAN", subjectId })).id as string;
  const items: { questionId: string; position: number }[] = [];
  for (let i = 1; i <= 3; i++) {
    const q = await post(`/banks/${bankId}/questions`, {
      type: "mcq",
      stemMd: `Berapakah hasil dari ${i} + ${i}?`,
      options: [
        { id: "A", text_md: String(i * 2) },
        { id: "B", text_md: String(i * 2 + 1) },
      ],
      answerKey: { correct: "A" },
      defaultPoints: 1,
    });
    items.push({ questionId: q.id as string, position: i - 1 });
  }
  const examId = (
    await post("/exams", {
      name: "Ujian LAN",
      subjectId,
      durationMinutes: 60,
      selection: { mode: "fixed" },
      items,
      shuffleQuestions: false,
      shuffleOptions: false,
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
  const now = Date.now();
  const sessionId = (
    await post("/sessions", {
      examId,
      name: "Sesi LAN",
      roomId,
      participants: { classIds: [classId] },
      startsAt: now - 60_000,
      endsAt: now + 3 * 3600_000,
      requireToken: true,
    })
  ).id as string;
  const opened = await request.post(`${server.url}/api/sessions/${sessionId}/open`, {
    headers: h,
    data: {},
  });
  expect(opened.ok()).toBe(true);
  sessionToken = ((await opened.json()) as { token: string }).token;
});

test.afterAll(async () => {
  server?.stop();
  await lanBrowser?.close();
});

test("plain-HTTP LAN: reload with the server down keeps answers and resumes once it is back", async ({
  watchConsole,
}) => {
  const context = await lanBrowser.newContext();
  watchConsole(context);
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  let attemptId = "";
  page.on("response", async (res) => {
    if (res.url().includes("/start") && res.ok()) {
      attemptId = ((await res.json().catch(() => ({}))) as { attemptId?: string }).attemptId ?? "";
    }
  });

  await page.goto(`${LAN_URL}/ujian/`);
  expect(
    await page.evaluate(() => ({
      secure: window.isSecureContext,
      serviceWorker: "serviceWorker" in navigator,
      caches: "caches" in window,
    })),
  ).toEqual({ secure: false, serviceWorker: false, caches: false });

  await page.getByLabel("Username").fill("sari");
  await page.getByLabel("Password").fill("siswa12345");
  await page.getByRole("button", { name: "Masuk" }).click();
  await page.getByRole("button", { name: "Pilih ujian" }).click();
  await page.getByLabel("Token ujian").fill(sessionToken);
  await page.getByRole("button", { name: "Mulai ujian" }).click();
  await expect(page.getByText("Soal 1 dari 3")).toBeVisible();

  const status = page.getByTestId("connection-status");
  await page.locator('input[type="radio"]').first().check();
  await expect(status).toHaveAttribute("data-status", "synced", { timeout: 10_000 });

  // Server goes down mid-exam; the student keeps answering.
  const dataDir = server.dataDir;
  server.stop();
  await server.exited;
  for (const n of [2, 3]) {
    await page.getByRole("button", { name: /Berikutnya/ }).click();
    await expect(page.getByText(`Soal ${n} dari 3`)).toBeVisible();
    await page.locator('input[type="radio"]').first().check();
  }
  await expect(status).toHaveAttribute("data-status", "offline", { timeout: 15_000 });
  await expect(page.getByTestId("offline-no-reload")).toBeVisible();

  // Leaving the page asks for confirmation first.
  expect(
    await page.evaluate(() => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    }),
  ).toBe(true);
  const dialog = page.waitForEvent("dialog");
  const reload = page.reload().catch((error: Error) => error);
  const prompt = await dialog;
  expect(prompt.type()).toBe("beforeunload");
  await prompt.accept();

  // Without a Service Worker the reload cannot reopen the exam while the server is down.
  expect(String(await reload)).toContain("net::ERR_CONNECTION_REFUSED");

  // Once the server is back, the same tab resumes the attempt from IndexedDB and syncs.
  server = await startServer(PORT, dataDir);
  await page.goto(`${LAN_URL}/ujian/`);
  await expect(page.getByText("Soal 1 dari 3")).toBeVisible();
  await expect(status).toHaveAttribute("data-status", "synced", { timeout: 15_000 });
  for (const n of [1, 2, 3]) {
    await page.getByRole("button", { name: String(n), exact: true }).click();
    await expect(page.getByText(`Soal ${n} dari 3`)).toBeVisible();
    await expect(page.locator('input[type="radio"]').first()).toBeChecked();
  }

  const dbState = JSON.parse(
    execFileSync(
      "bun",
      [join(process.cwd(), "e2e/db-helper.ts"), "inspect", join(dataDir, "lokalcbt.db"), attemptId],
      { encoding: "utf8" },
    ).trim(),
  ) as { answers: { valueJson: string }[] };
  expect(dbState.answers).toHaveLength(3);
  for (const row of dbState.answers) expect(JSON.parse(row.valueJson)).toBe("A");

  await context.close();
});
