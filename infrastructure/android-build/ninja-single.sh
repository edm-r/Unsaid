#!/bin/bash
set -euo pipefail
original=("$@")
filtered=(-j1)
while (($#)); do
  case "$1" in
    # Ninja stops parsing global options at -t. Subtool arguments must remain
    # byte-for-byte intact; in particular restat/compdb do not accept -j.
    -t|-t?*|--tool|--tool=*) exec "$(dirname "$0")/ninja.real" "${original[@]}" ;;
    --) filtered+=("$@"); break ;;
    # These global options consume the following token, even if it resembles
    # a job/tool option. Preserve paths and other values without reinterpreting.
    -C|-f|-k|-l|-d|-w)
      filtered+=("$1"); shift
      if (($#)); then filtered+=("$1"); shift; fi
      ;;
    -j|--jobs)
      shift
      if (($# == 0)); then printf '%s\n' 'Ninja job option requires a value.' >&2; exit 2; fi
      shift
      ;;
    -j*|--jobs=*) shift ;;
    *) filtered+=("$1"); shift ;;
  esac
done
# Global options must precede --; otherwise -j1 becomes a target name.
exec "$(dirname "$0")/ninja.real" "${filtered[@]}"
