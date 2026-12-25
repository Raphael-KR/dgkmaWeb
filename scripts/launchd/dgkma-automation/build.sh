#!/bin/sh
set -eu
umask 077
src=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
project=$(CDPATH= cd -- "$src/../../.." && pwd -P)
build="$project/local-backups/dgkma-automation-build"
mkdir -p "$build"
stage=$(mktemp -d "$build/build.XXXXXXXX")
app="$stage/동국한의동문회 자동화.app"
executable="$app/Contents/MacOS/DGKMAAutomation"
workflow="$app/Contents/Resources/workflow"
assets=".agents/skills/dgkma-welcome-member/assets"
ledger=".agents/skills/dgkma-bank-ledger/scripts"
mkdir -p "$app/Contents/MacOS" "$workflow/scripts/lib" "$workflow/$assets" "$workflow/$ledger"

cp "$src/Info.plist" "$app/Contents/Info.plist"
install -m 0755 "$project/../Extensions/kakao/scripts/accounting-kakaocli" "$workflow/scripts/accounting-kakaocli"
for script in dgkma-automation-daily.mjs ibk-daily-ledger.mjs general-ledger-review.mjs prior-dues-deposits.mjs rights-member-onboarding.mjs; do
    cp "$project/scripts/$script" "$workflow/scripts/"
done
for module in automation-codex accounting-posting accounting-report-activity accounting-report-native accounting-report-desktop accounting-core dues-year-config rights-remote rights-kakao rights-onboarding-files rights-onboarding-daily rights-onboarding-pending rights-onboarding-plan rights-onboarding-run rights-onboarding-direct ledger-review-notion ledger-classification ledger-evidence; do
    cp "$project/scripts/lib/$module.mjs" "$workflow/scripts/lib/"
done
cp "$project/scripts/lib/ibk-worker-report.schema.json" "$workflow/scripts/lib/"
cp "$project/$assets/kakao-invite.txt" "$project/$assets/kakao-welcome.txt" "$workflow/$assets/"
cp "$project/$ledger/ibk-transactions.mjs" "$project/$ledger/compare-ibk.mjs" "$workflow/$ledger/"

/usr/bin/xcrun swiftc -O -target "$(uname -m)-apple-macosx14.0" \
    -module-cache-path "$build/module-cache" "$project/scripts/lib/AccountingCore.swift" -o "$workflow/scripts/lib/AccountingCore"
/usr/bin/codesign --force --sign - --options runtime --timestamp=none "$workflow/scripts/lib/AccountingCore"
/usr/bin/xcrun swiftc -O -target "$(uname -m)-apple-macosx14.0" \
    -module-cache-path "$build/module-cache" "$src/main.swift" -o "$executable"
/usr/bin/codesign --force --sign - --options runtime --timestamp=none "$app"
/usr/bin/codesign --verify --strict "$app"
printf '%s\n' "$app"
