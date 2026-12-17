// SPDX-License-Identifier: GPL-2.0
#include <linux/module.h>
#include <linux/proc_fs.h>
#include <linux/seq_file.h>
#include <linux/spinlock.h>
#include <linux/sched.h>
#include <linux/interrupt.h>
#include <linux/ktime.h>
#include <linux/hash.h>
#include <linux/jhash.h>
#include <linux/percpu.h>
#include <linux/version.h>
#include <trace/events/sched.h>
#include <trace/events/power.h>
#include <trace/events/irq.h>

#define TBITS	11
#define PROBE	32
#define NIRQ	1024

struct tslot {
	pid_t tgid;
	char comm[TASK_COMM_LEN];
	u64 n;
};

struct islot {
	atomic64_t n;
	char name[16];
};

struct pcpu {
	u64 exits;
	bool need_irq;
	bool need_task;
};

static struct tslot tasks[1 << TBITS];
static struct islot irqs[NIRQ];
static atomic64_t dropped, irq_other;
static u64 since_boot, since_mono;
static DEFINE_RAW_SPINLOCK(lock);
static DEFINE_PER_CPU(struct pcpu, pc);

static void on_idle(void *data, unsigned int state, unsigned int cpu)
{
	struct pcpu *p;

	if (state != PWR_EVENT_EXIT || cpu >= nr_cpu_ids)
		return;
	p = per_cpu_ptr(&pc, cpu);
	p->need_irq = true;
	p->need_task = true;
	p->exits++;
}

static void on_irq(void *data, int irq, struct irqaction *action)
{
	struct pcpu *p = this_cpu_ptr(&pc);
	struct islot *s;

	if (!p->need_irq)
		return;
	p->need_irq = false;
	if (irq < 0 || irq >= NIRQ) {
		atomic64_inc(&irq_other);
		return;
	}
	s = &irqs[irq];
	if (!s->name[0] && action && action->name)
		strscpy(s->name, action->name, sizeof(s->name));
	atomic64_inc(&s->n);
}

#if LINUX_VERSION_CODE >= KERNEL_VERSION(5, 18, 0)
static void on_switch(void *data, bool preempt, struct task_struct *prev,
		      struct task_struct *next, unsigned int prev_state)
#else
static void on_switch(void *data, bool preempt, struct task_struct *prev,
		      struct task_struct *next)
#endif
{
	struct pcpu *p = this_cpu_ptr(&pc);
	unsigned int i, h;
	struct tslot *s;
	char comm[TASK_COMM_LEN];

	if (!is_idle_task(prev) || !p->need_task)
		return;
	p->need_task = false;
	p->need_irq = false;
	if (is_idle_task(next))
		return;

	memset(comm, 0, sizeof(comm));
	strscpy(comm, next->group_leader->comm, sizeof(comm));
	h = jhash(comm, sizeof(comm), 0) & ((1 << TBITS) - 1);
	raw_spin_lock(&lock);
	for (i = 0; i < PROBE; i++) {
		s = &tasks[(h + i) & ((1 << TBITS) - 1)];
		if (!s->n) {
			memcpy(s->comm, comm, sizeof(comm));
			break;
		}
		if (!memcmp(s->comm, comm, sizeof(comm)))
			break;
	}
	if (i < PROBE) {
		s->n++;
		s->tgid = next->tgid;
	} else {
		atomic64_inc(&dropped);
	}
	raw_spin_unlock(&lock);
}

static int show(struct seq_file *m, void *v)
{
	unsigned long flags;
	unsigned int i;
	u64 total = 0;
	int cpu;

	for_each_possible_cpu(cpu)
		total += per_cpu_ptr(&pc, cpu)->exits;

	seq_printf(m, "boot_s %llu awake_s %llu idle_exits %llu irq_out_of_range %lld tasks_dropped %lld\n",
		   (ktime_get_boottime_ns() - since_boot) / NSEC_PER_SEC,
		   (ktime_get_ns() - since_mono) / NSEC_PER_SEC,
		   total, atomic64_read(&irq_other), atomic64_read(&dropped));
	seq_puts(m, "# cpu: idle_exits cpu\n");
	for_each_possible_cpu(cpu)
		seq_printf(m, "C %llu %d\n", per_cpu_ptr(&pc, cpu)->exits, cpu);
	seq_puts(m, "# task: wakes last_tgid comm\n");
	raw_spin_lock_irqsave(&lock, flags);
	for (i = 0; i < ARRAY_SIZE(tasks); i++)
		if (tasks[i].n)
			seq_printf(m, "T %llu %d %s\n", tasks[i].n, tasks[i].tgid, tasks[i].comm);
	raw_spin_unlock_irqrestore(&lock, flags);
	seq_puts(m, "# irq: wakes irq name\n");
	for (i = 0; i < NIRQ; i++)
		if (atomic64_read(&irqs[i].n))
			seq_printf(m, "I %lld %u %s\n", atomic64_read(&irqs[i].n), i, irqs[i].name);
	return 0;
}

static ssize_t reset(struct file *f, const char __user *buf, size_t len, loff_t *off)
{
	unsigned long flags;
	unsigned int i;
	int cpu;

	raw_spin_lock_irqsave(&lock, flags);
	memset(tasks, 0, sizeof(tasks));
	raw_spin_unlock_irqrestore(&lock, flags);
	for (i = 0; i < NIRQ; i++)
		atomic64_set(&irqs[i].n, 0);
	for_each_possible_cpu(cpu)
		per_cpu_ptr(&pc, cpu)->exits = 0;
	atomic64_set(&dropped, 0);
	atomic64_set(&irq_other, 0);
	since_boot = ktime_get_boottime_ns();
	since_mono = ktime_get_ns();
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
	unregister_trace_sched_switch(on_switch, NULL);
	unregister_trace_irq_handler_entry(on_irq, NULL);
	unregister_trace_cpu_idle(on_idle, NULL);
	tracepoint_synchronize_unregister();
}

static int __init wake_mon_init(void)
{
	int ret;

	since_boot = ktime_get_boottime_ns();
	since_mono = ktime_get_ns();
	ret = register_trace_cpu_idle(on_idle, NULL);
	if (!ret)
		ret = register_trace_irq_handler_entry(on_irq, NULL);
	if (!ret)
		ret = register_trace_sched_switch(on_switch, NULL);
	if (!ret && !proc_create("wake_mon", 0600, NULL, &ops))
		ret = -ENOMEM;
	if (ret)
		unregister_all();
	return ret;
}

static void __exit wake_mon_exit(void)
{
	remove_proc_entry("wake_mon", NULL);
	unregister_all();
}

module_init(wake_mon_init);
module_exit(wake_mon_exit);
MODULE_LICENSE("GPL");
MODULE_DESCRIPTION("CPU idle-exit attribution");
