import { execFile, execFileSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import AxeBuilder from "@axe-core/playwright";
import {
  type APIRequestContext,
  type BrowserContext,
  type Page,
  type TestInfo,
  expect,
} from "@playwright/test";
import * as XLSX from "xlsx";
import { exportBankWorkbook } from "../apps/server/src/lib/bank-excel";
import { mathQuestions } from "../apps/server/src/lib/example-questions";
import { test } from "./console";
import { startServer } from "./server";

const headers = { "X-Requested-With": "e2e" };
const password = "demo-field-only";
const viewports = [
  { width: 360, height: 640 },
  { width: 768, height: 1024 },
  { width: 1366, height: 768 },
];
const exec = promisify(execFile);

async function inspect(page: Page, info: TestInfo, screen: string) {
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    expect
      .soft(await page.evaluate(() => document.documentElement.scrollWidth), screen)
      .toBeLessThanOrEqual(viewport.width);
    await page.screenshot({
      path: info.outputPath(`${screen}-${viewport.width}.png`),
      fullPage: true,
    });
  }
  await page.setViewportSize(viewports[0]);
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  const serious = result.violations
    .filter((violation) => ["serious", "critical"].includes(violation.impact ?? ""))
    .map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) }));
  expect.soft(serious, screen).toEqual([]);
}

async function api<T>(
  context: APIRequestContext,
  url: string,
  route: string,
  method = "GET",
  data?: unknown,
): Promise<T> {
  const response = await context.fetch(`${url}/api${route}`, { method, headers, data });
  expect(response.ok(), `${method} ${route}: ${response.status()} ${await response.text()}`).toBe(
    true,
  );
  return response.json() as Promise<T>;
}

type Student = { id: string; username: string; classId: string };
type Session = { id: string; token: string; roomId: string };
type Answer = { questionId: string; seq: number; value: unknown };
type ClientRecord = { attemptId: string; latest: Map<string, Answer> };

