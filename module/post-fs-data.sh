MODDIR=${0%/*}
ls "$MODDIR"/boot_* >/dev/null 2>&1 || exit 0
if [ -f "$MODDIR/.boot_pending" ]; then
	rm -f "$MODDIR"/boot_* "$MODDIR/.boot_pending"
	touch "$MODDIR/.guard_tripped"
	exit 0
fi
touch "$MODDIR/.boot_pending"
for f in "$MODDIR"/boot_*; do
	sh "$MODDIR/wakeups.sh" load "${f##*/boot_}"
done
sh "$MODDIR/wakeups.sh" reset
