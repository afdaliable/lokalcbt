import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checksums, root, run, version } from "./release-utils";

const dist = join(root, "dist");
const output = join(dist, "release");
const inputs = join(import.meta.dir, "installer");
const env = process.env;
const stage = mkdtempSync(join(tmpdir(), "lcbt-package-"));

const copy = (from: string, to: string, executable = false) => {
  copyFileSync(from, to);
  if (executable) chmodSync(to, 0o755);
};

const need = (name: string) => {
  const path = join(dist, name);
  if (!existsSync(path)) throw new Error(`Binary belum ada: ${name}. Jalankan bun run build:all.`);
  return path;
};

function secretValues(names: string[]) {
  const values = names.map((name) => env[name] ?? "");
  if (values.every(Boolean)) return values;
  if (values.some(Boolean)) throw new Error(`Lengkapi semua secret berikut: ${names.join(", ")}.`);
  return null;
}

async function linux() {
  for (const arch of ["x64", "arm64"]) {
    copy(need(`lokalcbt-linux-${arch}`), join(stage, "lokalcbt"), true);
    for (const name of ["install.sh", "uninstall.sh", "lokalcbt.service"])
      copy(join(inputs, name), join(stage, name), name.endsWith(".sh"));
    await run([
      "tar",
      "-czf",
      join(output, `lokalcbt-linux-${arch}.tar.gz`),
      "-C",
      stage,
      "lokalcbt",
      "install.sh",
      "uninstall.sh",
      "lokalcbt.service",
    ]);
  }
}

function findSignTool() {
  if (env.WINDOWS_SIGNTOOL) return env.WINDOWS_SIGNTOOL;
  const kit = join(env["ProgramFiles(x86)"] ?? "C:/Program Files (x86)", "Windows Kits/10/bin");
  if (existsSync(kit))
    for (const name of readdirSync(kit).sort().reverse()) {
      const path = join(kit, name, "x64", "signtool.exe");
      if (existsSync(path)) return path;
    }
  return "signtool";
}

async function windows() {
  const binary = join(stage, "lokalcbt.exe");
  copy(need("lokalcbt-windows-x64.exe"), binary);
  const cert = secretValues(["WINDOWS_CERT_BASE64", "WINDOWS_CERT_PASSWORD"]);
  async function sign(path: string) {
    if (!cert) return;
    const pfx = join(stage, "certificate.pfx");
    if (!existsSync(pfx)) writeFileSync(pfx, Buffer.from(cert[0] ?? "", "base64"), { mode: 0o600 });
    await run([
      findSignTool(),
      "sign",
      "/f",
      pfx,
      "/p",
      cert[1] ?? "",
      "/fd",
      "SHA256",
      "/tr",
      "http://timestamp.digicert.com",
      "/td",
      "SHA256",
      path,
    ]);
  }
  await sign(binary);
  const inno =
    env.INNO_SETUP ??
    join(env["ProgramFiles(x86)"] ?? "C:/Program Files (x86)", "Inno Setup 6/ISCC.exe");
  await run([
    inno,
    `/DAppVersion=${version}`,
    `/DBinaryPath=${binary}`,
    `/O${output}`,
    join(inputs, "lokalcbt.iss"),
  ]);
  await sign(join(output, `LokalCBT-Setup-${version}.exe`));
  writeFileSync(
    join(stage, "README.txt"),
    "LokalCBT portabel\r\n\r\n1. Ekstrak ZIP ke folder yang dapat ditulis, termasuk flashdisk.\r\n2. Buka lokalcbt.exe. Jika Windows SmartScreen muncul, periksa sumber file lalu pilih More info > Run anyway.\r\n3. Gunakan browser untuk setup. Folder data berada di samping lokalcbt.exe.\r\n4. Tutup LokalCBT sebelum melepas flashdisk.\r\n",
  );
  await run([
    "tar.exe",
    "-a",
    "-cf",
    join(output, "lokalcbt-windows-x64.zip"),
    "-C",
    stage,
    "lokalcbt.exe",
    "README.txt",
  ]);
}

