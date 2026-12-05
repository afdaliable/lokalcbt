import { expect, test } from "bun:test";
import { zipSync } from "fflate";
import { readBoundedZip } from "../src/lib/zip";

const image = new Uint8Array(64);
const archive = zipSync({ "media/a.png": image, "media/b.png": image });

test("allows a ZIP exactly at both extraction limits", () => {
  expect(readBoundedZip(archive, { maxEntries: 2, maxBytes: 128 })["media/b.png"]).toEqual(image);
});

test("rejects a ZIP whose uncompressed entries exceed either extraction limit", () => {
  for (const limits of [
    { maxEntries: 1, maxBytes: 128 },
    { maxEntries: 2, maxBytes: 127 },
  ])
    expect(() => readBoundedZip(archive, limits)).toThrow("Isi ZIP melebihi batas");
});

test("rejects entries that do not name a file within the archive", () => {
  for (const path of ["../outside.png", "/absolute.png", "media\\outside.png"])
    expect(() =>
      readBoundedZip(zipSync({ [path]: image }), { maxEntries: 1, maxBytes: 64 }),
    ).toThrow("Isi ZIP tidak valid.");
});
