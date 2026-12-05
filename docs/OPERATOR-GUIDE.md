# Operator guide

Bahasa Indonesia: [Panduan operator](PANDUAN-OPERATOR.md).

## Set up the school

1. Follow the [installation steps](../README.md#installation). Enter the school name, select the correct time zone, and create the admin account. Do not share the admin password.
2. Open **Students → Import Excel** (**Siswa → Import Excel**). Download the [student template](../templates/import-siswa.xlsx), replace the example rows, upload the file, and check the preview for errors before importing. Keep the column headings unchanged.
3. Open **Teachers & Proctors** (**Guru & Pengawas**) to create staff accounts and share initial passwords privately. Set up **Rooms** (**Ruang**) and **Subjects** (**Mapel**).
4. Print participant cards from **Students** (**Siswa**). Keep the cards secure; some contain initial passwords.

## Before the exam

1. Ask the teacher to mark the exam **Ready** (**Siap**). Open **Sessions → Schedule session** (**Sesi → Jadwalkan sesi**), select the exam and class, check the time zone, choose a room, and save.
2. On **System** (**Sistem**), print the QR code and student address. If there is more than one IP address, choose one reachable from the school network. Test the exam page on a student device.
3. In **Settings** (**Pengaturan**), review the default token rotation, multi-device policy, student passwords, event thresholds, and media limits. The default rotation applies to new sessions. Change the User-Agent setting only if the school requires a specific browser; it does not replace proctoring.
4. Create a ZIP backup before an important exam. Leave update checks off if the server has no internet access. When enabled, the feature only displays a notice and does not install anything.

![System page with QR code, server information, and backups](screenshots/sistem-operator.png)

## Back up and restore

1. In **System** (**Sistem**), create a backup (**Buat cadangan sekarang**) and download the ZIP with media (**Unduh ZIP + media**). Keep the ZIP on a separate device and restrict access to it. Backup names use UTC.
2. The server keeps the 48 newest backups. Backups contain sensitive data; do not post ZIPs in public groups. The interface limits each backup to 256 MB.
3. Restore only when no exams are in progress. Select a ZIP (database and media), or a DB file if matching media is still available. Type `RESTORE` and confirm. If a session is open, a warning shows the number of active participants and asks for additional confirmation. Do not continue if participants are still working.
4. Wait for the page to reload automatically. If you started the server manually, reopen LokalCBT and reload the browser page. Check classes, question banks, and media. If restore fails, check free disk space and logs and use a backup compatible with your app version.

## Troubleshoot common problems

1. **Students cannot connect:** Use the same Wi-Fi network. Check whether the hotspot isolates devices, whether the shared IP address is correct, and whether the private-network firewall allows the app.
2. **Port changed:** Check the terminal or **System** (**Sistem**). Restart to apply port changes in **Settings** (**Pengaturan**). A launch argument or `PORT` takes precedence.
3. **Logs and capacity:** Check **System** (**Sistem**) for disk space and RAM. Logs are in `logs/` inside the data directory (up to five files). On Linux with systemd, also run `journalctl -u lokalcbt -n 50`.
4. **Offline practice:** Run the binary with `--demo --data-dir folder-demo` using an empty demo directory. Sign in as `admin` with the documented demo password `admin12345` and change it when prompted. Do not use the demo directory for real exams.
