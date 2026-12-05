import { appendFileSync, existsSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";
import { format } from "node:util";

const MAX_BYTES = 5 * 1024 * 1024;
const FILES = 5;

export function logToDirectory(dir: string) {
  const current = join(dir, "lokalcbt.log");
  for (const level of ["log", "warn", "error"] as const) {
    const output = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      output(...args);
      try {
        const entry = Buffer.from(
          `${new Date().toISOString()} [${level}] ${format(...args)}\n`,
        ).subarray(0, MAX_BYTES);
        if (existsSync(current) && statSync(current).size + entry.length > MAX_BYTES) {
          for (let i = FILES - 1; i >= 1; i--) {
            const previous = i === 1 ? current : `${current}.${i - 1}`;
            if (existsSync(previous)) renameSync(previous, `${current}.${i}`);
          }
        }
        appendFileSync(current, entry, { mode: 0o600 });
      } catch (error) {
        output("Log tidak dapat disimpan.", error);
      }
    };
  }
}
