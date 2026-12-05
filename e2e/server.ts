import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const BIN = join(
  process.cwd(),
  "dist",
  `lokalcbt-${process.platform}-${process.arch === "arm64" ? "arm64" : "x64"}`,
);

/** Start the compiled binary on a fresh data dir; resolves once /api/health answers. */
export async function startServer(
  port: number,
  dataDir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "lcbt-e2e-")),
  flags: string[] = [],
): Promise<{ url: string; dataDir: string; stop: () => void; exited: Promise<number | null> }> {
  const proc: ChildProcess = spawn(BIN, ["--data-dir", dataDir, "--no-browser", ...flags], {
    env: { ...process.env, PORT: String(port) },
    stdio: "ignore",
  });
  const exited = new Promise<number | null>((resolve) => proc.once("exit", resolve));
  const url = `http://localhost:${port}`;
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`${url}/api/health`)).ok)
        return { url, dataDir, stop: () => proc.kill(), exited };
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  proc.kill();
  throw new Error("server tidak start");
}
