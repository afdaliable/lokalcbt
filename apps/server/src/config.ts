import { dirname, join } from "node:path";

/** Compiled Bun binaries serve from a virtual fs ($bunfs / ~BUN). */
const compiled = /\$bunfs|~BUN/.test(import.meta.dir);

export function resolveDataDir(argv = Bun.argv, env = process.env): string {
  const i = argv.indexOf("--data-dir");
  const fromArg = i >= 0 ? argv[i + 1] : undefined;
  if (fromArg) return fromArg;
  if (env.LOKALCBT_DATA_DIR) return env.LOKALCBT_DATA_DIR;
  return compiled
    ? join(dirname(process.execPath), "data")
    : join(import.meta.dir, "../../../data");
}
