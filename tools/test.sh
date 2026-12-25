#!/usr/bin/env bash
# Every node check, each file on its own and side by side; prints failures, then one line. Usage: bash tools/test.sh [word in file name]
cd "$(dirname "$0")/.." || exit 1
ls tests/*"$1"*.test.js | xargs -P 12 -I{} sh -c 'o=$(node --test --test-reporter=tap "$1" 2>&1); echo "$o" | grep -E "^not ok|^    not ok" -A9 | sed "s|^|$1: |"; echo "$o" | sed -n "s/^# \(pass\|fail\) /@\1 /p"' _ {} \
  | awk '/^@pass/{p+=$2;next} /^@fail/{f+=$2;next} {print} END{print p+0 " pass, " f+0 " fail"; exit f>0}'
