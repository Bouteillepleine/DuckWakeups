MODDIR=${0%/*}
l=$(getprop persist.sys.locale)
[ -n "$l" ] || l=$(getprop ro.product.locale)
case "$l" in zh*) zh=1 ;; *) zh=0 ;; esac
if [ ! -e /proc/wake_mon ]; then
	[ $zh = 1 ] && echo "唤醒监测未运行。打开 WebUI 即可开启并开始会话。" || echo "Wakeup monitor is off. Open the WebUI to switch it on and start a session."
	exit 0
fi
awk -v zh=$zh '
function T(en, cn) { return zh ? cn : en }
NR == 1 { boot = $2; awake = $4; exits = $6; next }
/^T / { t[$4] = $2 }
/^I / { i[$4] = $2 }
END {
	if (boot < 60) { print T("Session is under a minute old, check back later.", "会话不足一分钟，请稍后再看。"); exit }
	printf T("Session: %dh %02dm\n", "会话时长：%d小时%02d分\n"), boot / 3600, (boot % 3600) / 60
	printf T("Deep sleep: %.0f%%\n", "深度睡眠：%.0f%%\n"), 100 * (boot - awake) / boot
	printf T("CPU wakeups: %.0f per minute\n\n", "CPU 唤醒：每分钟 %.0f 次\n\n"), exits * 60 / boot
	print T("Top processes waking the CPU (per minute):", "唤醒 CPU 最多的进程（每分钟）：")
	n = 0
	while (n < 5) {
		best = ""; max = 0
		for (k in t) if (t[k] > max) { max = t[k]; best = k }
		if (best == "") break
		printf "  %-16s %.1f\n", best, max * 60 / boot
		delete t[best]; n++
	}
	print "\n" T("Top wake sources (per minute):", "主要唤醒来源（每分钟）：")
	n = 0
	while (n < 3) {
		best = ""; max = 0
		for (k in i) if (i[k] > max) { max = i[k]; best = k }
		if (best == "") break
		printf "  %-16s %.1f\n", best, max * 60 / boot
		delete i[best]; n++
	}
}' /proc/wake_mon
