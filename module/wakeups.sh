#!/system/bin/sh
MODDIR=${0%/*}
MODS="wake_mon binder_frozen binder_lat"
FIFO="$MODDIR/.ctl"

kmis() {
	rel=$(uname -r)
	exact=$(echo "$rel" | sed -n 's/^\([0-9]*\.[0-9]*\)\.[0-9]*-\(android[0-9]*\)-.*/\2-\1/p')
	[ -n "$exact" ] && [ -d "$MODDIR/ko/$exact" ] && { echo "$exact"; return; }
	ver=$(echo "$rel" | sed -n 's/^\([0-9]*\.[0-9]*\).*/\1/p')
	for d in "$MODDIR"/ko/*-"$ver"; do
		[ -d "$d" ] && echo "${d##*/}"
	done
}

loaded() { grep -q "^$1 " /proc/modules; }

valid() {
	for m in $MODS; do [ "$m" = "$1" ] && return 0; done
	echo "unknown monitor: $1" >&2
	return 1
}

do_load() {
	loaded "$1" && return 0
	err=
	for k in $(kmis); do
		ko="$MODDIR/ko/$k/$1.ko"
		[ -f "$ko" ] || continue
		if out=$(insmod "$ko" 2>&1); then
			echo "$k" > "$MODDIR/.kmi"
			return 0
		fi
		err="$out"
	done
	echo "${err:-no build of $1 for kernel $(uname -r)}" >&2
	return 1
}

do_unload() {
	loaded "$1" || return 0
	rmmod "$1"
}

filtered() {
	[ "$(sed -n 's/^Seccomp:[[:space:]]*//p' /proc/self/status)" != 0 ]
}

helper_alive() {
	p=$(cat "$MODDIR/.helper" 2>/dev/null)
	[ -n "$p" ] && [ -p "$FIFO" ] && grep -q "wakeups.sh" "/proc/$p/cmdline" 2>/dev/null
}

helper() {
	rm -f "$FIFO"
	mkfifo -m 600 "$FIFO" || exit 1
	echo $$ > "$MODDIR/.helper"
	while true; do
		read -r id op m < "$FIFO" || continue
		case "$id" in *[!0-9]*|'') continue ;; esac
		case "$op" in
			load|unload) out=$(valid "$m" 2>&1 && do_$op "$m" 2>&1); rc=$? ;;
			*) out="bad request"; rc=1 ;;
		esac
		printf '%s\n%s\n' "$rc" "$out" > "$MODDIR/.reply.$id.tmp"
		mv "$MODDIR/.reply.$id.tmp" "$MODDIR/.reply.$id"
	done
}

via_helper() {
	if ! helper_alive; then
		say "Your root manager blocks loading kernel modules from here. Reboot once after installing Duck Wakeups and try again." "Root 管理器在此处禁止加载内核模块。安装 Duck Wakeups 后请重启一次再试。" >&2
		return 1
	fi
	id=$$
	r="$MODDIR/.reply.$id"
	rm -f "$r"
	timeout 5 sh -c 'echo "$1" > "$2"' _ "$id $1 $2" "$FIFO" || { say "Helper did not answer, try again" "后台助手无响应，请重试" >&2; return 1; }
	i=0
	while [ ! -f "$r" ] && [ $i -lt 50 ]; do sleep 0.2; i=$((i + 1)); done
	[ -f "$r" ] || { say "Helper did not answer, try again" "后台助手无响应，请重试" >&2; return 1; }
	rc=$(head -1 "$r")
	msg=$(tail -n +2 "$r")
	rm -f "$r"
	[ "$rc" = 0 ] && return 0
	echo "$msg" >&2
	return 1
}

load() {
	valid "$1" || return 1
	loaded "$1" && return 0
	if filtered; then via_helper load "$1"; else do_load "$1"; fi
}

unload() {
	valid "$1" || return 1
	loaded "$1" || return 0
	if filtered; then via_helper unload "$1"; else do_unload "$1"; fi
}

batt() {
	cat /sys/class/power_supply/battery/capacity 2>/dev/null || echo -1
}

reset() {
	for m in $MODS; do
		[ -e "/proc/$m" ] && echo 1 > "/proc/$m"
	done
	echo "$(date +%s) $(cut -d' ' -f1 /proc/uptime) $(batt)" > "$MODDIR/session"
}

status() {
	ks=$(kmis)
	mods=$(cat /proc/modules)
	echo "kernel $(uname -r)"
	echo "kmi $(echo "$ks" | head -1)"
	for m in $MODS; do
		l=0; b=0; a=0
		case "$mods" in "$m "*|*"
$m "*) l=1 ;; esac
		[ -f "$MODDIR/boot_$m" ] && b=1
		for k in $ks; do [ -f "$MODDIR/ko/$k/$m.ko" ] && a=1; done
		echo "mod $m $l $b $a"
	done
	[ -f "$MODDIR/session" ] && echo "session $(cat "$MODDIR/session")"
	echo "now $(date +%s) $(cut -d' ' -f1 /proc/uptime) $(batt)"
	echo "charging $(cat /sys/class/power_supply/battery/status 2>/dev/null)"
	[ -f "$MODDIR/.guard_tripped" ] && echo "guard_tripped 1"
	return 0
}

dump() {
	for m in $MODS; do
		[ -e "/proc/$m" ] || continue
		echo "== $m"
		cat "/proc/$m"
	done
}

