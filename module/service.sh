MODDIR=${0%/*}
until [ "$(getprop sys.boot_completed)" = 1 ]; do sleep 2; done
rm -f "$MODDIR/.boot_pending"
setsid sh "$MODDIR/wakeups.sh" helper </dev/null >/dev/null 2>&1 &
sleep 2
sh "$MODDIR/wakeups.sh" describe
