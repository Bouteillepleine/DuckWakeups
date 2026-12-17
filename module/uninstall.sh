for m in binder_lat binder_frozen wake_mon; do
	grep -q "^$m " /proc/modules && rmmod "$m"
done
