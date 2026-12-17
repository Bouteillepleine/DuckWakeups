#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
stage=out/pkg
rm -rf "$stage" && cp -r module "$stage"
if [ -n "${VERSION:-}" ]; then
	IFS=. read -r a b c <<< "${VERSION#v}"
	code=$(( ${a:-0} * 10000 + ${b:-0} * 100 + ${c:-0} ))
	sed -i "s/^version=.*/version=$VERSION/; s/^versionCode=.*/versionCode=$code/" "$stage/module.prop"
fi
ver=$(sed -n 's/^version=//p' "$stage/module.prop")
code=$(sed -n 's/^versionCode=//p' "$stage/module.prop")
for d in out/android*-*; do
	ls "$d"/*.ko >/dev/null 2>&1 || continue
	mkdir -p "$stage/ko/${d##*/}"
	cp "$d"/*.ko "$stage/ko/${d##*/}/"
done
zip="out/DuckWakeups-$ver.zip"
rm -f "$zip"
(cd "$stage" && zip -qr9 "../${zip##out/}" .)
repo=${REPO:-Bouteillepleine/DuckWakeups}
cat > out/update.json <<EOF
{
  "version": "$ver",
  "versionCode": $code,
  "zipUrl": "https://github.com/$repo/releases/download/$ver/${zip##out/}",
  "changelog": "https://github.com/$repo/releases/download/$ver/changelog.md"
}
EOF
echo "$zip"
