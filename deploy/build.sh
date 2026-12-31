#!/usr/bin/env bash
# Build the files to install, from the current commit: build/release/<commit>/. No sudo.
# Usage: bash deploy/build.sh   (after `make install`)
source "$(dirname "$0")/lib.sh"
cd "$REPO"

[ -z "$(git status --porcelain -- backend frontend deploy)" ] || die "commit the changes first"
release=$(release_dir)
if [ -d "$release" ]; then
  say "already built: $release"
  exit 0
fi

mkdir -p "$REPO/build/release"
work=$(mktemp -d "$REPO/build/release/.work-XXXXXX")
trap 'rm -rf "$work"' EXIT # also when it is cut
mkdir -p "$work/release/lib"

step "Programs: no package but Python itself"
git archive HEAD:backend/src | tar -x -C "$work/release/lib"
git archive HEAD:deploy collect.sh passkey.sh site.env units | tar -x -C "$work/release"
# Compiled once here: a pass of a collector lasts 50 ms, and must not compile nor compare dates.
/usr/bin/python3 -m compileall -q --invalidation-mode unchecked-hash \
  -s "$work/release/lib" -p "$ROOT/current/lib" "$work/release/lib"

step "Web page"
cd "$REPO/frontend"
npm run --silent build -- --outDir "$work/release/web" --emptyOutDir
# Compressed once, as much as possible: the site sends these files as they are.
node --input-type=module - "$work/release/web/assets" <<'JS'
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
const folder = process.argv[2];
for (const name of readdirSync(folder).filter((name) => /\.(js|css|wasm)$/.test(name))) {
  const data = readFileSync(`${folder}/${name}`);
  const params = { [constants.BROTLI_PARAM_SIZE_HINT]: data.length };
  writeFileSync(`${folder}/${name}.br`, brotliCompressSync(data, { params }));
  writeFileSync(`${folder}/${name}.gz`, gzipSync(data, { level: 9 }));
}
JS

mv "$work/release" "$release"
for old in $(older_builds "$REPO/build/release" "$(basename "$release")"); do
  rm -rf "$REPO/build/release/$old"
  say "  older build removed: $old"
done
say "built: $release ($(du -sh "$release" | cut -f1))"
