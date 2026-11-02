#!/bin/bash
set -euo pipefail
filtered=()
while (($#)); do
  case "$1" in
    -j|--jobs) shift; (($#)) && shift ;;
    -j*|--jobs=*) shift ;;
    *) filtered+=("$1"); shift ;;
  esac
done
exec "$(dirname "$0")/ninja.real" "${filtered[@]}" -j1
