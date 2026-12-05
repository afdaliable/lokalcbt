#!/bin/sh
set -eu

if [ "$(id -u)" -ne 0 ]; then
  echo "Jalankan dengan sudo ./install.sh" >&2
  exit 1
fi

cd "$(dirname "$0")"
getent passwd lokalcbt >/dev/null || useradd --system --user-group --home-dir /var/lib/lokalcbt --shell /usr/sbin/nologin lokalcbt
install -d -m 0755 /opt/lokalcbt
install -d -m 0700 -o lokalcbt -g lokalcbt /var/lib/lokalcbt
install -m 0755 lokalcbt /opt/lokalcbt/lokalcbt
install -m 0644 lokalcbt.service /etc/systemd/system/lokalcbt.service
systemctl daemon-reload
systemctl enable lokalcbt.service
systemctl restart lokalcbt.service
echo "LokalCBT berjalan. Lihat alamat dengan: journalctl -u lokalcbt -n 40"
