// SPDX-License-Identifier: GPL-2.0
#include <linux/module.h>
#include <linux/proc_fs.h>
#include <linux/seq_file.h>
#include <linux/spinlock.h>
#include <linux/ktime.h>
#include <linux/sched.h>
#include <linux/hash.h>
#include <linux/log2.h>
#include <linux/tracepoint.h>
#include <uapi/linux/android/binder.h>
#include <trace/hooks/binder.h>

#define SLOT_BITS	10
#define FLAG_BITS	8
#define NBUCKET		24
#define NOUT		32

enum { K_SYNC, K_ONEWAY, K_REPLY, K_MAX };
static const char *const kname[K_MAX] = { "sync", "oneway", "reply" };

static unsigned int thresh_ms = 20;
module_param(thresh_ms, uint, 0644);

#define F_REPLY	0x80000000u

struct slot { const void *t; u64 ts; pid_t from; char from_comm[TASK_COMM_LEN]; u8 kind; };
struct fslot { const void *task; u32 flags; };
struct outlier {
	u64 ns;
	pid_t from, to;
	char from_comm[TASK_COMM_LEN], to_comm[TASK_COMM_LEN];
	u8 kind;
};

static struct slot slots[1 << SLOT_BITS];
static struct fslot fslots[1 << FLAG_BITS];
static struct outlier outs[NOUT];
static unsigned int out_pos;
static u64 hist[K_MAX][NBUCKET];
static u64 lost;
static DEFINE_SPINLOCK(lock);

static unsigned int bucket(u64 us)
{
	return us ? min_t(unsigned int, ilog2(us) + 1, NBUCKET - 1) : 0;
}

static void on_trans(void *data, struct binder_proc *target_proc, struct binder_proc *proc,
		     struct binder_thread *thread, struct binder_transaction_data *tr)
{
	struct fslot *f = &fslots[hash_ptr(current, FLAG_BITS)];

	spin_lock(&lock);
	f->task = current;
	f->flags = tr ? tr->flags & ~F_REPLY : 0;
	spin_unlock(&lock);
}

static void on_init(void *data, struct binder_transaction *t)
{
	struct slot *s = &slots[hash_ptr(t, SLOT_BITS)];
	struct fslot *f = &fslots[hash_ptr(current, FLAG_BITS)];

	spin_lock(&lock);
	if (s->t)
		lost++;
	s->t = t;
	s->ts = ktime_get_ns();
	s->from = current->tgid;
	memcpy(s->from_comm, current->group_leader->comm, TASK_COMM_LEN);
	s->kind = K_SYNC;
	if (f->task == current)
		s->kind = (f->flags & F_REPLY) ? K_REPLY : (f->flags & TF_ONE_WAY) ? K_ONEWAY : K_SYNC;
	f->task = NULL;
	spin_unlock(&lock);
}

static void account(struct binder_transaction *t, int k)
{
	struct slot *s = &slots[hash_ptr(t, SLOT_BITS)];
	struct outlier *o;
	u64 ns;

	spin_lock(&lock);
	if (s->t != t) {
		spin_unlock(&lock);
		return;
	}
	if (k < 0)
		k = s->kind;
	else if (k == K_SYNC && s->kind == K_ONEWAY)
		k = K_ONEWAY;
	ns = ktime_get_ns() - s->ts;
	s->t = NULL;
	hist[k][bucket(ns / NSEC_PER_USEC)]++;
	if (ns >= (u64)READ_ONCE(thresh_ms) * NSEC_PER_MSEC) {
		o = &outs[out_pos++ % NOUT];
		o->ns = ns;
		o->from = s->from;
		o->to = current->tgid;
		o->kind = k;
		memcpy(o->from_comm, s->from_comm, TASK_COMM_LEN);
		memcpy(o->to_comm, current->group_leader->comm, TASK_COMM_LEN);
	}
	spin_unlock(&lock);
}

#ifdef KMON_RX_HOOK
static void on_received(void *data, struct binder_transaction *t,
			struct binder_proc *proc, struct binder_thread *thread,
			uint32_t cmd)
{
	if (cmd == BR_REPLY)
		account(t, K_REPLY);
	else if (cmd == BR_TRANSACTION || cmd == BR_TRANSACTION_SEC_CTX)
		account(t, K_SYNC);
}

