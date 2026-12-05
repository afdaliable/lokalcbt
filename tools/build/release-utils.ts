import { createHash } from "node:crypto";
import { createReadStream, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import pkg from "../../package.json";

export const version = pkg.version;
export const root = join(import.meta.dir, "..", "..");
export const artifactPattern =
  /^(?:LokalCBT-Setup-.+\.exe|LokalCBT-.+-(?:arm64|x64)\.dmg|lokalcbt-windows-x64\.zip|lokalcbt-linux-(?:x64|arm64)\.tar\.gz)$/;

export async function run(args: string[], cwd = root) {
  const child = Bun.spawn(args, { cwd, stdout: "inherit", stderr: "inherit", stdin: "ignore" });
  if ((await child.exited) !== 0) throw new Error(`Perintah gagal: ${args[0]}`);
}

export async function checksums(dir: string) {
  const files = readdirSync(dir)
    .filter((name) => artifactPattern.test(name))
    .sort();
  if (!files.length) throw new Error("Tidak ada artefak rilis.");
  const lines = [];
  for (const file of files) {
    const hash = createHash("sha256");
    for await (const block of createReadStream(join(dir, file))) hash.update(block);
    lines.push(`${hash.digest("hex")}  ${file}`);
  }
  writeFileSync(join(dir, "SHA256SUMS.txt"), `${lines.join("\n")}\n`);
  return files;
}
