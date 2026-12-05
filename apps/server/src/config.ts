import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";

const compiled = /\$bunfs|~BUN/.test(import.meta.dir);
export const defaultPort = 8080;
const portNumber = z.coerce.number().int().min(1).max(65535);
const fileSchema = z.object({ port: portNumber.default(defaultPort) });

function flag(argv: string[], name: string) {
  const index = argv.indexOf(name);
  if (index === -1) return undefined;
  const value = argv[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`Nilai ${name} wajib diisi.`);
  return value;
}

export function resolveDataDir(argv = Bun.argv, env = process.env): string {
  return resolve(
    flag(argv, "--data-dir") ??
      env.LOKALCBT_DATA_DIR ??
      (compiled ? join(dirname(process.execPath), "data") : join(import.meta.dir, "../../../data")),
  );
}

export function writeConfig(dataDir: string, port: number) {
  const path = join(dataDir, "config.json");
  const temp = `${path}.tmp`;
  writeFileSync(temp, `${JSON.stringify(fileSchema.parse({ port }), null, 2)}\n`);
  renameSync(temp, path);
}

export function loadConfig(argv = Bun.argv, env = process.env) {
  const dataDir = resolveDataDir(argv, env);
  const path = join(dataDir, "config.json");
  const config = existsSync(path)
    ? fileSchema.parse(JSON.parse(readFileSync(path, "utf8")))
    : fileSchema.parse({});
  const port = portNumber.parse(flag(argv, "--port") ?? env.PORT ?? config.port);
  for (const dir of ["", "media", "backups", "logs"])
    mkdirSync(join(dataDir, dir), { recursive: true, mode: 0o700 });
  if (!existsSync(path)) writeConfig(dataDir, config.port);
  return { dataDir, port, demo: argv.includes("--demo"), browser: !argv.includes("--no-browser") };
}

export function listenWithFallback(
  port: number,
  listen: (port: number) => ReturnType<typeof Bun.serve>,
) {
  const candidates = [
    port,
    ...Array.from({ length: 10 }, (_, i) => defaultPort + i + 1).filter((p) => p !== port),
  ];
  for (const [i, candidate] of candidates.entries()) {
    try {
      return listen(candidate);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE" || i === candidates.length - 1)
        throw error;
    }
  }
  throw new Error("Tidak ada port yang tersedia.");
}

export function lanAddresses(port: number) {
  const ips = [
    ...new Set(
      Object.values(networkInterfaces()).flatMap((addresses) =>
        (addresses ?? [])
          .filter((address) => address.family === "IPv4" && !address.internal)
          .map((address) => address.address),
      ),
    ),
  ];
  return { ips, port, url: `http://${ips[0] ?? "localhost"}:${port}/ujian/` };
}

export function openBrowser(url: string) {
  const command =
    process.platform === "darwin"
      ? ["open", url]
      : process.platform === "win32"
        ? ["cmd", "/c", "start", "", url]
        : ["xdg-open", url];
  try {
    const child = Bun.spawn(command, { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
    child.unref();
  } catch {}
}