static int register_rx(void)
{
	return register_trace_android_vh_binder_transaction_received(on_received, NULL);
}

static void unregister_rx(void)
{
	unregister_trace_android_vh_binder_transaction_received(on_received, NULL);
}
#else
extern struct tracepoint __tracepoint_binder_transaction_received;

static void on_reply(void *data, struct binder_proc *target_proc, struct binder_proc *proc,
		     struct binder_thread *thread, struct binder_transaction_data *tr)
{
	struct fslot *f = &fslots[hash_ptr(current, FLAG_BITS)];

	spin_lock(&lock);
	f->task = current;
	f->flags = F_REPLY;
	spin_unlock(&lock);
}

static void on_rx(void *data, struct binder_transaction *t)
{
	account(t, -1);
}

static int register_rx(void)
{
	int ret = register_trace_android_vh_binder_reply(on_reply, NULL);

	if (!ret)
		ret = tracepoint_probe_register(&__tracepoint_binder_transaction_received,
						(void *)on_rx, NULL);
	return ret;
}

static void unregister_rx(void)
{
	tracepoint_probe_unregister(&__tracepoint_binder_transaction_received, (void *)on_rx, NULL);
	unregister_trace_android_vh_binder_reply(on_reply, NULL);
}
#endif

static int show(struct seq_file *m, void *v)
{
	unsigned int i, n;

	spin_lock(&lock);
	seq_printf(m, "thresh_ms %u lost %llu\n", thresh_ms, lost);
	seq_puts(m, "# <us\tsync\toneway\treply\n");
	for (i = 0; i < NBUCKET; i++)
		if (hist[K_SYNC][i] || hist[K_ONEWAY][i] || hist[K_REPLY][i])
			seq_printf(m, "%llu\t%llu\t%llu\t%llu\n", i ? 1ULL << i : 1ULL,
				   hist[K_SYNC][i], hist[K_ONEWAY][i], hist[K_REPLY][i]);
	seq_puts(m, "# outliers: ms kind from_tgid from_comm -> to_tgid to_comm\n");
	n = min_t(unsigned int, out_pos, NOUT);
	for (i = 0; i < n; i++) {
		struct outlier *o = &outs[(out_pos - n + i) % NOUT];

		seq_printf(m, "%llu.%03llu %s %d %s -> %d %s\n",
			   o->ns / NSEC_PER_MSEC, (o->ns / NSEC_PER_USEC) % 1000, kname[o->kind],
			   o->from, o->from_comm, o->to, o->to_comm);
	}
	spin_unlock(&lock);
	return 0;
}

static ssize_t reset(struct file *f, const char __user *buf, size_t len, loff_t *off)
{
	spin_lock(&lock);
	memset(hist, 0, sizeof(hist));
	memset(outs, 0, sizeof(outs));
	out_pos = 0;
	lost = 0;
	spin_unlock(&lock);
	return len;
}

static int open(struct inode *inode, struct file *file)
{
	return single_open(file, show, NULL);
}

static const struct proc_ops ops = {
	.proc_open	= open,
	.proc_read	= seq_read,
	.proc_lseek	= seq_lseek,
	.proc_release	= single_release,
	.proc_write	= reset,
};

static void unregister_all(void)
{
	unregister_rx();
	unregister_trace_android_vh_binder_transaction_init(on_init, NULL);
	unregister_trace_android_vh_binder_trans(on_trans, NULL);
	tracepoint_synchronize_unregister();
}

static int __init binder_lat_init(void)
{
	int ret;

	ret = register_trace_android_vh_binder_trans(on_trans, NULL);
	if (!ret)
		ret = register_trace_android_vh_binder_transaction_init(on_init, NULL);
	if (!ret)
		ret = register_rx();
	if (!ret && !proc_create("binder_lat", 0600, NULL, &ops))
		ret = -ENOMEM;
	if (ret)
		unregister_all();
	return ret;
}

static void __exit binder_lat_exit(void)
{
	remove_proc_entry("binder_lat", NULL);
	unregister_all();
}

module_init(binder_lat_init);
module_exit(binder_lat_exit);
MODULE_LICENSE("GPL");
MODULE_DESCRIPTION("Binder delivery latency histogram");
