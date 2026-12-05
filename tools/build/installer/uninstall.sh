#!/bin/sh
set -eu

if [ "$(id -u)" -ne 0 ]; then
  echo "Jalankan dengan sudo ./uninstall.sh" >&2
  exit 1
fi

if [ -f /etc/systemd/system/lokalcbt.service ]; then
  systemctl disable --now lokalcbt.service
  rm /etc/systemd/system/lokalcbt.service
  systemctl daemon-reload
fi
rm -f /opt/lokalcbt/lokalcbt
echo "Program dihapus; data dan akun layanan dipertahankan di /var/lib/lokalcbt."
