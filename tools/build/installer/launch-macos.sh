#!/bin/sh
set -eu

dir=$(CDPATH="" cd -- "$(dirname -- "$0")" && pwd)
data="$HOME/Library/Application Support/LokalCBT"
mkdir -p "$data"
cd "$data"
while :; do
  result=0
  "$dir/lokalcbt" --data-dir "$data" || result=$?
  [ "$result" -eq 75 ] || exit "$result"
done
