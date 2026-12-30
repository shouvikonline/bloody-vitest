#!/bin/sh
# Installs Bloody Vitest: fetches the program for this system, checks it and puts it in ~/.local/bin.
#
#   install.sh [--prefix DIR] [--version X.Y.Z] [--from DIR]
#   install.sh uninstall [--prefix DIR]
#
# --from takes a release's files from a folder instead of GitHub.
set -eu
repo=shouvikonline/bloody-vitest
usage() { echo 'usage: install.sh [uninstall] [--prefix DIR] [--version X.Y.Z] [--from DIR]' >&2; exit 2; }
stop() { echo "$1" >&2; exit 1; }
if test "$(id -u)" = 0; then prefix=/usr/local; else prefix=${HOME:-}/.local; fi
action=install version= from=
while test $# -gt 0; do
  case $1 in
    uninstall) action=uninstall ;;
    --prefix|--version|--from)
      test $# -ge 2 || usage
      case $1 in --prefix) prefix=$2 ;; --version) version=${2#v} ;; --from) from=$2 ;; esac
      shift ;;
    *) usage ;;
  esac
  shift
done
case $prefix in /*) ;; *) prefix=$PWD/$prefix ;; esac
program=$prefix/bin/bloody-vitest

if test $action = uninstall; then
  rm -f "$program"
  echo "Removed $program. Its cache is in ${XDG_CACHE_HOME:-$HOME/.cache}/bloody-vitest and can be deleted too."
  exit
fi

no() { stop "Bloody Vitest has no program for this machine: $1."; }
case "$(uname -s) $(uname -m)" in
  'Darwin arm64') system=macos-arm64 ;;
  'Darwin x86_64') system=macos-x64 ;;
  'Linux aarch64'|'Linux arm64') system=linux-arm64 ;;
  'Linux x86_64') system=linux-x64 ;;
  *) no "there are ones for macOS and Linux on Arm64 and x86-64, and this is $(uname -sm). On Windows, use WSL" ;;
esac
case $system in
  macos-*) test "$(sw_vers -productVersion | cut -d. -f1)" -ge 15 || no "it needs macOS 15 or later" ;;
  linux-*)
    glibc=$(getconf GNU_LIBC_VERSION 2>/dev/null | sed 's/glibc //') || :
    test -n "$glibc" || no 'it needs glibc, which Alpine for one does not have'
    test "$(printf '%s\n2.28\n' "$glibc" | sort -V | head -1)" = 2.28 || no "it needs glibc 2.28 or later, and this is $glibc" ;;
esac
case $system in
  linux-x64) grep -qw avx2 /proc/cpuinfo || no 'the processor has no AVX2' ;;
  linux-arm64) grep -qw asimddp /proc/cpuinfo || no 'the processor has no dot-product instructions (Armv8.2)' ;;
esac

work=$(mktemp -d "${TMPDIR:-/tmp}/bloody-vitest.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
file=bloody-vitest-$system.gz
if test -n "$from"; then
  cp "$from/$file" "$from/SHA256SUMS" "$work/"
else
  command -v curl >/dev/null || stop 'This needs curl.'
  if test -n "$version"; then at=download/v$version; else at=latest/download; fi
  for name in SHA256SUMS "$file"; do
    curl -fsSL --proto '=https' --proto-redir '=https' --retry 2 --max-time 300 -o "$work/$name" \
      "https://github.com/$repo/releases/$at/$name" || stop "Can't download $name from https://github.com/$repo/releases."
  done
fi
if command -v sha256sum >/dev/null; then sum=sha256sum; else sum='shasum -a 256'; fi
(cd "$work" && grep " $file\$" SHA256SUMS >sum && $sum -c sum >/dev/null 2>&1) || stop "$file doesn't match its checksum. Nothing was installed."

mkdir -p "$prefix/bin"
gunzip -c "$work/$file" >"$program.new"
chmod 755 "$program.new"
"$program.new" --version >/dev/null || { rm -f "$program.new"; stop "The program doesn't start on this machine."; }
mv -f "$program.new" "$program"
echo "Installed $("$program" --version): $program"

case ":$PATH:" in
  *":$prefix/bin:"*) ;;
  *) printf 'To find it, add this line to your shell profile:\n  export PATH="%s:$PATH"\n' "$prefix/bin" ;;
esac
if ! node -e 'const [a, b] = process.versions.node.split("."); process.exit(a > 24 || (a == 24 && b >= 12) ? 0 : 1)' 2>/dev/null; then
  echo "It needs Node 24.12 or later, and $(node --version 2>/dev/null | sed 's/^/this machine has /' | grep . || echo 'there is none on the PATH')."
fi
