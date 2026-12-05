// Build both SPAs, embed their dist files into the server, and compile single-file binaries.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const minimumBun = "1.4.5";
if (!Bun.semver.satisfies(Bun.version, `>=${minimumBun}`)) {
  throw new Error(
    `Build requires Bun ${minimumBun} or newer (found ${Bun.version}). Run bun upgrade.`,
  );
}

const root = join(import.meta.dir, "..", "..");
const genPath = join(root, "apps/server/src/embedded.gen.ts");
const stub = readFileSync(genPath, "utf8");

const ALL = [
  "bun-windows-x64",
  "bun-linux-x64",
  "bun-linux-arm64",
  "bun-darwin-arm64",
  "bun-darwin-x64",
];
const hostOs = process.platform === "win32" ? "windows" : process.platform;
const hostTarget = `bun-${hostOs}-${process.arch === "arm64" ? "arm64" : "x64"}`;
const requested = Bun.argv.filter((arg) => arg.startsWith("--target=")).map((arg) => arg.slice(9));
if (requested.some((target) => !ALL.includes(target)))
  throw new Error("Target build tidak didukung.");
const targets = Bun.argv.includes("--all")
  ? ALL
  : requested.length
    ? [...new Set(requested)]
    : [hostTarget];

async function run(cmd: string[], cwd = root) {
  const p = Bun.spawn(cmd, { cwd, stdout: "inherit", stderr: "inherit" });
  if ((await p.exited) !== 0) throw new Error(`gagal: ${cmd.join(" ")}`);
}

for (const app of ["web", "exam"])
  await run(["bunx", "--bun", "vite", "build"], join(root, "apps", app));

const lines: string[] = [];
const entries: string[] = [];
let i = 0;
for (const app of ["web", "exam"]) {
  const dir = join(root, "apps", app, "dist");
  for (const rel of new Bun.Glob("**/*").scanSync({ cwd: dir })) {
    const spec = relative(join(root, "apps/server/src"), join(dir, rel)).replaceAll("\\", "/");
    lines.push(`import f${i} from "${spec}" with { type: "file" };`);
    entries.push(`  "${app}/${rel.replaceAll("\\", "/")}": f${i},`);
    i++;
  }
}
const gen = `import type { AssetMap } from "./static";\n${lines.join("\n")}\n\nexport const embeddedAssets: AssetMap = {\n${entries.join("\n")}\n};\n`;

mkdirSync(join(root, "dist"), { recursive: true });
try {
  writeFileSync(genPath, gen);
  for (const t of targets) {
    const name = `lokalcbt-${t.replace("bun-", "")}${t.includes("windows") ? ".exe" : ""}`;
    await run([
      "bun",
      "build",
      "--compile",
      `--target=${t}`,
      "apps/server/src/index.ts",
      "--outfile",
      `dist/${name}`,
    ]);
  }
} finally {
  writeFileSync(genPath, stub);
}