zh() {
	l=$(getprop persist.sys.locale)
	[ -n "$l" ] || l=$(getprop ro.product.locale)
	case "$l" in zh*) return 0 ;; esac
	return 1
}

say() { if zh; then echo "$2"; else echo "$1"; fi; }

label() {
	case "$1" in
		wake_mon) say Sleep 睡眠 ;;
		binder_lat) say Response 响应 ;;
		binder_frozen) say Frozen 冻结 ;;
	esac
}

describe() {
	on= boot= sep=$(say ", " "、")
	for m in $MODS; do
		loaded "$m" && on="${on:+$on$sep}$(label "$m")"
		[ -f "$MODDIR/boot_$m" ] && boot="${boot:+$boot$sep}$(label "$m")"
	done
	if [ -z "$(kmis)" ]; then
		d=$(say "❌ Kernel not supported" "❌ 不支持此内核")
	elif [ -f "$MODDIR/.guard_tripped" ]; then
		d=$(say "⚠️ Boot start turned off, open WebUI" "⚠️ 已关闭开机启动，请打开 WebUI")
	elif ! helper_alive; then
		d=$(say "⚠️ Reboot to finish install" "⚠️ 重启以完成安装")
	elif [ -n "$on" ]; then
		d=$(say "✅ On: $on" "✅ 运行中：$on")
		if [ -f "$MODDIR/session" ]; then
			read -r e0 up b0 < "$MODDIR/session"
			start=$(awk -v n="$(date +%s)" -v u="$(cut -d' ' -f1 /proc/uptime)" -v s="$up" 'BEGIN { printf "%d", n - (u - s) }')
			hm=$(date -d "@$start" +%H:%M)
			d="$d · $(say "since $hm" "$hm 开始")"
		fi
	else
		d=$(say "⚪ Idle · open WebUI to start" "⚪ 空闲 · 打开 WebUI 开始")
	fi
	[ -n "$boot" ] && d="$d · $(say "at boot: $boot" "开机启动：$boot")"
	prop="$MODDIR/module.prop"
	grep -qxF "description=$d" "$prop" && return 0
	awk -v d="$d" '/^description=/ { print "description=" d; next } { print }' "$prop" > "$prop.tmp" && mv "$prop.tmp" "$prop"
	return 0
}

find_manager() {
	p=$$
	while [ "$p" -gt 1 ]; do
		u=$(sed -n 's/^Uid:[[:space:]]*\([0-9]*\).*/\1/p' "/proc/$p/status" 2>/dev/null)
		c=$(tr '\0' ' ' < "/proc/$p/cmdline" 2>/dev/null | cut -d' ' -f1)
		if [ "${u:-0}" -ge 10000 ] && echo "$c" | grep -qE '^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+(:.*)?$'; then
			echo "${c%%:*}"
			return
		fi
		p=$(sed -n 's/^PPid:[[:space:]]*//p' "/proc/$p/status" 2>/dev/null)
		[ -n "$p" ] || return
	done
}

manager() {
	m=$(find_manager)
	f="$MODDIR/.manager"
	if [ -n "$m" ]; then
		[ "$m" = "$(cat "$f" 2>/dev/null)" ] || echo "$m" > "$f"
		echo "$m"
	else
		cat "$f" 2>/dev/null
	fi
}

names() {
	mgr=$(manager)
	[ -n "$mgr" ] && echo "manager $mgr"
	user=$(pm list packages -3 2>/dev/null | sed 's/^package://')
	for p in "$@"; do
		case "$p" in *[!0-9]*|'') continue ;; esac
		[ -d "/proc/$p" ] || continue
		c=$(tr '\0' ' ' < "/proc/$p/cmdline" 2>/dev/null | cut -d' ' -f1)
		if [ -z "$c" ]; then
			echo "$p kernel $(cat "/proc/$p/comm" 2>/dev/null)"
			continue
		fi
		case "$c" in
			/vendor/*|/odm/*) k=vendor ;;
			/data/adb/*|/debug_ramdisk/*|/sbin/*) k=root ;;
			/*) k=system ;;
			*.*)
				pkg=${c%%:*}
				if [ "$pkg" = "$mgr" ]; then k=manager
				elif echo "$user" | grep -qxF "$pkg"; then k=user
				else k=sysapp
				fi
				;;
			*) k=system ;;
		esac
		echo "$p $k ${c##*/}"
	done
	return 0
}

case "$1" in
	status) status ;;
	dump) dump ;;
	snapshot) status; dump ;;
	load) load "$2"; rc=$?; describe; exit $rc ;;
	unload) unload "$2"; rc=$?; describe; exit $rc ;;
	reset) reset; describe ;;
	boot)
		valid "$2" || exit 1
		if [ "$3" = on ]; then touch "$MODDIR/boot_$2"; else rm -f "$MODDIR/boot_$2"; fi
		rm -f "$MODDIR/.guard_tripped"
		describe
		;;
	names) shift; names "$@" ;;
	helper) helper_alive || helper ;;
	describe) describe ;;
	save)
		dir=/sdcard/Download
		f="$dir/duck-wakeups-$(date +%Y%m%d-%H%M%S).txt"
		mkdir -p "$dir" && base64 -d > "$f" && echo "$f"
		;;
	*) echo "usage: wakeups.sh status|dump|load M|unload M|reset|boot M on|off|names PID..|save" >&2; exit 1 ;;
esac
