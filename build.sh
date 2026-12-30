#!/bin/sh
# Embeds the worker runtime and builds `bloody-vitest`.
set -eu
cd "$(dirname "$0")"
blood run bvitest.embed.main
blood check
blood build bvitest.main -o ./bloody-vitest
