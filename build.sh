#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
REL=${DDK_RELEASE:-20260828}
KMIS=${*:-android12-5.10 android13-5.10 android13-5.15 android14-5.15 android14-6.1 android15-6.6 android16-6.12 android17-6.18}
MODS="wake_mon binder_frozen binder_lat"
SKIP="android14-5.15/binder_frozen"

read -r -d '' STEP <<'EOF' || true
set -euo pipefail
make -C "$KDIR" M="$SRC" ARCH=arm64 CC=clang -j"$(nproc)" modules
ko=$SRC/$MOD.ko
llvm-strip -d "$ko"
bad=$(llvm-readelf -rW "$ko" | awk '/R_AARCH64_/{print $3}' | sort -u | grep -v -E '^R_AARCH64_(ABS(64|32|16)|PREL(64|32|16)|MOVW_|ADR_PREL_LO21|ADR_PREL_PG_HI21(_NC)?|ADD_ABS_LO12_NC|LDST(8|16|32|64|128)_ABS_LO12_NC|TSTBR14|CONDBR19|JUMP26|CALL26|LD_PREL_LO19)' || true)
[ -z "$bad" ] || { echo "reloc gate: $bad"; exit 1; }
miss=$(for s in $(llvm-nm -u "$ko" | awk '{print $2}'); do grep -q -P "\t$s\t" "$KDIR/Module.symvers" || echo "$s"; done)
[ -z "$miss" ] || { echo "symbol gate: $miss"; exit 1; }
EOF

native() { [ -n "${KDIR:-}" ] && [ -f "$KDIR/Module.symvers" ]; }

fail=0
for kmi in $KMIS; do
	out=out/$kmi
	rm -rf "$out" && mkdir -p "$out"
	for m in $MODS; do
		case " $SKIP " in *" $kmi/$m "*) echo "SKIP $kmi $m"; continue ;; esac
		b=$PWD/$out/.b
		mkdir -p "$b" && cp "$m"/* "$b/"
		if native; then
			MOD=$m SRC=$b bash -c "$STEP" > "$out/$m.log" 2>&1 || { echo "FAIL $kmi $m"; cat "$out/$m.log"; rm -rf "$b"; fail=1; continue; }
		else
			podman run --rm -e MOD="$m" -e SRC=/src -v "$b:/src:Z" "ghcr.io/ylarod/ddk-min:$kmi-$REL" \
				bash -c "$STEP" > "$out/$m.log" 2>&1 || { echo "FAIL $kmi $m"; rm -rf "$b"; fail=1; continue; }
		fi
		mv "$b/$m.ko" "$out/" && rm -rf "$b"
		echo "OK $kmi $m"
	done
done
exit $fail
