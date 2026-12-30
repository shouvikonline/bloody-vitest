#!/bin/sh
# Builds the programs of a release that this system can make: packaging/build.sh DIR
# A Mac makes both Mac programs. Linux makes its own, and should be AlmaLinux 8: a program needs at least
# the glibc it was linked with, and Node 24 runs from 2.28 on.
set -eu
out=${1:?a folder for the programs}
mkdir -p "$out"
out=$(cd "$out" && pwd)
cd "$(dirname "$0")/.."
blood run bvitest.embed.main
case "$(uname -s) $(uname -m)" in
  Darwin*) systems='macos-arm64 macos-x64' ;;
  'Linux x86_64') systems=linux-x64 ;;
  'Linux aarch64') systems=linux-arm64 ;;
  *) echo "Can't build a release on $(uname -sm)." >&2; exit 1 ;;
esac
for system in $systems; do
  blood build bvitest.main --target $system -o "$out/bloody-vitest-$system"
  case $system in linux-*)
    needs=$(objdump -T "$out/bloody-vitest-$system" | grep -o 'GLIBC_[0-9.]*' | sort -uV | tail -1 | sed 's/GLIBC_//')
    test "$(printf '%s\n2.28\n' "$needs" | sort -V | tail -1)" = 2.28 || { echo "This program needs glibc $needs. Build it on AlmaLinux 8." >&2; exit 1; } ;;
  esac
done
# The programs contain Blood's standard library, so a release passes its terms on.
blood=$(dirname "$(readlink -f "$(command -v blood)")")
for file in LICENSE THIRD-PARTY-NOTICES.md UNICODE-LICENSE.txt; do
  printf '\n\n======== Blood: %s ========\n\n' "$file"
  cat "$blood/$file"
done >"$out/blood-notices.txt"
