'use strict';

const SH = 'sh /data/adb/modules/duck_wakeups/wakeups.sh';
const ZH = /^zh/i.test(navigator.language || '') && typeof ZH_TEXT !== 'undefined';

function t(s, ...a) {
	const r = (ZH && ZH_TEXT[s]) || s;
	return r.replace(/\{(\d)\}/g, (_, i) => a[i]);
}

function kv(k, v) { return ZH ? `${k}：${v}` : `${k}: ${v}`; }

const MODS = [
	{ id: 'wake_mon', tab: 'sleep', name: 'Sleep and wakeups', desc: 'Deep sleep, CPU wakeups and what causes them' },
	{ id: 'binder_lat', tab: 'response', name: 'Response times', desc: 'How long calls between apps and system services take' },
	{ id: 'binder_frozen', tab: 'frozen', name: 'Calls to frozen apps', desc: 'Work sent to apps while they are frozen in the background' },
];

const TASK_HINTS = [
	[/^rcu_(preempt|sched)$/, 'Kernel housekeeping, normal'],
	[/^kworker\//, 'Kernel worker: storage, drivers and other deferred work'],
	[/^ksoftirqd\//, 'Kernel deferred interrupt work'],
	[/^migration\//, 'Kernel moving tasks between CPU cores'],
	[/^irq\//, 'Interrupt handler thread for a device'],
	[/^surfaceflinger$/, 'Draws the screen; busy whenever the display is on'],
	[/^system_server$/, 'Android framework core'],
	[/^usbtemp_kthread$/, 'OnePlus USB port temperature check; busy while plugged in'],
	[/^f2fs_(gc|discard|ckpt)/, 'Storage maintenance (F2FS)'],
	[/^kswapd/, 'Memory reclaim; high means RAM pressure'],
	[/^lmkd$/, 'Low-memory killer'],
	[/^logd$/, 'System logging'],
	[/^netd$/, 'Network management'],
	[/^adbd$/, 'USB debugging'],
	[/gms(\.persistent)?$|^com\.google\.android\.gms/, 'Google Play services'],
	[/composer|mposer-service/, 'Display composer'],
	[/^kgsl|^gmu|adreno/, 'GPU'],
	[/^crtc_|^disp_|^sde_|^msm_drm/, 'Display pipeline'],
	[/audio/, 'Audio'],
	[/camera/, 'Camera'],
	[/bluetooth/, 'Bluetooth'],
	[/android\.phone$|^com\.android\.phone|ril|radio/, 'Phone and mobile network'],
	[/^glink|^qrtr|^smp2p/, 'Qualcomm link to the modem or DSP'],
	[/cnss|wlan|^wpa_supplicant|^hostapd|wifi/, 'Wi-Fi'],
	[/thermal/, 'Thermal control'],
	[/^healthd|^charger|battery|charg/, 'Battery and charging'],
	[/sensor/, 'Sensors'],
	[/youtube|netflix|spotify|music|video/, 'Media app; expected while playing'],
	[/^android\.hardware\.|^vendor\.|hwservicemanager|@\d/, 'Hardware service'],
];

const IRQ_LABELS = [
	[/^IPI$/, 'Another CPU core'],
	[/^arch_timer/, 'Timer tick'],
	[/^ipcc/, 'Modem, DSP or sensor hub'],
	[/^apps_rsc|^rpmh/, 'Power manager (RPMh)'],
	[/^qcom-mcq|^ufs/, 'Storage (UFS)'],
	[/^dwc3|^xhci|^usb/, 'USB'],
	[/^msm_drm|^sde|^dsi|^mdss/, 'Display'],
	[/^kgsl|^gmu|adreno/, 'GPU'],
	[/wlan|^cnss|^WLAN|^ce\d/, 'Wi-Fi'],
	[/^spmi|^pmic|^qpnp|^pm8|^pmk/, 'Power management chip'],
	[/^gpi|^i2c|^spi|^geni|^qup/, 'Peripheral bus (sensors, touch)'],
	[/^glink|^smp2p|^smem|^q6v5/, 'Modem or DSP'],
	[/touch|^fts|goodix|synaptics|syna/, 'Touchscreen'],
	[/rtc|alarm/, 'Alarm clock'],
	[/^pdc|^mpm/, 'Wakeup controller'],
	[/^mhi/, 'Modem link'],
	[/^gpio|^msmgpio|^tlmm/, 'Button or GPIO line'],
	[/smmu/, 'Memory controller (IOMMU)'],
	[/^dma|^bam/, 'DMA engine'],
	[/cam|cci|csid|ife/, 'Camera'],
	[/vidc|venus|eva/, 'Video engine'],
];

let busy = false;
let tab = 'overview';
let state = { status: { mods: {} }, wake: null, lat: null, frz: null, names: {}, manager: '' };

const KIND_TEXT = {
	kernel: 'Kernel thread',
	user: 'App you installed',
	sysapp: 'System app',
	system: 'Android system service',
	vendor: 'Hardware (vendor) service',
	root: 'Root tool or module',
	manager: 'Your root manager; busy while this page is open',
};

function $(id) { return document.getElementById(id); }

function esc(s) {
	return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function store(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
function load(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }

function exec(cmd) {
	return new Promise(resolve => {
		if (typeof ksu === 'undefined') {
			resolve({ code: 1, out: '', err: t('Open this page from your root manager.') });
			return;
		}
		const cb = 'wakeups_cb_' + Date.now() + '_' + Math.random().toString(36).slice(2);
		window[cb] = (code, out, err) => {
			delete window[cb];
			resolve({ code, out: out || '', err: err || '' });
		};
		ksu.exec(cmd, '{}', cb);
	});
}

let toastTimer;
function toast(msg) {
	const t = $('toast');
	t.textContent = msg;
	t.classList.remove('hidden');
	clearTimeout(toastTimer);
	toastTimer = setTimeout(() => t.classList.add('hidden'), 3500);
}

function hint(list, s) {
	for (const [re, h] of list)
		if (re.test(s)) return t(h);
	return '';
}

function fmtDur(s) {
	s = Math.max(0, Math.floor(s));
	const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
	if (h) return t('{0}h {1}m', h, String(m).padStart(2, '0'));
	if (m) return t('{0}m {1}s', m, String(s % 60).padStart(2, '0'));
	return t('{0}s', s);
}

function num(n) {
	if (n >= 100) return Math.round(n).toLocaleString();
	if (n >= 10) return n.toFixed(1);
	return n.toFixed(2);
}

function rate(count, secs) {
	const perSec = count / secs;
	return perSec >= 10 ? t('{0}/s', num(perSec)) : t('{0}/min', num(perSec * 60));
}

function fmtUs(us) {
	if (us < 1000) return `${us} µs`;
	const ms = us / 1000;
	return ms >= 100 ? `${ms.toFixed(0)} ms` : `${ms.toFixed(1)} ms`;
}

function parseStatus(out) {
	const s = { mods: {} };
	for (const line of out.split('\n')) {
		const p = line.trim().split(/\s+/);
		switch (p[0]) {
		case 'kernel': s.kernel = p.slice(1).join(' '); break;
		case 'kmi': s.kmi = p[1] || ''; break;
		case 'mod': s.mods[p[1]] = { loaded: p[2] === '1', boot: p[3] === '1', avail: p[4] === '1' }; break;
		case 'session': s.session = { epoch: +p[1], up: +p[2], batt: +p[3] }; break;
		case 'now': s.now = { epoch: +p[1], up: +p[2], batt: +p[3] }; break;
		case 'charging': s.charging = p.slice(1).join(' '); break;
		case 'guard_tripped': s.guard = true; break;
		}
	}
	return s;
}

function splitDump(out) {
	const sec = {};
	let cur = null;
	for (const line of out.split('\n')) {
		const m = line.match(/^== (\w+)$/);
		if (m) { cur = sec[m[1]] = []; continue; }
		if (cur && line.length) cur.push(line);
	}
	return sec;
}

function parseWake(lines) {
	if (!lines) return null;
	const w = { tasks: [], irqs: [] };
	const h = lines[0].split(/\s+/);
	for (let i = 0; i + 1 < h.length; i += 2) w[h[i]] = +h[i + 1];
	const byName = new Map();
	for (const l of lines.slice(1)) {
		let m;
		if ((m = l.match(/^T (\d+) (-?\d+) (.*)$/))) {
			w.tasks.push({ n: +m[1], pid: +m[2], comm: m[3] });
		} else if ((m = l.match(/^I (\d+) (\d+) ?(.*)$/))) {
			const name = m[3] || `irq ${m[2]}`;
			const e = byName.get(name) || { n: 0, name, lines: 0 };
			e.n += +m[1];
			e.lines++;
			byName.set(name, e);
		}
	}
	w.irqs = [...byName.values()];
	w.tasks.sort((a, b) => b.n - a.n);
	w.irqs.sort((a, b) => b.n - a.n);
	return w;
}

function parseLat(lines) {
	if (!lines) return null;
	const l = { rows: [], outs: [] };
	const h = lines[0].split(/\s+/);
	l.thresh = +h[1];
	let inOut = false;
	for (const line of lines.slice(1)) {
		if (line.startsWith('# outliers')) { inOut = true; continue; }
		if (line.startsWith('#')) continue;
		if (!inOut) {
			const p = line.split('\t').map(Number);
			if (p.length === 4) l.rows.push({ us: p[0], c: [p[1], p[2], p[3]] });
		} else {
			const m = line.match(/^([\d.]+) (\w+) (-?\d+) (.*) -> (-?\d+) (.*)$/);
			if (m) l.outs.push({ ms: +m[1], kind: m[2], from: +m[3], fromComm: m[4], to: +m[5], toComm: m[6] });
		}
	}
	l.outs.sort((a, b) => b.ms - a.ms);
	return l;
}

function parseFrz(lines) {
	if (!lines) return null;
	const f = { pairs: [] };
	for (const line of lines.slice(1)) {
		const m = line.match(/^(\d+) (\d+) (-?\d+) (.*) -> (-?\d+) (.*)$/);
		if (m) f.pairs.push({ n: +m[1], queued: +m[2], from: +m[3], fromComm: m[4], to: +m[5], toComm: m[6] });
	}
	f.pairs.sort((a, b) => b.n - a.n);
	return f;
}

function info(pid, comm) {
	const e = state.names[pid];
	if (e && e.name && (e.name === comm || e.name.endsWith(comm) || e.name.startsWith(comm))) return e;
	return null;
}

function nameOf(pid, comm) {
	const e = info(pid, comm);
	return e ? e.name : comm;
}

function isManager(pid, comm) {
	const e = info(pid, comm);
	const name = e ? e.name : comm;
	const mgr = state.manager;
	return !!((e && e.kind === 'manager') || (mgr && (name === mgr || mgr.endsWith(comm))));
}

function describe(pid, comm) {
	const e = info(pid, comm);
	const name = e ? e.name : comm;
	if (isManager(pid, comm))
		return t(KIND_TEXT.manager);
	return hint(TASK_HINTS, name) || hint(TASK_HINTS, comm) || (e && KIND_TEXT[e.kind] ? t(KIND_TEXT[e.kind]) : '');
}

function percentile(rows, k, p) {
	const total = rows.reduce((a, r) => a + r.c[k], 0);
	if (!total) return null;
	let acc = 0;
	for (const r of rows) {
		acc += r.c[k];
		if (acc >= total * p) return r.us;
	}
	return rows[rows.length - 1].us;
}

function anyLoaded() {
	return Object.values(state.status.mods || {}).some(m => m.loaded);
}

function sessionSecs() {
	const s = state.status;
	if (state.wake && state.wake.boot_s) return state.wake.boot_s;
	if (s.session && s.now) return s.now.up - s.session.up;
	return 0;
}

function startEpoch() {
	const s = state.status;
	if (!s.session || !s.now) return 0;
	return s.now.epoch - (s.now.up - s.session.up);
}

function charging() {
	const c = state.status.charging || '';
	return /charging|full/i.test(c) && !/discharging/i.test(c);
}

function stat(v, k, cls, wide) {
	return `<div class="stat${wide ? ' wide' : ''}"><div class="v ${cls || ''}">${v}</div><div class="k">${esc(k)}</div></div>`;
}

function bar(n, max) {
	return `<div class="bar" style="width:${Math.max(1, 100 * n / (max || 1)).toFixed(1)}%"></div>`;
}

function setTab(t) {
	tab = t;
	store('wakeups-tab', t);
	document.querySelectorAll('.tab').forEach(s => s.classList.toggle('hidden', s.dataset.tab !== t));
	document.querySelectorAll('nav button').forEach(b => b.classList.toggle('active', b.dataset.tab === t));
	window.scrollTo(0, 0);
}

function renderBanners() {
	const s = state.status;
	const b = [];
	if (typeof ksu === 'undefined')
		b.push(t('Open this page from your root manager (KernelSU, APatch or a WebUI app).'));
	else if (s.kernel && !s.kmi)
		b.push(t('This kernel ({0}) is not supported.', esc(s.kernel)));
	if (s.guard)
		b.push(t('The last boot did not finish after loading monitors at boot, so "Start at boot" was turned off for all of them.'));
	if (anyLoaded() && tab === 'overview')
		b.push(t('Monitors are running. Apps that look for root tools can see them; turn them off when you are done.'));
	$('banners').innerHTML = b.map(t => `<div class="banner">${t}</div>`).join('');
}

function renderMods() {
	const s = state.status;
	const box = $('mods');
	box.innerHTML = '';
	for (const m of MODS) {
		const st = s.mods[m.id] || {};
		const row = document.createElement('div');
		row.className = 'mod';
		row.innerHTML = `
			<div class="text">
				<div class="name">${esc(t(m.name))}</div>
				<div class="desc">${esc(t(st.avail || !s.kmi ? m.desc : 'Not available on this kernel'))}</div>
				<label class="boot"><input type="checkbox" ${st.boot ? 'checked' : ''}> ${esc(t('Start at boot'))}</label>
			</div>
			<label class="switch"><input type="checkbox" ${st.loaded ? 'checked' : ''}><span></span></label>`;
		const sw = row.querySelector('.switch input');
		const boot = row.querySelector('.boot input');
		sw.disabled = boot.disabled = !st.avail;
		sw.addEventListener('change', () => toggleMod(m.id, sw.checked));
		boot.addEventListener('change', () => toggleBoot(m.id, boot.checked));
		box.appendChild(row);
	}
	for (const b of document.querySelectorAll('nav button')) {
		const m = MODS.find(x => x.tab === b.dataset.tab);
		const on = m && (s.mods[m.id] || {}).loaded;
		let dot = b.querySelector('.dot');
		if (on && !dot) { dot = document.createElement('i'); dot.className = 'dot'; b.appendChild(dot); }
		if (!on && dot) dot.remove();
	}
}

function renderSession() {
	const s = state.status;
	const any = anyLoaded();
	const secs = sessionSecs();
	const parts = [];
	parts.push(stat(any ? fmtDur(secs) : t('Off'), t('Session length')));
	parts.push(stat(any && startEpoch() ? new Date(startEpoch() * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—', t('Started')));
	if (s.now && s.now.batt >= 0)
		parts.push(stat(`${s.now.batt}%`, t(charging() ? 'Battery, charging' : 'Battery')));
	if (any && s.session && s.now && s.session.batt >= 0 && s.now.batt >= 0 && secs >= 900 && !charging()) {
		const drop = s.session.batt - s.now.batt;
		parts.push(stat(t('{0}%/h', (drop / (secs / 3600)).toFixed(1)), t('Drain ({0}% used)', drop)));
	} else if (s.now && s.now.batt >= 0) {
		parts.push(stat('—', t(charging() ? 'Drain: unplug to measure' : 'Drain: after 15 min')));
	}
	$('session').innerHTML = parts.join('');
	$('btn-reset').disabled = !any;
	$('btn-save').disabled = !any;

	const notes = [];
	if (!any)
		notes.push(t('Turn on a monitor below to start. For battery questions, turn on <b>Sleep and wakeups</b>, unplug the phone and leave it with the screen off for an hour or more.'));
	else if (charging())
		notes.push(t('Plugged in: the phone will not deep sleep while charging. Unplug it for a real battery measurement.'));
	$('notes').innerHTML = notes.map(n => `<div class="note">${n}</div>`).join('');
}

function glance(k, v, t) {
	return `<div class="glance" data-go="${t}"><div class="k">${esc(k)}</div><div class="v">${v}</div></div>`;
}

function renderSummary() {
	const rows = [];
	const w = state.wake;
	if (w && w.boot_s >= 60)
		rows.push(glance(t('Deep sleep'), `${(100 * (w.boot_s - w.awake_s) / w.boot_s).toFixed(0)}%`, 'sleep'));
	const top = w && w.boot_s >= 5 && w.tasks.find(x => !isManager(x.pid, x.comm));
	if (top)
		rows.push(glance(t('Wakes the CPU most'), esc(nameOf(top.pid, top.comm)), 'sleep'));
	const l = state.lat;
	if (l) {
		const p = percentile(l.rows, 0, 0.5);
		if (p !== null) rows.push(glance(t('Typical response'), `≤ ${fmtUs(p)}`, 'response'));
		if (l.outs[0]) rows.push(glance(t('Slowest call'), t('{0} ms to {1}', l.outs[0].ms.toFixed(0), esc(nameOf(l.outs[0].to, l.outs[0].toComm))), 'response'));
	}
	const f = state.frz;
	if (f) {
		const total = f.pairs.reduce((a, p) => a + p.n, 0);
		rows.push(glance(t('Calls to frozen apps'), total ? t('{0}, most to {1}', total, esc(nameOf(f.pairs[0].to, f.pairs[0].toComm))) : t('None'), 'frozen'));
	}
	$('summary-card').classList.toggle('hidden', !rows.length);
	$('summary').innerHTML = rows.join('');
	$('summary').querySelectorAll('[data-go]').forEach(e => e.addEventListener('click', () => { setTab(e.dataset.go); renderBanners(); }));
}

function renderOff() {
	const s = state.status;
	for (const m of MODS) {
		const st = s.mods[m.id] || {};
		const on = !!st.loaded;
		document.querySelector(`[data-on="${m.id}"]`).classList.toggle('hidden', !on);
		const off = document.querySelector(`[data-off="${m.id}"]`);
		off.classList.toggle('hidden', on);
		if (on) continue;
		off.innerHTML = `<div class="t">${esc(t('{0} is off', t(m.name)))}</div>
			<p>${esc(t(st.avail ? m.desc : 'Not available on this kernel'))}</p>
			${st.avail ? `<button>${esc(t('Turn on'))}</button>` : ''}`;
		const b = off.querySelector('button');
		if (b) b.addEventListener('click', () => toggleMod(m.id, true));
	}
}

function renderWake() {
	const w = state.wake;
	if (!w) return;
	const secs = w.boot_s || 0;
	if (secs < 5) {
		$('wake-stats').innerHTML = stat('…', t('Collecting'), '', true);
		$('wake-note').innerHTML = '';
		$('wake-tasks').innerHTML = $('wake-irqs').innerHTML = `<div class="empty">${t('Collecting…')}</div>`;
		return;
	}
	const sleep = 100 * (secs - w.awake_s) / secs;
	$('wake-stats').innerHTML = [
		secs >= 60
			? stat(`${sleep.toFixed(0)}%`, t('Deep sleep'), sleep >= 80 ? 'good' : (sleep < 40 && !charging() ? 'bad' : ''))
			: stat('…', t('Deep sleep in {0}s', 60 - secs)),
		stat(fmtDur(w.awake_s), t('Time awake')),
		stat(rate(w.idle_exits, secs), t('CPU wakeups'), '', true),
	].join('');
	$('wake-note').innerHTML = charging()
		? `<div class="note">${t('Plugged in, so deep sleep stays low. Unplug and leave the screen off for a real reading.')}</div>`
		: `<div class="note">${t('With the screen off, a healthy phone sleeps 90% of the time or more.')}</div>`;

	const tasks = w.tasks.filter(x => !isManager(x.pid, x.comm));
	const max = tasks.length ? tasks[0].n : 1;
	const total = tasks.reduce((a, t) => a + t.n, 0) || 1;
	$('wake-tasks').innerHTML = tasks.slice(0, 15).map(t => {
		const name = nameOf(t.pid, t.comm);
		const h = describe(t.pid, t.comm);
		return `<div class="row">
			<div class="n">${esc(name)}</div>
			<div class="r"><b>${rate(t.n, secs)}</b> · ${(100 * t.n / total).toFixed(0)}%</div>
			${h ? `<div class="h">${esc(h)}</div>` : ''}
			${bar(t.n, max)}
		</div>`;
	}).join('') || `<div class="empty">${t('Nothing yet.')}</div>`;

	const imax = w.irqs.length ? w.irqs[0].n : 1;
	const itotal = w.irqs.reduce((a, i) => a + i.n, 0) || 1;
	$('wake-irqs').innerHTML = w.irqs.slice(0, 10).map(i => {
		const label = hint(IRQ_LABELS, i.name);
		const sub = label ? i.name + (i.lines > 1 ? t(' ({0} lines)', i.lines) : '') : '';
		return `<div class="row">
			<div class="n">${esc(label || i.name)}</div>
			<div class="r"><b>${rate(i.n, secs)}</b> · ${(100 * i.n / itotal).toFixed(0)}%</div>
			${sub ? `<div class="h">${esc(sub)}</div>` : ''}
			${bar(i.n, imax)}
		</div>`;
	}).join('') || `<div class="empty">${t('Nothing yet.')}</div>`;
}

const KINDS = [['Normal', 0], ['One-way', 1], ['Replies', 2]].map(([l, k]) => [t(l), k]);
const KIND_NAMES = { sync: 'normal call', oneway: 'one-way call', reply: 'reply' };

function renderLat() {
	const l = state.lat;
	if (!l) return;
	const body = KINDS.map(([label, k]) => {
		const n = l.rows.reduce((a, r) => a + r.c[k], 0);
		if (!n) return `<tr><td>${label}</td><td>0</td><td>—</td><td>—</td></tr>`;
		return `<tr><td>${label}</td><td>${n.toLocaleString()}</td><td>≤ ${fmtUs(percentile(l.rows, k, 0.5))}</td><td>≤ ${fmtUs(percentile(l.rows, k, 0.99))}</td></tr>`;
	}).join('');
	$('lat-table').innerHTML = `<table>
		<tr><th></th><th>${t('Calls')}</th><th>${t('Typical')}</th><th>${t('Slowest 1%')}</th></tr>
		${body}</table>
		<div class="note">${t('A few one-way calls from system_server taking 20–50 ms are normal. Repeated slow normal calls to the same app point at that app.')}</div>`;
	$('lat-out').innerHTML = l.outs.slice(0, 20).map(o => `<div class="row">
			<div class="n">${esc(nameOf(o.from, o.fromComm))} → ${esc(nameOf(o.to, o.toComm))}</div>
			<div class="r"><b>${o.ms.toFixed(1)} ms</b></div>
			<div class="h">${esc(KIND_NAMES[o.kind] ? t(KIND_NAMES[o.kind]) : o.kind)}</div>
		</div>`).join('') || `<div class="empty">${t('No call took longer than {0} ms.', l.thresh)}</div>`;
}

function renderFrz() {
	const f = state.frz;
	if (!f) return;
	const max = f.pairs.length ? f.pairs[0].n : 1;
	$('frz').innerHTML = f.pairs.slice(0, 25).map(p => `<div class="row">
			<div class="n">${esc(nameOf(p.from, p.fromComm))} → ${esc(nameOf(p.to, p.toComm))}</div>
			<div class="r"><b>${p.n}</b> ${t(p.n === 1 ? 'call' : 'calls')}</div>
			${p.queued ? `<div class="h">${t('{0} had to queue behind earlier calls', p.queued)}</div>` : ''}
			${bar(p.n, max)}
		</div>`).join('') || `<div class="empty">${t('No calls to frozen apps so far.')}</div>`;
}

function kernelLine(s) {
	if (!s.kernel) return '';
	const v = (s.kernel.match(/^\d+\.\d+\.\d+/) || [s.kernel.split('-')[0]])[0];
	return s.kmi ? t('Kernel {0} · {1} GKI', v, s.kmi) : t('Kernel {0}', v);
}

function render() {
	const s = state.status;
	$('kernel').textContent = kernelLine(s);
	renderBanners();
	renderMods();
	renderSession();
	renderSummary();
	renderOff();
	renderWake();
	renderLat();
	renderFrz();
}

async function refresh() {
	if (busy) return;
	busy = true;
	try {
		const snap = await exec(`${SH} snapshot`);
		const cut = snap.out.indexOf('\n== ');
		state.status = parseStatus(cut < 0 ? snap.out : snap.out.slice(0, cut));
		const sec = splitDump(cut < 0 ? '' : snap.out.slice(cut + 1));
		state.wake = parseWake(sec.wake_mon);
		state.lat = parseLat(sec.binder_lat);
		state.frz = parseFrz(sec.binder_frozen);
		const pids = new Set();
		if (state.wake) state.wake.tasks.slice(0, 16).forEach(t => pids.add(t.pid));
		if (state.lat) state.lat.outs.slice(0, 20).forEach(o => { pids.add(o.from); pids.add(o.to); });
		if (state.frz) state.frz.pairs.slice(0, 25).forEach(p => { pids.add(p.from); pids.add(p.to); });
		const want = [...pids].filter(p => p > 0 && !(p in state.names));
		if (want.length || !state.manager) {
			const n = await exec(`${SH} names ${want.join(' ')}`.trim());
			for (const p of want) state.names[p] = null;
			for (const line of n.out.split('\n')) {
				let m;
				if ((m = line.match(/^manager (\S+)$/))) state.manager = m[1];
				else if ((m = line.match(/^(\d+) (\w+) (.+)$/))) state.names[m[1]] = { kind: m[2], name: m[3] };
			}
		}
	} finally {
		busy = false;
	}
	render();
}

async function run(cmd, okMsg) {
	busy = true;
	const r = await exec(cmd);
	busy = false;
	if (r.code !== 0) toast(r.err.trim() || t('Failed'));
	else if (okMsg) toast(okMsg);
	await refresh();
	return r.code === 0;
}

async function toggleMod(id, on) {
	if (on) {
		if (await run(`${SH} load ${id}`)) await run(`${SH} reset`, t('On, new session started'));
	} else {
		await run(`${SH} unload ${id}`, t('Turned off'));
	}
}

function toggleBoot(id, on) {
	run(`${SH} boot ${id} ${on ? 'on' : 'off'}`, t(on ? 'Will start at boot' : 'Will not start at boot'));
}

function pad(s, n) { s = String(s); return s.length >= n ? s : s + ' '.repeat(n - s.length); }

function report() {
	const s = state.status;
	const L = [];
	L.push(t('Duck Wakeups report'));
	L.push(kv(t('Saved'), new Date().toLocaleString()));
	L.push(kv(t('Kernel'), s.kernel));
	L.push(kv(t('Session length'), fmtDur(sessionSecs())));
	if (startEpoch()) L.push(kv(t('Started'), new Date(startEpoch() * 1000).toLocaleString()));
	if (s.now && s.now.batt >= 0) L.push(kv(t('Battery'), `${s.session && s.session.batt >= 0 ? s.session.batt + '% → ' : ''}${s.now.batt}% (${s.charging})`));
	const w = state.wake;
	if (w && w.boot_s >= 60) {
		const secs = w.boot_s;
		L.push('', '== ' + t('Sleep and wakeups'));
		L.push(kv(t('Deep sleep'), `${(100 * (secs - w.awake_s) / secs).toFixed(1)}%`));
		L.push(kv(t('Time awake'), fmtDur(w.awake_s)));
		L.push(kv(t('CPU wakeups'), `${rate(w.idle_exits, secs)} (${t('{0} total', w.idle_exits.toLocaleString())})`));
		L.push('', kv(t('What wakes the CPU'), ''));
		for (const t of w.tasks.filter(x => !isManager(x.pid, x.comm)).slice(0, 20)) {
			const n = nameOf(t.pid, t.comm);
			const h = describe(t.pid, t.comm);
			L.push(`  ${pad(rate(t.n, secs), 11)} ${n}${h ? '  (' + h + ')' : ''}`);
		}
		L.push('', kv(t('Wake sources'), ''));
		for (const i of w.irqs.slice(0, 12)) {
			const h = hint(IRQ_LABELS, i.name);
			L.push(`  ${pad(rate(i.n, secs), 11)} ${i.name}${h ? '  (' + h + ')' : ''}`);
		}
	}
	const l = state.lat;
	if (l) {
		L.push('', '== ' + t('Response times'));
		for (const [label, k] of KINDS) {
			const n = l.rows.reduce((a, r) => a + r.c[k], 0);
			if (!n) { L.push(kv(label, t('None'))); continue; }
			L.push(kv(label, t('{0} calls, typical ≤ {1}, 95% ≤ {2}, 99% ≤ {3}', n, fmtUs(percentile(l.rows, k, 0.5)), fmtUs(percentile(l.rows, k, 0.95)), fmtUs(percentile(l.rows, k, 0.99)))));
		}
		L.push('', kv(t('Slowest calls (over {0} ms)', l.thresh), ''));
		for (const o of l.outs)
			L.push(`  ${pad(o.ms.toFixed(1) + ' ms', 11)} ${pad(KIND_NAMES[o.kind] ? t(KIND_NAMES[o.kind]) : o.kind, 13)} ${nameOf(o.from, o.fromComm)} → ${nameOf(o.to, o.toComm)}`);
	}
	const f = state.frz;
	if (f) {
		L.push('', '== ' + t('Calls to frozen apps'));
		if (!f.pairs.length) L.push(t('None'));
		for (const p of f.pairs)
			L.push(`  ${pad(p.n, 6)} ${nameOf(p.from, p.fromComm)} → ${nameOf(p.to, p.toComm)}${p.queued ? `  (${t('{0} queued', p.queued)})` : ''}`);
	}
	return L.join('\n') + '\n';
}

async function save() {
	await refresh();
	const b64 = btoa(unescape(encodeURIComponent(report())));
	busy = true;
	const r = await exec(`echo '${b64}' | ${SH} save`);
	busy = false;
	toast(r.code === 0 ? t('Saved to {0}', r.out.trim()) : (r.err.trim() || t('Save failed')));
}

if (ZH) {
	document.documentElement.lang = 'zh-CN';
	document.querySelectorAll('[data-t]').forEach(e => { e.textContent = t(e.textContent.trim()); });
	$('theme').setAttribute('aria-label', t('Switch light or dark'));
}

$('theme').addEventListener('click', () => {
	const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
	document.documentElement.dataset.theme = t;
	store('wakeups-theme', t);
});
document.querySelectorAll('nav button').forEach(b => b.addEventListener('click', () => { setTab(b.dataset.tab); renderBanners(); }));
$('btn-reset').addEventListener('click', () => run(`${SH} reset`, t('New session started')));
$('btn-save').addEventListener('click', save);

setTab(['overview', 'sleep', 'response', 'frozen'].includes(load('wakeups-tab')) ? load('wakeups-tab') : 'overview');
refresh();
setInterval(() => { if (!document.hidden) refresh(); }, 5000);