test("field rehearsal: import, three rooms, 300 virtual plus three browser students, recovery, grading and exports", async ({
  browser,
  page,
  watchConsole,
}, info) => {
  test.skip(!process.env.LOKALCBT_FIELD_REHEARSAL, "Requires k6; set LOKALCBT_FIELD_REHEARSAL=1.");
  test.setTimeout(240_000);
  const server = await startServer(8208);
  const { url, dataDir } = server;
  const contexts: BrowserContext[] = [];
  const sharpCheck = (context: BrowserContext) => {
    contexts.push(context);
    watchConsole(context);
    return context;
  };
  try {
    await page.goto(url);
    await page.getByLabel("Bahasa").selectOption("en");
    await expect(page.getByRole("heading", { name: "Welcome" })).toBeVisible();
    await inspect(page, info, "setup-en");
    await page.getByLabel("School name").fill("Field rehearsal school");
    await page.getByLabel("Administrator password").fill(password);
    await page.getByRole("button", { name: "Set up LokalCBT" }).click();
    await expect(page.getByRole("heading", { name: "Next steps" })).toBeVisible();
    await inspect(page, info, "dashboard-en");

    const loggedIn = (await page.context().storageState()).cookies;
    const operator = sharpCheck(
      await browser.newContext({ storageState: { cookies: loggedIn, origins: [] } }),
    );
    const admin = operator.request;
    await api(admin, url, "/settings", "PATCH", { language: "en" });
    const staffLogin = await sharpCheck(await browser.newContext()).newPage();
    await staffLogin.goto(url);
    await expect(
      staffLogin.getByText("Sign in as an administrator, teacher, or proctor."),
    ).toBeVisible();
    await inspect(staffLogin, info, "staff-login-en");

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.aoa_to_sheet([
        ["NISN", "NIS", "Nama", "L/P", "Kelas", "Username", "Password"],
        ...Array.from({ length: 300 }, (_, index) => [
          "",
          `field-${index + 1}`,
          `Virtual student ${index + 1}`,
          "",
          `X-${(index % 3) + 1}`,
          `virtual-${index + 1}`,
          password,
        ]),
      ]),
      "Siswa",
    );
    const file = {
      name: "field-students.xlsx",
      mimeType: "application/octet-stream",
      buffer: Buffer.from(XLSX.write(workbook, { type: "buffer", bookType: "xlsx" })),
    };
    const imported = await admin.post(`${url}/api/users/import/commit`, {
      headers,
      multipart: { file },
    });
    expect(imported.ok(), await imported.text()).toBe(true);
    expect((await imported.json()).imported).toBe(300);
    const { items: classList } = await api<{ items: { id: string; name: string }[] }>(
      admin,
      url,
      "/classes",
    );
    for (const [index, cls] of classList.entries()) {
      await api(admin, url, "/users", "POST", {
        role: "student",
        username: `browser-${index + 1}`,
        fullName: `Browser Student ${index + 1}`,
        classId: cls.id,
        password,
      });
    }
    for (const role of ["teacher", "proctor"])
      await api(admin, url, "/users", "POST", {
        role,
        username: role,
        fullName: `Field ${role}`,
        password,
      });
    const teacher = sharpCheck(await browser.newContext());
    const proctor = sharpCheck(await browser.newContext());
    await api(teacher.request, url, "/auth/login", "POST", { username: "teacher", password });
    await api(proctor.request, url, "/auth/login", "POST", { username: "proctor", password });
    const { id: bank } = await api<{ id: string }>(teacher.request, url, "/banks", "POST", {
      name: "Field exam bank",
    });
    const drafts = Array.from({ length: 7 }, (_, index) => mathQuestions(index + 2))
      .flat()
      .slice(0, 40)
      .map((draft) => ({ ...draft, tags: [], stimulusTitle: null }));
    const importQuestions = await teacher.request.post(`${url}/api/banks/${bank}/import/commit`, {
      headers,
      multipart: {
        file: {
          name: "field-questions.xlsx",
          mimeType: "application/octet-stream",
          buffer: Buffer.from(exportBankWorkbook(drafts, [], () => null)),
        },
      },
    });
    expect(importQuestions.ok(), await importQuestions.text()).toBe(true);
    expect((await importQuestions.json()).imported).toBe(40);
    const { items } = await api<{ items: { id: string; type: string }[] }>(
      teacher.request,
      url,
      `/banks/${bank}/questions`,
    );
    const essay = items.find((item) => item.type === "essay");
    const mcq = items.find((item) => item.type === "mcq");
    if (!essay || !mcq) throw new Error("Mixed exam is missing its essay or MCQ.");
    const ordered = [essay, mcq, ...items.filter(({ id }) => id !== essay.id && id !== mcq.id)];
    const { id: examId } = await api<{ id: string }>(teacher.request, url, "/exams", "POST", {
      name: "Field test exam",
      durationMinutes: 25,
      showScoreAfter: true,
      items: ordered.map(({ id }, position) => ({ questionId: id, position })),
    });
    await api(teacher.request, url, `/exams/${examId}`, "PATCH", { status: "ready" });

    const { students } = await api<{ students: Student[] }>(
      admin,
      url,
      "/sessions/schedule-options",
    );
    const sessions = new Map<string, Session>();
    for (const cls of classList) {
      const { id: roomId } = await api<{ id: string }>(admin, url, "/rooms", "POST", {
        name: `Room ${cls.name}`,
        capacity: 101,
      });
      const { id } = await api<{ id: string }>(admin, url, "/sessions", "POST", {
        examId,
        roomId,
        name: `Session ${cls.name}`,
        startsAt: Date.now() - 1000,
        endsAt: Date.now() + 45 * 60_000,
        participants: { classIds: [cls.id] },
      });
      const { token } = await api<{ token: string }>(admin, url, `/sessions/${id}/open`, "POST");
      sessions.set(cls.id, { id, token, roomId });
    }
    const roster = students.map((student) => {
      const session = sessions.get(student.classId);
      if (!session) throw new Error("Missing class assignment.");
      return { ...student, sessionId: session.id, token: session.token, password };
    });
    const virtual = roster.filter(({ username }) => username.startsWith("virtual-"));
    const real = roster.filter(({ username }) => username.startsWith("browser-"));
    expect([virtual.length, real.length]).toEqual([300, 3]);

    const editor = await teacher.newPage();
    await editor.goto(`${url}/bank/${bank}/soal/${mcq.id}`);
    await expect(editor.getByRole("heading", { name: "Edit question" })).toBeVisible();
    await expect(editor.locator(".katex").first()).toBeVisible();
    await inspect(editor, info, "question-editor-en");

    const firstSession = sessions.values().next().value;
    if (!firstSession) throw new Error("Missing first session.");
    const monitor = await proctor.newPage();
    await monitor.goto(`${url}/sesi/${firstSession.id}`);
    await expect(monitor.getByText("Monitor connected")).toBeVisible();
    await inspect(monitor, info, "proctor-monitor-en");

    const manifest = info.outputPath("field-fixture.json");
    const clientLog = info.outputPath("field-clients.log");
    writeFileSync(
      manifest,
      JSON.stringify({ baseUrl: url.replace("localhost", "127.0.0.1"), students: virtual }),
      { mode: 0o600 },
    );
    const workload = exec(
      "k6",
      [
        "run",
        "tools/loadtest/exam.js",
        "--local-ips",
        "127.2.0.1-127.2.1.44",
        "--console-output",
        clientLog,
      ],
      { env: { ...process.env, LOADTEST_MANIFEST: manifest, LOADTEST_SECONDS: "30" } },
    ).then(
      (result) => result,
      (error: Error) => ({ error }),
    );

    const browsers = await Promise.all(
      real.map(async (student, index) => {
        const context = sharpCheck(await browser.newContext());
        const client = await context.newPage();
        const record: ClientRecord = { attemptId: "", latest: new Map() };
        client.on("request", (sent) => {
          const match = sent.url().match(/\/attempts\/([^/]+)\/answers$/);
          if (!match || sent.method() !== "POST") return;
          record.attemptId = match[1];
          for (const item of (sent.postDataJSON() as { items: Answer[] }).items) {
            if ((record.latest.get(item.questionId)?.seq ?? 0) < item.seq)
              record.latest.set(item.questionId, item);
          }
        });
        await client.goto(`${url}/ujian/`);
        await expect(
          client.getByText("Enter the username and password from your participant card."),
        ).toBeVisible();
        if (index === 0) await inspect(client, info, "exam-login-en");
        await client.getByLabel("Username").fill(student.username);
        await client.getByLabel("Password").fill(password);
        await client.getByRole("button", { name: "Sign in" }).click();
        await client.getByRole("button", { name: "Choose exam" }).click();
        await client.getByLabel("Exam token").fill(student.token);
        await client.getByRole("button", { name: "Start exam" }).click();
        await expect(client.getByText("Question 1 of 40")).toBeVisible();
        await expect(client.locator(".katex").first()).toBeVisible();
        await client.evaluate(() => document.fonts.ready.then(() => undefined));
        await context.setOffline(true);
        await client
          .getByPlaceholder("Type your essay here…")
          .fill(`First answer by ${student.username}`);
        await client.getByRole("button", { name: "Next →" }).focus();
        await client.keyboard.press("ArrowRight");
        await expect(client.getByText("Question 2 of 40")).toBeVisible();
        const choice = client.getByRole("radio").first();
        await choice.check();
        await context.setOffline(false);
        await expect(client.getByText("Synced", { exact: true })).toBeVisible();
        await context.setOffline(true);
        await client.getByRole("button", { name: "← Previous" }).click();
        await client
          .getByPlaceholder("Type your essay here…")
          .fill(`Final answer by ${student.username}`);
        await context.setOffline(false);
        await expect(client.getByText("Synced", { exact: true })).toBeVisible();
        if (index === 0) await inspect(client, info, "student-exam-en");
        return { client, record, student };
      }),
    );

    const extra = await api<{ affected: number }>(
      proctor.request,
      url,
      `/sessions/${firstSession.id}/participants/add-time-all`,
      "POST",
      { roomId: firstSession.roomId, minutes: 5 },
    );
    expect(extra.affected).toBe(101);
    await Promise.all(
      browsers.map(async ({ client, record }) => {
        if (
          !(await client.getByRole("button", { name: "Finish", exact: true }).first().isVisible())
        )
          await client.getByRole("button", { name: "Question list", exact: true }).click();
        await client.getByRole("button", { name: "Finish", exact: true }).first().click();
        await client.getByRole("button", { name: "Submit exam" }).click();
        await expect(client.getByText("Your answers have been saved.")).toBeVisible();
        expect(record.latest.size).toBe(2);
        appendFileSync(
          clientLog,
          `${JSON.stringify({ attemptId: record.attemptId, latest: [...record.latest.values()] })}\n`,
        );
      }),
    );
    const result = await workload;
    if ("error" in result) throw result.error;
    await info.attach("k6-summary", { body: result.stdout, contentType: "text/plain" });

    const expected = info.outputPath("field-verify.json");
    writeFileSync(
      expected,
      JSON.stringify({
        sessionIds: [...sessions.values()].map(({ id }) => id),
        students: roster.map(({ id }) => ({ id })),
      }),
    );
    const report = execFileSync(
      "bun",
      ["tools/loadtest/verify.ts", join(dataDir, "lokalcbt.db"), expected, clientLog],
      { encoding: "utf8" },
    );
    await info.attach("answer-reconciliation", { body: report, contentType: "application/json" });
    expect(JSON.parse(report)).toMatchObject({
      participants: 303,
      submissions: 303,
      missing: 0,
      unexpected: 0,
      different: 0,
    });

    for (const { id } of sessions.values()) {
      const records = browsers.filter(({ student }) => student.sessionId === id);
      for (const { record } of records) {
        await api(teacher.request, url, "/grading/answers", "POST", {
          attemptId: record.attemptId,
          questionId: essay.id,
          points: 1,
        });
      }
      await api(teacher.request, url, `/grading/sessions/${id}/finalize`, "POST", { force: true });
      for (const [type, rows] of [
        ["scores", 102],
        ["items", 41],
      ] as const) {
        const xlsx = await teacher.request.get(
          `${url}/api/reports/sessions/${id}/export.xlsx?type=${type}`,
        );
        expect(xlsx.ok()).toBe(true);
        const book = XLSX.read(await xlsx.body());
        expect(
          XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1 }),
        ).toHaveLength(rows);
      }
    }
    const results = await teacher.newPage();
    await results.goto(`${url}/sesi/${firstSession.id}/hasil`);
    await expect(results.getByRole("button", { name: "Participant scores" })).toBeVisible();
    await inspect(results, info, "session-results-en");
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
    server.stop();
    await server.exited;
  }
});