async function macos() {
  const cert = secretValues([
    "APPLE_CERT_BASE64",
    "APPLE_CERT_PASSWORD",
    "APPLE_SIGN_IDENTITY",
    "APPLE_ID",
    "APPLE_APP_PASSWORD",
    "APPLE_TEAM_ID",
  ]);
  const keychain = join(stage, "release.keychain-db");
  let keychainCreated = false;
  try {
    if (cert) {
      const p12 = join(stage, "certificate.p12");
      const password = crypto.randomUUID();
      writeFileSync(p12, Buffer.from(cert[0] ?? "", "base64"), { mode: 0o600 });
      await run(["security", "create-keychain", "-p", password, keychain]);
      keychainCreated = true;
      await run(["security", "unlock-keychain", "-p", password, keychain]);
      await run([
        "security",
        "import",
        p12,
        "-k",
        keychain,
        "-P",
        cert[1] ?? "",
        "-T",
        "/usr/bin/codesign",
      ]);
      await run([
        "security",
        "set-key-partition-list",
        "-S",
        "apple-tool:,apple:",
        "-s",
        "-k",
        password,
        keychain,
      ]);
    }
    for (const arch of ["arm64", "x64"]) {
      const bundle = join(stage, "bundle", "LokalCBT.app");
      const mac = join(bundle, "Contents", "MacOS");
      mkdirSync(mac, { recursive: true });
      copy(need(`lokalcbt-darwin-${arch}`), join(mac, "lokalcbt"), true);
      copy(join(inputs, "launch-macos.sh"), join(mac, "launch"), true);
      writeFileSync(
        join(bundle, "Contents", "Info.plist"),
        `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>launch</string>
<key>CFBundleIdentifier</key><string>id.lokalcbt.app</string>
<key>CFBundleName</key><string>LokalCBT</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>CFBundleVersion</key><string>${version}</string>
<key>LSUIElement</key><true/>
</dict></plist>
`,
      );
      const dmg = join(output, `LokalCBT-${version}-${arch}.dmg`);
      if (cert) {
        const sign = (item: string, flags: string[] = []) =>
          run([
            "codesign",
            "--force",
            "--timestamp",
            "--options",
            "runtime",
            ...flags,
            "--keychain",
            keychain,
            "--sign",
            cert[2] ?? "",
            item,
          ]);
        await sign(join(mac, "lokalcbt"), ["--preserve-metadata=entitlements"]);
        await sign(bundle);
      }
      await run([
        "hdiutil",
        "create",
        "-ov",
        "-size",
        // hdiutil's auto size can come up short for the x64 binary ("No space left on device")
        `${Math.ceil(statSync(join(mac, "lokalcbt")).size / 1048576) + 100}m`,
        "-volname",
        "LokalCBT",
        "-srcfolder",
        bundle,
        "-format",
        "UDZO",
        dmg,
      ]);
      if (cert) {
        await run([
          "codesign",
          "--force",
          "--timestamp",
          "--keychain",
          keychain,
          "--sign",
          cert[2] ?? "",
          dmg,
        ]);
        await run([
          "xcrun",
          "notarytool",
          "submit",
          dmg,
          "--wait",
          "--apple-id",
          cert[3] ?? "",
          "--password",
          cert[4] ?? "",
          "--team-id",
          cert[5] ?? "",
        ]);
        await run(["xcrun", "stapler", "staple", dmg]);
      }
      rmSync(bundle, { recursive: true });
    }
  } finally {
    if (keychainCreated) await run(["security", "delete-keychain", keychain]);
  }
}

try {
  mkdirSync(output, { recursive: true });
  if (process.platform === "linux") await linux();
  else if (process.platform === "win32") await windows();
  else if (process.platform === "darwin") await macos();
  else throw new Error(`Platform belum didukung: ${process.platform}`);
  await checksums(output);
  console.log(`Paket LokalCBT tersedia di ${output}.`);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
