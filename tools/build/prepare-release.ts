import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checksums, root, version } from "./release-utils";

const [tag, repo, dest] = Bun.argv.slice(2);
if (!tag || !repo || !dest || !/^v\d+\.\d+\.\d+(?:-rc(?:\.\d+)?)?$/.test(tag))
  throw new Error("Tag rilis atau parameter tidak valid.");
const [tagVersion] = tag.slice(1).split("-");
if (tagVersion !== version) throw new Error("Versi tag harus sama dengan versi package.json.");

const expected = [
  `LokalCBT-Setup-${version}.exe`,
  "lokalcbt-windows-x64.zip",
  ...["x64", "arm64"].flatMap((arch) => [
    `LokalCBT-${version}-${arch}.dmg`,
    `lokalcbt-linux-${arch}.tar.gz`,
  ]),
];
const found = await checksums(dest);
if (found.length !== expected.length || expected.some((file) => !found.includes(file)))
  throw new Error("Artefak rilis tidak lengkap atau berisi versi lain.");

const changelog = readFileSync(join(root, "CHANGELOG.md"), "utf8");
const sections = changelog.split(/^## /m).slice(1);
const entry = sections.find((part) => part.startsWith(`[${version}]`));
if (!entry) throw new Error(`Versi ${version} tidak ditemukan di CHANGELOG.md.`);
const notes = entry.slice(entry.indexOf("\n") + 1).trim();
const image = `ghcr.io/${repo.toLowerCase()}:${tag.slice(1)}`;
writeFileSync(
  join(root, "dist", "release-notes.md"),
  `${notes}\n\nImage Docker (amd64 dan arm64): \`${image}\`\n`,
);
