import { expect } from "@playwright/test";
import { test } from "./console";
import { startServer } from "./server";

test("staff grading and student results fit a 360×640 viewport", async ({
  browser,
  request,
  watchConsole,
}) => {
  const server = await startServer(8206);
  const mobile = { viewport: { width: 360, height: 640 } };
  const staff = await browser.newContext(mobile);
  const student = await browser.newContext(mobile);
  watchConsole(staff);
  watchConsole(student);
  const h = { "X-Requested-With": "e2e" };
  const path = (route: string) => `${server.url}/api${route}`;
  try {
    const post = async (route: string, data: unknown) => {
      const response = await request.post(path(route), { headers: h, data });
      expect(response.ok(), `POST ${route}`).toBe(true);
      return await response.json();
    };
    await post("/setup", {
      schoolName: "SMA Nusantara",
      adminUsername: "admin",
      adminPassword: "admin12345",
    });
    const { id: classId } = await post("/classes", { name: "XI-IPA-1" });
    await post("/users", {
      role: "student",
      username: "sari",
      fullName: "Sari Dewi",
      classId,
      password: "siswa12345",
    });
    const { id: bankId } = await post("/banks", { name: "Bank Matematika" });
    const mcq = await post(`/banks/${bankId}/questions`, {
      type: "mcq",
      stemMd: "Berapakah hasil dari 2 + 2?",
      explanationMd: "Penjumlahan dua dan dua menghasilkan empat.",
      options: [
        { id: "a", text_md: "4" },
        { id: "b", text_md: "5" },
      ],
      answerKey: { correct: "a" },
    });
    const essay = await post(`/banks/${bankId}/questions`, {
      type: "essay",
      stemMd: "Jelaskan proses penjumlahan.",
      answerKey: { max_points: 3, rubric_md: "**Langkah lengkap**" },
      defaultPoints: 3,
    });
    const { id: examId } = await post("/exams", {
      name: "Ujian Matematika",
      durationMinutes: 60,
      showScoreAfter: true,
      items: [
        { questionId: mcq.id, position: 0 },
        { questionId: essay.id, position: 1 },
      ],
    });
    expect(
      (
        await request.patch(path(`/exams/${examId}`), { headers: h, data: { status: "ready" } })
      ).ok(),
    ).toBe(true);
    const now = Date.now();
    const { id } = await post("/sessions", {
      examId,
      name: "Sesi Pagi",
      participants: { classIds: [classId] },
      startsAt: now - 60_000,
      endsAt: now + 3600_000,
      requireToken: false,
    });
    await post(`/sessions/${id}/open`, {});
    const page = await student.newPage();
    await page.goto(`${server.url}/ujian/`);
    await page.getByLabel("Username").fill("sari");
    await page.getByLabel("Password").fill("siswa12345");
    await page.getByRole("button", { name: "Masuk" }).click();
    await page.getByRole("button", { name: "Nilai saya" }).click();
    await expect(page.getByText("Belum ada nilai atau pembahasan yang dibagikan.")).toBeVisible();
    if (process.env.PHASE6_SCREENSHOTS)
      await page.screenshot({ path: `${process.env.PHASE6_SCREENSHOTS}/student-empty.png` });

    const deviceId = await page.evaluate(() => localStorage.getItem("lcbt_device_id"));
    const start = await student.request.post(path(`/student/sessions/${id}/start`), {
      headers: h,
      data: { deviceId },
    });
    expect(start.ok(), await start.text()).toBe(true);
    const { attemptId } = await start.json();
    const saved = await student.request.post(path(`/attempts/${attemptId}/answers`), {
      headers: h,
      data: {
        items: [
          { questionId: mcq.id, value: "a", seq: 1, clientTs: Date.now() },
          {
            questionId: essay.id,
            value: "Saya menambahkan dua dan dua.",
            seq: 1,
            clientTs: Date.now(),
          },
        ],
      },
    });
    expect(saved.ok()).toBe(true);
    expect(
      (
        await student.request.post(path(`/attempts/${attemptId}/submit`), { headers: h, data: {} })
      ).ok(),
    ).toBe(true);
    const login = await request.storageState();
    await staff.addCookies(login.cookies);
    const dashboard = await staff.newPage();
    await dashboard.goto(`${server.url}/sesi/${id}`);
    await dashboard.getByRole("link", { name: "Hasil sesi" }).click();
    await expect(dashboard.getByText("Menunggu koreksi")).toBeVisible();
    await dashboard.getByRole("button", { name: "Koreksi uraian" }).click();
    await expect(dashboard.getByText("Langkah lengkap")).toBeVisible();
    await expect(dashboard.getByText("Sari Dewi")).toHaveCount(0);
    if (process.env.PHASE6_SCREENSHOTS)
      await dashboard.screenshot({
        path: `${process.env.PHASE6_SCREENSHOTS}/essay-anonymous.png`,
        fullPage: true,
      });
    await dashboard.getByLabel("Tampilkan nama siswa").check();
    await expect(dashboard.getByText("Sari Dewi")).toBeVisible();
    await dashboard.getByLabel("Koreksi uraian").selectOption("student");
    await expect(dashboard.getByRole("heading", { name: "Sari Dewi" })).toBeVisible();
    await dashboard.getByLabel("Poin (maks. 3)").fill("2");
    await dashboard.getByLabel("Catatan").fill("Hampir lengkap.");
    await dashboard.getByRole("button", { name: "Simpan" }).click();
    await expect(dashboard.getByText("1 dari 1 uraian dinilai")).toBeVisible();
    dashboard.once("dialog", (dialog) => dialog.accept());
    await dashboard.getByRole("button", { name: "Finalisasi sesi" }).click();
    await expect(dashboard.getByText("1 nilai difinalisasi.")).toBeVisible();
    await dashboard.getByRole("button", { name: "Nilai peserta" }).click();
    await expect(dashboard.getByRole("cell", { name: "75", exact: true })).toBeVisible();
    if (process.env.PHASE6_SCREENSHOTS)
      await dashboard.screenshot({
        path: `${process.env.PHASE6_SCREENSHOTS}/staff-scores.png`,
        fullPage: true,
      });
    await dashboard.getByRole("button", { name: "Analisis butir" }).click();
    await dashboard.getByText("Rincian pengecoh").click();
    await expect(dashboard.getByText("Pengecoh mati", { exact: false })).toBeVisible();
    for (const screen of [dashboard, page]) {
      expect(await screen.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
    }

    await page.getByRole("button", { name: "Daftar Ujian Aktif" }).click();
    await page.getByRole("button", { name: "Nilai saya" }).click();
    await expect(page.getByText("Nilai: 75 · Tuntas")).toBeVisible();
    await expect(page.getByText("Pembahasan soal")).toHaveCount(0);
    if (process.env.PHASE6_SCREENSHOTS)
      await page.screenshot({ path: `${process.env.PHASE6_SCREENSHOTS}/student-result.png` });
  } finally {
    await Promise.all([staff.close(), student.close()]);
    server.stop();
  }
});
