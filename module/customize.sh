SKIPUNZIP=0
l=$(getprop persist.sys.locale)
[ -n "$l" ] || l=$(getprop ro.product.locale)
case "$l" in zh*) zh=1 ;; *) zh=0 ;; esac
say() { if [ $zh = 1 ]; then echo "$2"; else echo "$1"; fi; }
rel=$(uname -r)
ver=$(echo "$rel" | sed -n 's/^\([0-9]*\.[0-9]*\).*/\1/p')
ls -d "$MODPATH"/ko/*-"$ver" >/dev/null 2>&1 || abort "$(say "! kernel $rel is not supported (needs a GKI 5.10, 5.15, 6.1, 6.6, 6.12 or 6.18 kernel)" "! 不支持内核 $rel（需要 GKI 5.10、5.15、6.1、6.6、6.12 或 6.18 内核）")"
ui_print "- $(say kernel 内核) $rel"
set_perm_recursive "$MODPATH" 0 0 0755 0644
set_perm "$MODPATH/wakeups.sh" 0 0 0755
set_perm "$MODPATH/action.sh" 0 0 0755
sed -i "s/^description=.*/description=$(say "⚠️ Reboot to finish install" "⚠️ 重启以完成安装")/" "$MODPATH/module.prop"
ui_print "- $(say "Reboot, then open the WebUI to switch monitors on and start a session" "请重启，然后打开 WebUI 开启监测并开始会话")"
