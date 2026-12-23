// AnalogRX app: shell (race bar, navigation) and views. Talks to the engine over the JSON API.
import {$, $$, esc, get, post, toast, ask, copy, fit, cssVar, every, video, multiSelect, events} from './arx.js';
import {logFor, cmpVer} from './changelog.js';

// ---------------------------------------------------------------- shared state
const S = {state: null, race: null, channels: [], settings: {bands: ['R']}};
const BANDS = [
  {value: 'R', label: '竞速频段', hint: 'R1–R8'},
  {value: 'F', label: 'Fatshark / ImmersionRC', hint: 'F1–F8'},
  {value: 'A', label: 'Boscam A', hint: 'A1–A8'},
  {value: 'B', label: 'Boscam B', hint: 'B1–B8'},
  {value: 'E', label: 'Boscam E', hint: 'E1–E8'},
  {value: 'L', label: '低频段', hint: 'L1–L8 · 5362–5621 MHz'},
];
const listeners = new Set();  // views re-render from S on every poll
const leagueListeners = new Set();  // views showing the pilot list or events: reload on a league change
const onLeague = fn => (leagueListeners.add(fn), () => leagueListeners.delete(fn));
const onState = fn => (listeners.add(fn), () => listeners.delete(fn));
// someone is typing or choosing inside `box` (an input, list or text box has focus): don't redraw it under them.
// A clicked button keeps focus too, but must not stop a redraw (a removed pilot stayed listed, a struck lap unstruck)
const editing = box => !!box && box.contains(document.activeElement) && document.activeElement.matches('input, select, textarea');

async function pollState() {
  const [state, race] = await Promise.all([get('/api/state'), get('/api/race')]);
  S.state = state;
  S.race = race;
  S.flow = {phase: 'idle', pilots: []};
  renderBar();
  for (const fn of listeners) fn();
}

const STATE_LABEL = {
  locked: ['已锁定', 'pill-good'], no_signal: ['无信号', 'pill-warn'], opening: ['正在打开网卡', 'pill-accent'],
  no_adapter: ['无网卡', 'pill-bad'], error: ['网卡错误', 'pill-bad'], closed: ['已关闭', ''],
  timing: ['仅计时', 'pill-good'], rotorhazard: ['RotorHazard', 'pill-good'],
  usb_live: ['USB 视频', 'pill-good'], usb_wait: ['USB：无画面', 'pill-warn'], usb_error: ['USB 视频错误', 'pill-bad'],
  net_live: ['画面节点', 'pill-good'], net_wait: ['画面节点：无画面', 'pill-warn'], net_error: ['无法连接画面节点', 'pill-bad'],
};
// Slots: where a slot's pictures come from (the adapter, or a capture device such as a USB video receiver)
let CAPTURES = [];
const loadCaptures = () => get('/api/captures').then(l => { CAPTURES = Array.isArray(l) ? l : []; }).catch(() => {});
function videoOpts(p) {
  const cur = p.video || '';
  let o = `<option value="" ${cur ? '' : 'selected'}>网卡</option>`;
  const kind = id => (String(id).startsWith('net:') ? '网络' : 'USB');  // a feed node on the network, or a USB device
  for (const c of CAPTURES) o += `<option value="${esc(c.id)}" ${c.id === cur ? 'selected' : ''}>${kind(c.id)} · ${esc(c.name)}</option>`;
  if (cur && !CAPTURES.some(c => c.id === cur)) o += `<option value="${esc(cur)}" selected>${kind(cur)} · ${esc(p.video_name || '设备')} (${kind(cur) === '网络' ? '未收到' : '未插入'})</option>`;
  return o;
}
// an adapter's name for people: the one given on 网卡与扫描, else "网卡 <USB 端口>"
const adapterName = id => { const a = S.state?.adapters?.find(x => x.id === id); return a?.label || (id ? '网卡 ' + id : ''); };
// Slots: the adapter picker for a slot (Auto, or one adapter by its USB port)
function adapterOpts(p) {
  const ads = S.state?.adapters || [];
  const cur = p.pin || '';
  let o = `<option value="" ${cur ? '' : 'selected'}>自动${!cur && p.adapter ? ' · ' + esc(adapterName(p.adapter)) : ''}</option>`;
  for (const a of ads) o += `<option value="${esc(a.id)}" ${a.id === cur ? 'selected' : ''}>${esc(a.label || '网卡 ' + a.id)}${a.label ? ' · ' + esc(a.id) : ''}</option>`;
  if (cur && !ads.some(a => a.id === cur)) o += `<option value="${esc(cur)}" selected>${esc(adapterName(cur))} （未插入）</option>`;
  return o;
}
const statePill = s => {
  const [t, c] = STATE_LABEL[s.state] || [s.state || '）？', ''];
  return `<span class="pill ${c}">${esc(t)}</span>`;
};
// two-antenna video: what each antenna adds (the radio's last second)
function abInfo(p) {
  const d = p.ab;
  if (!d || !d.on) return '<span class="faint">关闭</span>';
  const fu = S.settings.antennas === 'fusion' && p.system !== 'hdzero';
  if (d.snr_a <= -99) return `<span class="faint">开启</span>`;
  if (d.snr_a < 0 && d.snr_b < 0) return `<span class="faint">On · no signal</span>`;
  const share = Math.round(d.b_share * 100);
  const gain = d.snr_c - Math.max(d.snr_a, d.snr_b);
  const tip = `A ${d.snr_a.toFixed(1)} dB, B ${d.snr_b.toFixed(1)} dB, combined ${d.snr_c.toFixed(1)} dB SNR · A faded ${(d.a_fade * 100).toFixed(0)}% of the time${d.a_fade > 0 ? `, ${Math.round(d.rescued * 100)}% of that rescued by B` : ''}${fu ? ` · Fusion at work ${Math.round((d.fused || 0) * 100)}% (less on a clean signal)` : ''}`;
  const cls = d.coherence < 0.1 && d.snr_b < 0 ? 'pill-warn' : 'pill-good';
  const txt = d.coherence < 0.1 && d.snr_b < 0 ? 'B 无信号' : `B ${share}% · +${Math.max(0, gain).toFixed(1)} dB`;
  return `<span class="pill ${cls}" title="${esc(tip)}">${txt}</span>`;
}
// Record signal: how long. Analog at 20 MS/s gets more, to catch a picture breaking up; the rest is twice the data
const recSecs = p => p.system === 'hdzero' || S.settings.msps === 40 ? 1 : 3;
// How an adapter's two antennas are used (settings antennas): the Live page and Settings → Receivers
const ANT_OPTIONS = '<option value="diversity">分集</option><option value="fusion">融合</option><option value="off">单天线</option>';
const antToast = () => ({diversity: '分集：双天线合成', fusion: '融合：双天线分别降噪后合成', off: '单天线：仅天线 A'})[S.settings.antennas]
  + (S.settings.diversity && !isRx() ? '。圈速计时使用 A/B 中较好的一路' : '');
const usedSlots = () => (S.state ? S.state.slots.filter(s => s.used) : []);
const raceOf = n => S.race?.pilots[n - 1];

// <option>s for a channel picker: the bands enabled in Settings, plus the current channel if it is in a band
// that has since been turned off. Values are channel names ("R7"); data-mhz carries the frequency.
// hdz: an HDZero pilot's picker: Raceband only (HDZero transmits on R1..R8 alone)
function channelOptions(mhz, name = '', hdz = false) {
  const on = hdz ? new Set(['R']) : new Set(S.settings.bands);
  const all = hdz ? S.channels.filter(c => c.band === 'R') : S.channels;
  let cur = all.find(c => c.name === name && Math.abs(c.mhz - mhz) < 3);
  if (!cur && mhz) {
    const near = [...all].sort((a, b) => Math.abs(a.mhz - mhz) - Math.abs(b.mhz - mhz) || on.has(b.band) - on.has(a.band));
    cur = near.find(c => on.has(c.band) && Math.abs(c.mhz - mhz) < 3) || near[0];
  }
  const list = all.filter(c => on.has(c.band) || c === cur);
  if (!cur) cur = list[0];
  return list.map(c => `<option value="${esc(c.name)}" data-mhz="${c.mhz}" ${c === cur ? 'selected' : ''}>${esc(c.name)} · ${c.mhz}${on.has(c.band) ? '' : '（频段关闭）'}</option>`).join('');
}
const chosen = select => ({channel: select.value, mhz: Number(select.selectedOptions[0]?.dataset.mhz)});


// Windows Update can put Realtek's own Wi-Fi driver on a receiver adapter (it outranks WinUSB): the adapter then
// shows at USB 2, "too slow", and never opens. A banner says so on every page; the steps are on the Adapters page.
// The steps are README.md's "Windows 更新后网卡无法工作": change both together. inf: this PC's
// driver file when the app has found it, else the placeholder oemNN.inf.
const DRV_SEE = "Get-CimInstance Win32_PnPSignedDriver | Where-Object DeviceID -match 'VID_0BDA&PID_B812|VID_2357&PID_(0115|012D|0138)' | Format-List DeviceName, DriverProviderName, DriverVersion, InfName";
const DRV_FIND = "pnputil /enum-drivers | Select-String -Context 1,5 'netrtwlanu'";
const drvUses = inf => `Get-CimInstance Win32_PnPSignedDriver | Where-Object InfName -eq '${inf}' | Format-List DeviceName, DeviceID`;
const drvDelete = inf => `pnputil /delete-driver ${inf} /uninstall /force`;
const driverFiles = () => [...new Set((S.state?.driver_problems || []).map(p => p.inf).filter(f => /^oem\d+\.inf$/i.test(f)))];
const copyRow = c => `<div class="drv-cmd"><code class="mono">${esc(c)}</code><button class="btn btn-sm" data-copy="${esc(c)}">复制</button></div>`;
async function copyClick(e) {
  const b = e.target.closest('[data-copy]');
  if (!b) return;
  try { await navigator.clipboard.writeText(b.dataset.copy); toast('Copied'); } catch { prompt('请复制：', b.dataset.copy); }
}
function driverSteps() {
  const app = esc(S.state?.product || 'Play League'), found = driverFiles(), infs = found.length ? found : ['oemNN.inf'];
  const row = (k, good, bad) => `<tr><td>${k}</td><td class="mono">${good}</td><td class="mono">${bad}</td></tr>`;
  return `
   <p>Windows Update 可能会悄悄给网卡安装 Realtek 自己的 Wi-Fi 驱动，随后 Windows 会优先使用它而不是 WinUSB。
   网卡会显示<b>USB 2 · 速度太慢</b>或<b>驱动错误</b>，无画面，且可能不断重置。
   电脑自身的 Wi-Fi 使用不同的驱动，不受这些步骤影响。</p>
   ${found.length ? `<p class="drv-found">本机需要删除的文件是 <b class="mono">${found.map(esc).join(', ')}</b>，已自动填入下方。</p>` : ''}
   <ol class="drv-steps">
   <li><b>检查每块网卡使用的驱动。</b> 插上网卡，打开<b>终端</b>（右键点击“开始”按钮）并运行：
   ${copyRow(DRV_SEE)}
   <table class="table drv-table"><thead><tr><th></th><th>正常（接收机）</th><th>错误（Wi-Fi）</th></tr></thead><tbody>
   ${row('DriverProviderName', 'libwdi', '其他，通常是 Realtek')}
   ${row('DriverVersion', '6.1.7600.16385', '其他任意版本，例如 1030.52.1216.2025')}
   </tbody></table>
   <p><span class="mono">InfName</span> 为驱动文件。每块网卡都正常？那问题不在驱动：请换一个 USB 3 接口试试。</p>
   <p>不用终端也可以：在<b>设备管理器</b>中，正常的网卡位于<b>通用串行总线设备</b>下，异常的位于
   <b>网络适配器</b>下，名称类似 <i>Realtek 8812BU Wireless LAN 802.11ac USB NIC</i> 或 <i>TP-Link Wireless MU-MIMO USB Adapter</i>。
   右键点击它 → 属性 → <b>驱动程序</b>选项卡可查看提供程序和版本。</p></li>
   <li><b>找到驱动文件。</b> 在同一窗口中运行：
   ${copyRow(DRV_FIND)}
   <pre class="drv-out mono">  <b>发布名称：   oemNN.inf</b>   ← 要删除的文件
&gt; 原始名称：   netrtwlanu.inf   ← Realtek 的 Wi-Fi 驱动
  提供程序：   Realtek ...
  驱动程序版本：   （日期）1030.x</pre>
   <p><b>NN 在每台电脑上都不同</b>，且可能变化：请使用当前看到的编号，不要使用别人电脑、截图或上次看到的编号。
   没有输出：说明 Windows 没有需要删除的文件，直接跳到第 5 步。</p>
   <p class="drv-careful">切勿删除原始名称为 <span class="mono">rtl8812bu_winusb.inf</span> or
   <span class="mono">802.11ac_nic.inf</span> （提供程序 libwdi）的文件：这些是接收机驱动。</p></li>
   <li><b>确认只有网卡在使用它</b> （部分笔记本内置了 USB Realtek Wi-Fi 芯片）${found.length ? '' : '，并将 NN 换成你自己的编号'}:
   ${infs.map(f => copyRow(drvUses(f))).join('')}
   <p>每个 <span class="mono">DeviceID</span> 列出的内容应包含 <span class="mono">VID_0BDA&amp;PID_B812</span> 或
   <span class="mono">VID_2357&amp;PID_</span> 以及 <span class="mono">0115</span>、<span class="mono">012D</span> 或 <span class="mono">0138</span>。没有列出任何内容也没问题。若是其他内容：请停止，不要删除。</p></li>
   <li><b>删除它。</b> 打开<b>终端（管理员）</b>（右键点击“开始”按钮），粘贴下面的命令${found.length ? '' : '（换成你自己的编号）'}, 关闭 ${app}，然后按回车：
   ${infs.map(f => copyRow(drvDelete(f))).join('')}
   <p>应提示驱动程序包已删除。（此后必须保持应用关闭：<b>复制全部步骤</b>会将其放入
   剪贴板，方便在记事本中查看。）</p></li>
   <li><b>重新安装接收机驱动。</b> 在 ${app} 已关闭且所有网卡都已插好的情况下，运行
   <b>${app} - Set up adapters</b> （从开始菜单启动）。然后拔下并重新插入网卡，再启动 ${app}。</li>
   <li><b>再次检查。</b> 运行第 1 步的命令： 现在每块网卡都应显示 <span class="mono">libwdi</span> 和
   <span class="mono">6.1.7600.16385</span>。</li>
   </ol>
   <p><b>防止它再次出现</b> （Windows 专业版）：运行 <span class="mono">gpedit.msc</span> → 计算机配置 → 管理模板 → Windows 组件 → Windows Update → 管理 Windows Update 提供的更新 →
   <b>不要在 Windows 更新中包含驱动程序</b> → Enabled.
   这也会阻止通过 Windows Update 更新其他驱动，由你自行决定。Windows 家庭版没有此设置：
   若再次出现请重复上述步骤。</p>`;
}
// The steps as plain text: the app has to be closed partway through them.
function driverStepsText() {
  const d = document.createElement('div');
  d.innerHTML = driverSteps();
  for (const b of d.querySelectorAll('button')) b.remove();
  const line = n => n.textContent.replace(/\s+/g, ' ').trim();
  const out = [];
  const walk = (n, no) => {
   let buf = '';
   const flush = () => { const t = buf.replace(/\s+/g, ' ').trim(); if (t) out.push(no + t); if (t) no = ''; buf = ''; };
   for (const c of n.childNodes) {
   if (c.nodeType !== 1) { buf += c.textContent; continue; }
   if (c.matches('p')) { flush(); out.push(line(c)); }
   else if (c.matches('.drv-cmd')) { flush(); out.push('    ' + c.textContent.trim()); }
   else if (c.matches('pre')) { flush(); out.push(c.textContent.replace(/^/gm, '    ')); }
   else if (c.matches('table')) { flush(); for (const r of c.querySelectorAll('tbody tr')) out.push(`   ${r.cells[0].textContent}: good = ${r.cells[1].textContent}; bad = ${r.cells[2].textContent}`); }
   else if (c.matches('ol')) { flush(); [...c.children].forEach((li, i) => { out.push(''); walk(li, `${i + 1}. `); }); out.push(''); }
   else buf += c.textContent;
   }
   flush();
  };
  walk(d, '');
  return out.join('\r\n').trim() + '\r\n';
}
$('#drv-warn').addEventListener('click', e => { if (e.target.closest('a')) $('#drv-help')?.scrollIntoView({block: 'start'}); });  // (already on that page)
function renderDriverWarn() {
  const box = $('#drv-warn'), probs = S.state?.driver_problems || [];
  const sig = JSON.stringify(probs);
  if (box.dataset.sig === sig) return;
  box.dataset.sig = sig;
  box.classList.toggle('hidden', !probs.length);
  if (!probs.length) { box.innerHTML = ''; return; }
  const infs = driverFiles();
  const who = probs.map(p => `<b>${esc(p.name || 'RTL8812BU')}</b>${p.port ? ` <span class="faint">(port ${esc(p.port)})</span>` : ''}`).join(', ');
  box.innerHTML = `<div class="drv-row"><div><div class="drv-head">${probs.length > 1 ? `${probs.length} 块网卡` : '有一块网卡'} 使用了 Windows Wi-Fi 驱动，而非接收机驱动</div>
   <div>Windows Update 替换了 ${who}，因此显示为 USB 2 且无法使用。${infs.length ? ` 本机需要删除的文件： <b class="mono">${infs.map(esc).join(', ')}</b>.` : ''}</div></div>
   <a class="btn btn-primary" href="#/adapters/driver">查看步骤</a></div>`;
}


// ---------------------------------------------------------------- race bar + shell
function renderBar() {
  const st = S.state;
  $('#sim-pill').classList.toggle('hidden', !st.sim);
  $('#foot').innerHTML = `${usedSlots().length} 路画面 · ${st.adapters.length} 块网卡<br>` +
   `OBS: <span class="mono">localhost:${st.port}</span>` + (st.feed_error ? `<br><span style="color:var(--bad)">${esc(st.feed_error)}</span>` : '');
  renderDriverWarn();
}

function immersive(on, slot) {
  const was = document.body.classList.contains('immersive');
  on = on ?? !was;
  document.body.classList.toggle('immersive', on);
  if (on !== was) {
   // the app window: borderless full screen (a native toggle); a browser: the page's own full screen
    if (window.arxFullscreen) window.arxFullscreen();
    else if (on) document.documentElement.requestFullscreen?.().catch(() => {});
    else if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  }
  if (on && location.hash.split('/')[1] !== 'live') location.hash = slot ? `#/live/${slot}` : '#/live';
  setTimeout(() => window.dispatchEvent(new Event('resize')), 50);
}
// a browser left its own full screen (its Esc): leave the video-only view too
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement && !window.arxFullscreen && document.body.classList.contains('immersive')) immersive(false);
});
$('#fullscreen').onclick = () => immersive(true);

// The top bar's OBS switch: off = every OBS page (browser source) goes blank and idle and gets no video, so neither
// this PC nor OBS spends anything on them. On again: they are back at once (no reload, no delay on a scene switch).
function renderObsSwitch() {
  const b = $('#obs-src'), on = S.settings.obs_sources !== false;
  b.classList.toggle('off', !on);
  b.innerHTML = `<i class="obs-dot"></i>OBS ${on ? '开启' : '关闭'}`;
  b.title = on ? 'OBS 页面正在直播。关闭后将清空画面并停止视频传输（不直播时可节省本机和 OBS 的资源）'
   : 'OBS 页面已关闭：画面清空、空闲、无视频。开始直播前请先开启（画面会立即恢复）';
}
$('#obs-src').onclick = async () => {
  try {
   S.settings = await post('/api/settings', {obs_sources: S.settings.obs_sources === false});
   renderObsSwitch();
  } catch { toast('无法切换 OBS 页面'); }
};
// links to other sites (Discord, the GitHub profiles in What's new): in the app window they open in the system browser
// (a browser just opens a new tab)
document.addEventListener('click', e => {
  const a = window.arxOpenExternal && e.target.closest?.('a[href^="https://"]');
  if (!a || a.origin === location.origin) return;
  e.preventDefault();
  window.arxOpenExternal(a.href);
});
addEventListener('keydown', e => {
  if (e.key === 'F11') { e.preventDefault(); immersive(); }
  else if (e.key === 'Escape' && document.body.classList.contains('immersive')) immersive(false);
});

// ---------------------------------------------------------------- editions
// One UI for both products: Play League (receivers + racing) and Play RX (receivers only: feeds to the app
// and OBS). In Play RX the racing parts (class league-only) are hidden and "pilots" read as "feeds".
const isRx = () => S.state?.edition === 'rx';
function applyEdition() {
  const rx = isRx(), product = S.state?.product || (rx ? 'Play RX' : 'Play League');
  document.body.classList.toggle('rx', rx);
  const ver = S.state?.version || '';
  document.title = ver ? `${product} ${ver}` : product;
  $('#brand-name').textContent = product;
  $('#brand-ver').textContent = ver ? 'v' + ver : '';
  $('#brand-mark').textContent = rx ? 'RX' : 'PL';
  $('#nav-pilots').textContent = rx ? '画面' : '机位';
}

let obsShow = () => {};  // the Settings card replaces it while open

// ---------------------------------------------------------------- views
const views = {};
let current = null;

function route() {
  const [, name0, arg] = location.hash.split('/');
  const nodeMode = !!S.settings?.node_mode;
  document.body.classList.toggle('node-mode', nodeMode);
  const name = name0 || (nodeMode ? 'node' : S.state?.edition === 'rx' ? 'live' : 'dash');  // Play League opens on the Dashboard; a feed node on its page
  const rxOff = false;  // the racing views are not in Play RX
  const nodeOff = nodeMode && !['node', 'live', 'pilots', 'adapters', 'settings', 'log', 'news', 'timing'].includes(name);  // a feed node: no racing pages (Timing: view only)
  const view = nodeOff ? 'node' : views[name] && !rxOff ? name : 'live';
  $$('#nav .nav-item').forEach(a => a.classList.toggle('active', a.dataset.view === view));
  if (current?.unmount) current.unmount();
  // a fresh container for every page: listeners a page adds to it go away with it (never answer another page)
  const old = $('#view'), el = old.cloneNode(false);
  for (const k of Object.keys(el.dataset)) delete el.dataset[k];  // nothing a page marked on its container carries over to the next page
  old.replaceWith(el);
  current = views[view](el, arg) || {};
}
addEventListener('hashchange', route);

// ---- Live: every pilot's video
// Recording and a lost feed: after the wait set in Settings its clip is finished, and a new one starts when it is back.
// Slots waiting like that (state.dvr.waiting), still in use; and the losses whose note was closed.
const recWaiting = () => (S.state?.dvr?.on ? S.state.dvr.waiting || [] : []).filter(w => S.state.slots[w.slot - 1]?.used);
const recSeen = new Set();

views.live = (el, arg) => {
  let focus = Number(arg) || 0, fsFocus = false;  // fsFocus: a tile's full-screen button chose the feed shown alone
  el.innerHTML = `
   <div class="view-head"><h1>实时画面</h1><span class="sub" id="live-sub"></span><div class="spacer"></div>
   <span class="faint live-hint">点击某路画面单独显示 · F11 全屏</span>
   <button class="btn hidden" id="live-rec"><i class="rec-dot"></i><span></span></button>
   <button class="btn hidden" id="live-ll" title="低延迟：将点击的画面（或第一路）单独开一个窗口，每收到一行就立即绘制，而不是一次显示整幅画面。在该窗口按 F11 或双击可全屏，延迟最低。"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" style="vertical-align:-3px;margin-right:4px"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg><span>低延迟</span></button>
   <select class="select" id="live-ant" aria-label="天线" title="每块网卡的两根天线如何合成画面，适用于所有画面。
分集：两根天线相加，信号较强的一根权重更高。
融合：先分别降噪再合成，适合弱信号或墙面、地面反射。占用更多处理器。
单天线：仅使用天线 A。">${ANT_OPTIONS}</select>
     <button class="btn" id="live-hd" title="每路画面的高清模式：画面更稳定（OSD 文字、天空等静止部分会收敛），距离边缘时噪点更少。不增加延迟。开启时高亮显示。每路约占用五分之一个 CPU 核心。（清晰 OSD 在“设置 → 画面”中。）">HD</button>
      <span class="faint hidden" id="live-llstat" title="应用内延迟：从 USB 收到一行数据到交给显示器显示（平均值 · 最近 1 秒最差值）。还需加上显示器自身的扫描输出：约半帧（60 Hz 时 8 ms，240 Hz 时 2 ms）。"></span>
      <label class="row tight hidden" id="live-llsolo" title="低延迟开启时，其他画面停止解码（包括计时与画面），让低延迟画面独占电脑性能；结束低延迟后会自动恢复。"><input type="checkbox" class="switch"><span class="faint">暂停其他画面</span></label>
      <select class="select" id="live-add" title="观看频道：直接在该频道添加一路画面，无需配置"></select></div>
    <div class="tiles" id="tiles"></div>`;
  // the quick way in: pick a channel, get a feed on it (named "Pilot n"; rename it on the Slots / Feeds page later)
  // low latency: one feed in its own Direct3D window (Windows), drawn line by line
  const llBtn = $('#live-ll', el);
  llBtn.onclick = async () => {
    const cur = S.state?.lowlat?.slot || 0, first = usedSlots()[0]?.slot || 0;
    const want = cur ? 0 : (focus || first);
    if (!cur && !want) return toast('请先选择一个频道观看');
    try {
      const r = await post('/api/lowlat', {slot: want});
      if (want && !r.slot) toast('无法打开低延迟窗口');
      else if (want) toast('低延迟窗口已打开 · 在该窗口按 F11 全屏');
      await pollState();
    } catch { toast('无法更改低延迟设置'); }
  };
  // HD: on or off for every feed (settings hd); the button is highlighted while it is on
  const hdBtn = $('#live-hd', el);
  hdBtn.onclick = async () => {
    try {
      S.settings = await post('/api/settings', {hd: !S.settings.hd});
      toast(S.settings.hd ? '高清已开启' : '高清已关闭');
      hdUpdate();
    } catch { toast('无法更改高清设置'); }
  };
  // Diversity, Fusion or one antenna, for every feed (settings antennas)
  const antSel = $('#live-ant', el);
  antSel.onchange = async () => {
    const v = antSel.value;
    antSel.blur();
    try {
      S.settings = await post('/api/settings', {antennas: v});
      toast(antToast());
    } catch { toast('无法更改天线模式'); }
    antUpdate();
  };
  function antUpdate() {
    antSel.classList.toggle('hidden', !!(S.settings.node_mode || S.settings.timing_only));  // no pictures here
    if (document.activeElement !== antSel && antSel.value !== S.settings.antennas) antSel.value = S.settings.antennas;
  }
  // Record: starts and stops the DVR for every feed; while it records, the time recorded so far
  const recBtn = $('#live-rec', el);
  let recAt = {s: 0, t: 0, go: false};  // the last count from the app, and when it came: the button counts on from there
  const recTime = () => {
    const s = Math.floor(recAt.s + (recAt.go ? (performance.now() - recAt.t) / 1000 : 0)), p = n => String(n).padStart(2, '0');
    return s >= 3600 ? `${Math.floor(s / 3600)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}` : `${Math.floor(s / 60)}:${p(s % 60)}`;
  };
  function recShow() {
    const d = S.state?.dvr;
    if (!d) return;
    recBtn.classList.toggle('hidden', !!(S.settings.node_mode || S.settings.timing_only));  // no pictures here to record
    recBtn.classList.toggle('rec-on', d.on && !d.error);
    recBtn.classList.toggle('rec-bad', d.on && !!d.error);
    recBtn.classList.toggle('rec-wait', d.on && !d.slots.length);
    const txt = !d.on ? 'Record' : d.error ? "无法录制" : d.slots.length ? `REC ${recTime()}` : `${recWaiting().length ? '已暂停' : '无视频'} ${recTime()}`;
    const span = recBtn.querySelector('span');
    if (span.textContent !== txt) span.textContent = txt;
    const title = !d.on ? '录制所有画面（文件夹与画质：设置 → 录像）'
      : d.error ? `${d.error}。点击打开录像设置`
      : `${d.slots.length ? `录制 ${d.slots.length} 路画面${d.slots.length === 1 ? '' : ''}` : recWaiting().length ? '已暂停：无信号。此前片段已保存，画面恢复后会自动重新开始录制。即将前往' : '画面出现前不会录制（设置 → 录像 → 录制无信号 / 雪花画面）。即将前往'} to ${S.settings.dvr_dir_now}。点击停止。文件夹与画质：设置 → 录像`;
    if (recBtn.title !== title) recBtn.title = title;
  }
  function recUpdate() {
    const d = S.state?.dvr;
    if (!d) return;
    // the app's count is whole seconds and arrives late: only take it when ours has drifted, so the seconds run evenly
    const mine = recAt.s + (recAt.go ? (performance.now() - recAt.t) / 1000 : 0), go = d.on && d.slots.length > 0;
    if (go !== recAt.go || Math.abs(mine - d.run_s) > 1.5) recAt = {s: d.run_s, t: performance.now(), go};
    recShow();
    recNote();
  }
  // A feed lost for longer than the wait: say (in the top bar, clear of the video) that its clip is saved and that
  // recording carries on by itself. Stays until it is closed or the feed is back.
  const note = $('#rec-note');
  let waited = null, noteSig = '';  // waited: the slots waiting last time
  function recNote() {
    const all = recWaiting(), list = all.filter(w => !recSeen.has(w.id)), d = S.state.dvr;
    const name = n => S.state.slots[n - 1]?.name || `Feed ${n}`;
    const back = (waited || []).filter(n => !all.some(w => w.slot === n) && d.slots.includes(n));
    waited = all.map(w => w.slot);
    if (back.length) toast(`${back.map(name).join(', ')} 已恢复：正在录制新片段`);
    const others = d.slots.some(n => !all.some(w => w.slot === n));  // (one just coming back is not another feed)
    const sig = list.map(w => `${w.id}/${name(w.slot)}`).join() + (others ? '+' : '');
    if (sig !== noteSig) {
      noteSig = sig;
      if (list.length) {
        const many = list.length > 1, s = list[0].after;
        $('b', note).innerHTML = `录制已暂停<i class="who">：无信号，来自 ${esc(list.map(w => name(w.slot)).join(', '))}</i>`;
        $('.long', note).textContent = `${s && list.every(w => w.after === s) ? `无信号 ${s} 秒：` : ''}${many ? '多段录像' : '一段录像'}已保存，${many ? '画面' : '该画面'}恢复后会自动开始新的一段。${others ? ' 其他画面仍在录制。' : ''}`.replace(/^c/, 'C');
        $('.short', note).textContent = `已保存${many ? '多段' : '一段'}录像，恢复后自动继续。`;
        note.title = `${$('b', note).textContent}. ${$('.long', note).textContent}`;
        $('[data-n=stop]', note).textContent = others ? '保存全部录像' : '保存录像';
        $('[data-n=stop]', note).title = '停止录制，所有片段都会保存';
      }
    }
    note.classList.toggle('hidden', !list.length);
  }
  note.onclick = e => {
    const b = e.target.closest('[data-n]');
    if (!b) return;
    if (b.dataset.n === 'stop') return recBtn.onclick();
    for (const w of recWaiting()) recSeen.add(w.id);
    recNote();
  };
  recBtn.onclick = async () => {
    const d = S.state?.dvr;
    if (!d) return;
    if (d.on && d.error) { location.hash = '#/settings/dvr'; return; }
    if (d.on && S.race?.running && !await ask({title: '比赛中停止录制？', text: '本场比赛余下部分将没有回放。', ok: '停止录制', danger: true})) return;
    const len = recTime();
    recBtn.disabled = true;
    try {
      S.settings = await post('/api/settings', {dvr_on: !d.on});
      toast(d.on ? `录制已停止并保存（${len})` + (isRx() ? '' : '。再次录制后比赛才有回放') : '正在录制所有画面');
      await pollState();
    } catch { toast('无法更改录制设置'); }
    recBtn.disabled = false;
  };
  function hdUpdate() { hdBtn.classList.toggle('btn-primary', !!S.settings.hd); }
  function llUpdate() {
    const ll = S.state?.lowlat || {}, on = ll.slot || 0;
    llBtn.classList.toggle('hidden', !ll.supported);
    llBtn.classList.toggle('btn-primary', !!on);
    const s = on && usedSlots().find(x => x.slot === on);
    const txt = on ? `低延迟：${s?.name || '画面 ' + on} · 停止` : '低延迟';
    const span = llBtn.querySelector('span');
    if (span.textContent !== txt) span.textContent = txt;
    if (ll.error && !on) llBtn.title = '低延迟：' + ll.error;
    const stat = $('#live-llstat', el), solo = $('#live-llsolo', el), box = solo.querySelector('input');
    stat.classList.toggle('hidden', !on);
    const st = on ? (ll.age_ms ? `${ll.age_ms.toFixed(1)} 应用内毫秒 · 最差 ${ll.age_max_ms.toFixed(1)}` : '等待画面') + (ll.fullscreen ? ' · 全屏' : ' · 窗口（按 F11 全屏）') : '';
    if (stat.textContent !== st) stat.textContent = st;
    solo.classList.toggle('hidden', !ll.supported);
    if (document.activeElement !== box) box.checked = !!ll.solo;
  }
  $('#live-llsolo input', el).onchange = async e => {
    try { await post('/api/lowlat', {solo: e.target.checked}); await pollState(); }
    catch { toast('无法更改'); }
  };
  const addSel = $('#live-add', el);
  let addSig = '';
  function fillAdd() {
    const full = usedSlots().length >= 8;
    const sig = S.settings.bands.join('') + '/' + S.channels.length + '/' + full;
    if (sig === addSig || document.activeElement === addSel) return;
    addSig = sig;
    addSel.innerHTML = `<option value="">${full ? '8 个机位已全部占用' : '+ 观看频道…'}</option>` + (full ? '' : channelOptions(0).replace(/ selected/g, ''));
    addSel.value = '';
    addSel.disabled = full;
  }
  addSel.onchange = async () => {
    if (!addSel.value) return;
    const ch = chosen(addSel);
    addSel.value = '';
    addSel.blur();
    try { await post('/api/pilots', {name: '', pilot_id: 0, ...ch}); toast(`正在观看 ${ch.channel}`); await pollState(); }
    catch (err) { toast(err.status === 409 ? '8 个机位已全部占用' : '无法添加画面'); }
  };
  const tilesEl = $('#tiles', el), tiles = new Map();
  let stream = null, streamKey = '';  // one WebSocket for every tile, reopened when the pilots change
  const tileHtml = n => `<canvas></canvas><div class="tile-cap"><span class="tile-n">${n}</span><span class="tile-name"></span><span class="tile-ch"></span></div>
    <div class="tile-ctl"><select class="select tile-sel" title="频道"></select>
      <button class="btn btn-icon tile-fs" title="全屏（按 Esc 退出）"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button></div>
    <div class="tile-laps"></div><div class="tile-msg"></div><div class="tile-foot"></div>`;

  function layout() {
    if (fsFocus && !document.body.classList.contains('immersive')) { fsFocus = false; focus = 0; return update(); }  // left full screen: back to every feed
    const shown = [...tiles.values()].filter(t => !t.hidden);
    const n = shown.length;
    if (!n) return;
    // full screen on one feed: it fills the screen edge to edge (the picture keeps its shape)
    const solo = document.body.classList.contains('immersive') && n === 1;
    tilesEl.classList.toggle('solo', solo);
    if (solo) { tilesEl.style.gridTemplateColumns = ''; tilesEl.style.width = ''; return; }
    const immersiveOn = document.body.classList.contains('immersive');
    // full screen: an 8 px edge all round, the same as the gap between feeds
    const W = immersiveOn ? innerWidth - 16 : tilesEl.clientWidth, H = (immersiveOn ? innerHeight - 16 : innerHeight - tilesEl.getBoundingClientRect().top - 24);
    let best = 1, bw = 0;
    const ar = shown.every(t => t.classList.contains('wide')) ? 16 / 9 : 4 / 3;  // every feed 16:9: wider tiles fit
    for (let c = 1; c <= n; c++) {
      const r = Math.ceil(n / c), w = Math.min((W - (c - 1) * 8) / c, ((H - (r - 1) * 8) / r) * ar);
      if (w > bw) { bw = w; best = c; }
    }
    // full screen, several feeds: a wall centred both ways, a short last row centred under the others
    tilesEl.classList.toggle('wall', immersiveOn);
    const tw = Math.floor(bw);
    if (immersiveOn) {
      tilesEl.style.gridTemplateColumns = '';
      tilesEl.style.width = `${best * tw + (best - 1) * 8}px`;
      tilesEl.style.setProperty('--tw', `${tw}px`);
      return;
    }
    tilesEl.style.width = '';
    tilesEl.style.gridTemplateColumns = `repeat(${best}, ${tw}px)`;
    tilesEl.style.justifyContent = 'center';
  }
  addEventListener('resize', layout);

  function update() {
    const slots = usedSlots();
    fillAdd();
    recUpdate();
    llUpdate();
    hdUpdate();
    antUpdate();
    $('#live-sub', el).textContent = slots.length ? `${slots.length} ${isRx() ? '路画面' : '机位'}${slots.length > 1 ? '' : ''}` : '';
    const want = new Set(slots.map(s => s.slot));
    for (const [n, t] of tiles) if (!want.has(n)) { t.remove(); tiles.delete(n); }
    const key = [...want].join(',');
    if (key !== streamKey) {
      stream?.close();
      streamKey = key;
      stream = key ? video([...want], n => tiles.get(n)?.querySelector('canvas')) : null;
    }
    for (const s of slots) {
      let t = tiles.get(s.slot);
      if (!t) {
        t = document.createElement('div');
        t.className = 'tile';
        t.innerHTML = tileHtml(s.slot);
        t.onclick = () => { focus = focus === s.slot ? 0 : s.slot; update(); };
        const ctl = t.querySelector('.tile-ctl'), sel = t.querySelector('.tile-sel');
        ctl.onclick = e => e.stopPropagation();  // the controls: not "单独显示此画面"
        sel.onchange = async () => {
          const ch = chosen(sel);
          sel.blur();
          try { await post(`/api/pilots/${s.slot}`, ch); toast(`画面 ${s.slot} → ${ch.channel}`); await pollState(); }
          catch { toast('无法更改频道'); }
        };
        t.querySelector('.tile-fs').onclick = () => {
          if (document.body.classList.contains('immersive') && focus === s.slot) { immersive(false); layout(); return; }
          if (focus !== s.slot) fsFocus = true;  // the grid comes back when full screen ends
          focus = s.slot;
          immersive(true);
          update();
        };
        tiles.set(s.slot, t);
        tilesEl.append(t);
      }
      const sel = t.querySelector('.tile-sel'), selSig = s.channel + '/' + s.system + '/' + Math.round(s.mhz) + '/' + S.settings.bands.join('') + '/' + S.channels.length;
      if (sel.dataset.sig !== selSig && document.activeElement !== sel) { sel.dataset.sig = selSig; sel.innerHTML = channelOptions(s.mhz, s.channel, s.system === 'hdzero'); }
      t.hidden = focus && focus !== s.slot && want.has(focus);
      t.classList.toggle('wide', !!s.wide);  // a 16:9 camera: a 16:9 tile
      if (!t.querySelector('.tile-rec')) t.querySelector('.tile-cap').insertAdjacentHTML('beforeend', '<i class="rec-dot tile-rec" title="正在录制"></i>');
      t.querySelector('.tile-rec').classList.toggle('hidden', !S.state.dvr?.slots.includes(s.slot));
      t.querySelector('.tile-name').textContent = s.name;
      t.querySelector('.tile-ch').textContent = `${s.channel} ${Math.round(s.mhz)}`;
      const msg = {paused: '已暂停 · 低延迟', no_signal: '无信号', opening: '正在打开网卡', no_adapter: '无网卡', error: '网卡错误', timing: '仅计时', rotorhazard: 'ROTORHAZARD 计时', usb_wait: 'USB 无画面', usb_error: 'USB 视频错误'}[s.state] || '';
      // not locked, but pictures still arriving (a weak or breaking-up signal): don't cover them with "NO SIGNAL"
      const pics = performance.now() - Number(t.querySelector('canvas').dataset.at || -1e9) < 1500;
      const weak = s.state === 'no_signal' && pics;
      t.querySelector('.tile-msg').textContent = weak ? '' : msg;
      const r = raceOf(s.slot);
      const llPill = S.state?.lowlat?.slot === s.slot ? ' <span class="pill pill-accent plain" title="同时显示在低延迟窗口">低延迟</span>' : '';
      const still = weak && S.settings.show_static, foot = s.state === 'locked' ? `<span class="pill pill-good">${s.fps} fps</span>${llPill}` : still ? '<span class="pill pill-warn">无信号</span>' : weak ? '<span class="pill pill-warn" title="接收机尚未锁定该画面：请靠近一些，或检查频道">信号弱</span>' : '';
      const paused = recWaiting().some(w => w.slot === s.slot) ? '<span class="pill" title="无信号：此前片段已保存，画面恢复后会自动开始新的一段">录制已暂停</span>' : '';
      const fe = t.querySelector('.tile-foot');
      if (fe.dataset.h !== foot + paused) fe.dataset.h = foot + paused, fe.innerHTML = foot + paused;
    }
    if (!slots.length && !$('.empty', el)) tilesEl.insertAdjacentHTML('beforebegin',
      `<div class="card empty"><b>暂无可观看的画面</b>从 <b>+ 观看频道</b> （右上角）立即观看，或使用 <a href="#/setup">新手引导</a> 辅助，或在 ${isRx() ? '<a href="#/pilots">画面</a>页中选择已保存的画面' : '<a href="#/pilots">机位</a>页中选择飞手'} 查看。</div>`);
    if (slots.length) $('.empty', el)?.remove();
    layout();
  }
  const off = onState(update);
  if (S.state) update();
  let alive = true;
  every(250, recShow, () => alive);
  return {unmount() { alive = false; off(); note.classList.add('hidden'); removeEventListener('resize', layout); stream?.close(); }};
};

// ---- virtual cameras (Windows): bit n of settings.vcam_mask lists slot n as "<product> Pilot n" in other programs
const vcamOk = () => !!S.state?.vcam?.supported;
const camName = n => `${S.state?.product || 'Play League'} Pilot ${n}`;
const camOn = n => !!((S.settings.vcam_mask || 0) >> n & 1);
async function setCam(n, on) {
  const m = on ? (S.settings.vcam_mask || 0) | 1 << n : (S.settings.vcam_mask || 0) & ~(1 << n);
  S.settings = await post('/api/settings', {vcam_mask: m});
  await pollState();
  const err = S.state?.vcam?.error;
  toast(err ? `摄像头：${err}` : on ? `“${camName(n)}” 已成为摄像头：重启 Discord / Trackside / OBS 后可见` : `“${camName(n)}” 已从摄像头列表移除`);
}

// ---- Pilots: add, rename, change channel, remove; OBS URLs
views.pilots = el => {
  // Play RX calls them feeds, and sets each feed's gain here (it has no Timing page)
  const rx = isRx(), Noun = rx ? '画面' : '飞手', noun = Noun.toLowerCase();
  el.innerHTML = `
    <div class="view-head"><h1>${rx ? '画面' : '机位'}</h1><span class="sub">${rx ? '每路画面拥有独立的机位、网卡和 OBS 画面源。'
      : '当前每个网卡由谁使用。从你的 <a href="#/roster">飞手列表</a> 中选择飞手（或输入访客名字）；从 <a href="#/events">赛事</a> 加载比赛也会自动填入。每个机位保留其网卡、门调谐和 OBS 画面源。'}</span></div>
    <div class="card"><div class="card-b"><form class="row wide" id="add">
      ${rx ? '' : '<label class="field" style="flex:1;min-width:200px"><span>飞手</span><select class="select" name="pid"></select></label>'}
      <label class="field ${rx ? '' : 'hidden'}" data-guest style="flex:1;min-width:180px"><span>${rx ? '画面名称' : '访客名称'}</span><input class="input" name="name" placeholder="${rx ? '例如： Alex 或 门摄像头' : '例如： Sam'}" maxlength="40"></label>
      <label class="field"><span>频道</span><select class="select" name="ch">${channelOptions(0)}</select></label>
      <div class="field"><span>&nbsp;</span><button class="btn btn-primary">添加${noun}</button></div>
    </form></div></div>
    <div class="sl-list" id="rows"></div>
    <p class="hint">在 OBS 中：来源 → + → <b>浏览器</b>，粘贴${noun}的 URL，宽度 1280，高度 960。机位更换${noun}时 URL 会保留，
    因此 OBS 只需设置一次。${rx ? ' 增益：从 30 dB 开始；<b>自动</b> 会根据最近 20 秒的最强信号设置（请先靠近天线飞行）。' : ' 比赛排名叠加层在 <a href="#/race">比赛</a> 页面。'}</p>`;
  $('#add', el).onsubmit = async e => {
    e.preventDefault();
    const f = e.target;
    try {
      const pid = rx ? 0 : Number(f.pid.value) || 0;
      if (!rx && f.pid.value === '') return toast('请选择飞手（或访客）');
      await post('/api/pilots', {name: f.name.value.trim(), pilot_id: pid, ...chosen(f.ch)});
      f.name.value = '';
      if (!rx) f.pid.value = '';
      f.name.focus();
      pollState();
    } catch (err) { toast(err.status === 409 ? `8 个机位已全部占用` : `无法添加${noun}`); }
  };
  const rows = $('#rows', el);
  let sig = '', list = [];
  // the pilot list: a picker for each slot (choose who flies on that adapter) and for Add
  const pilotOpts = (id, inUse) => `${list.map(p => `<option value="${p.id}" ${p.id === id ? 'selected' : ''} ${inUse.has(p.id) && p.id !== id ? 'disabled' : ''}>${esc(p.name)}${p.callsign ? ` · ${esc(p.callsign)}` : ''}${inUse.has(p.id) && p.id !== id ? '（已占用机位）' : ''}</option>`).join('')}`;
  function fillAdd() {
    if (rx) return;
    const sel = $('#add [name=pid]', el), v = sel.value;
    const inUse = new Set(usedSlots().map(s => s.pilot_id).filter(Boolean));
    sel.innerHTML = `<option value="">请选择…</option>${pilotOpts(0, inUse)}<option value="0">访客（输入名字）</option>`;
    sel.value = v;
  }
  async function loadList() {
    if (rx) return;
    sig = '';
    fillAdd();
    update();
  }
  if (!rx) {
    $('#add [name=pid]', el).onchange = e => {
      const f = e.target.form;
      $('[data-guest]', f).classList.toggle('hidden', e.target.value !== '0');
      const p = list.find(x => String(x.id) === e.target.value);
      if (p?.channel) for (const o of f.ch.options) if (o.value === p.channel) f.ch.value = p.channel;  // their usual channel
    };
  }
  function update() {
    const slots = usedSlots();
    // rebuild only when the set of pilots changes (and not while someone is typing in the table)
    const s = slots.map(p => p.slot + ':' + p.name + ':' + p.pilot_id + ':' + p.mhz + ':' + p.channel + ':' + p.system + ':' + p.gain_db + ':' + p.pin + ':' + (p.pin ? '' : p.adapter) + ':' + p.video + ':' + p.shape).join('|') + '/' + CAPTURES.map(c => c.id).join(',') + '/' + S.settings.bands.join('') + '/' + list.length +
      '/' + (S.state?.adapters || []).map(a => a.id + '=' + a.label).join(',');
    const inUse = new Set(slots.map(p => p.pilot_id).filter(Boolean));
    if (s !== sig && !editing(rows)) {
      sig = s;
      if (!editing($('#add', el))) fillAdd();
      // a card per slot: who (and their status) along the top, then Radio (channel, video, adapter, diversity),
      // Timing (quad) and Outputs (camera, OBS URL) side by side, stacking on a narrow window
      // every field: its name over one 30 px control, on the same rows in every section, so the controls line up across a card
      const fld = (label, html, title, tag = 'label') => `<${tag} class="sl-f"${title ? ` title="${title}"` : ''}><span>${label}</span>${html}</${tag}>`;
      rows.innerHTML = slots.length ? slots.map(p => `<div class="card sl-card${rx ? ' rx' : ''}" data-slot="${p.slot}">
        <div class="sl-head"><div class="sl-h1"><span class="rc-slot sl-n" title="机位 ${p.slot}">${p.slot}</span>
          <div class="sl-who">${rx ? `<input class="input" data-k="name" value="${esc(p.name)}" maxlength="40" title="画面名称">`
            : `<select class="select" data-k="pid" title="谁使用该网卡">${pilotOpts(p.pilot_id, inUse)}
              <option value="0" ${p.pilot_id ? '' : 'selected'}>访客</option></select>
              ${p.pilot_id ? '' : `<input class="input" data-k="name" value="${esc(p.name)}" maxlength="40" placeholder="访客名称">`}`}</div></div>
          <div class="sl-state" data-k="state"></div>
          <div class="sl-acts">${p.video ? '' : `<button class="btn btn-sm btn-ghost" data-act="record" title="保存 ${recSecs(p)} 秒${recSecs(p) === 1 ? '' : ''} 的该机位双天线原始射频信号（${recSecs(p) === 1 ? '约 320' : '约 480'} MB）到 rec 文件夹。${p.system === 'hdzero' ? '例如 HDZero 飞行器不出画面时，可把文件发给我们，以便让解码器适配其格式。' : '画面开始破碎时按下：这些文件便于我们针对你的实际信号比较降噪方案。'}">录制信号</button>`}<button class="btn btn-sm" data-act="remove" title="从机位 ${p.slot} 移除">移除</button></div></div>
        <div class="sl-body">
          <section class="sl-sec sl-radio"><div class="rc-sec-h">射频</div><div class="sl-grid">
            ${fld('制式', `<select class="select" data-k="system"><option value="analog" ${p.system === 'hdzero' ? '' : 'selected'}>模拟</option><option value="hdzero" ${p.system === 'hdzero' ? 'selected' : ''}>HDZero</option></select>`, '飞手使用的图像制式。HDZero：仅支持竞速频段频道，以 40 MS/s 解码（每路 HDZero 约占一个 CPU 核心）。')}
            ${fld('频道', `<select class="select" data-k="mhz">${channelOptions(p.mhz, p.channel, p.system === 'hdzero')}</select>`)}
            ${fld('视频', `<select class="select" data-k="video">${videoOpts(p)}</select>`, '来自网卡的视频，或来自 USB 视频接收机 / 采集卡（频道在接收机上设置）。使用 USB 视频时，网卡仅用于圈速计时（使用 RotorHazard 时无需网卡）。')}
            ${fld('网卡', `<select class="select" data-k="adapter">${adapterOpts(p)}</select>`, '该机位使用哪块网卡。自动：选择空闲网卡。可在“网卡与扫描”中命名网卡。')}
            ${fld('<span data-k="abhow">双天线</span>', '<span class="sl-val" data-k="abinfo"></span>', '双天线同时使用：分集或融合，在实时画面页选择')}
            ${fld('画面', `<select class="select" data-k="shape"><option value="0" ${p.shape ? '' : 'selected'}>自动</option><option value="1" ${p.shape === 1 ? 'selected' : ''}>4:3</option><option value="2" ${p.shape === 2 ? 'selected' : ''}>16:9</option></select>`, '摄像头的画面比例。16:9：16:9 摄像头把画面压进 4:3 帧，显示时在同一框内以 16:9 呈现并加上下黑边。自动：摄像头发送宽屏信号（PAL WSS / NTSC ID-1；HDZero 发射机始终发送）时用 16:9。许多模拟 FPV 摄像头不发送：此时请手动选 16:9。')}
            ${rx ? fld('增益', `<div class="row tight" style="flex-wrap:nowrap"><input class="input num" data-k="gain" type="number" min="0" max="45" step="1" value="${p.gain_db < 0 ? 30 : p.gain_db}" style="width:64px"><span class="faint">dB</span><button class="btn btn-sm btn-ghost" data-act="autogain" title="根据最近 20 秒的最强信号设置">自动</button></div>`) : ''}
          </div></section>
          ${rx ? '' : `<section class="sl-sec"><div class="rc-sec-h">圈速计时</div><div class="sl-grid one">
            ${fld('飞行器', p.pilot_id ? `<div class="sl-qp" data-qp-slot="${p.slot}"></div>` : '<span class="faint sl-val">访客：无飞行器</span>', '该飞手驾驶的飞行器：其门计时（以及 RotorHazard 等级）随飞行器保存', 'div')}
            ${fld('门', `<div class="sl-val"><a class="btn btn-sm" href="#/timing/${p.slot}">调谐门</a></div>`, '', 'div')}</div></section>`}
          <section class="sl-sec"><div class="rc-sec-h">输出</div><div class="sl-grid one">
            ${fld('OBS 浏览器来源', `<div class="sl-val sl-url"><span class="mono" title="${esc(p.url)}">${esc(String(p.url).split('/').slice(3).map(x => '/' + x).join(''))}</span><button class="btn btn-sm" data-act="copy" title="复制 ${esc(p.url)}">复制</button></div>`, '', 'div')}
            ${vcamOk() ? fld('摄像头', '<div class="sl-val sl-cam"><input type="checkbox" class="switch" data-k="cam"><span class="faint" data-k="camname"></span></div>', `Listed as “${esc(camName(p.slot))}” in Discord, FPV Trackside, OBS and other programs (restart them to see a new one)`) : ''}</div></section>
        </div>
      </div>`).join('') : `<div class="card empty"><b>暂无${noun}</b>请在上方添加第一个。</div>`;
      // each pilot's quad (their gate timing), picked here too
    }
    for (const p of slots) {
      const tr = rows.querySelector(`.sl-card[data-slot="${p.slot}"]`);
      if (!tr) continue;
      const gl = p.glitches, gh = statePill(p) + (p.video_error || p.video_format ? `<div class="faint" style="font-size:var(--fs-xs);margin-top:2px;max-width:260px;white-space:normal">${esc(p.video_error || p.video_format)}</div>` : '') + (p.share_note ? `<div class="faint" style="font-size:var(--fs-xs);margin-top:2px;max-width:260px;white-space:normal">${esc(p.share_note)}</div>` : '') + (gl && (gl.restarts || gl.rephases || gl.lost) ? `<div class="faint" style="font-size:var(--fs-xs);margin-top:2px" title="自网卡打开以来。USB 重启：视频流暂停后重新开始。重新同步：画面跳变后解码器追上。丢失：画面丢失后重新找到。每种情况都表现为短暂的撕裂或滚动。">USB 重启 ${gl.restarts} 次 · 重新同步 ${gl.rephases} 次${gl.lost ? ` · 丢失 ${gl.lost} 次` : ''}</div>` : '');
      const sc = tr.querySelector('[data-k=state]');
      if (sc.innerHTML !== gh) sc.innerHTML = gh;
      const how = tr.querySelector('[data-k=abhow]'), hw = S.settings.antennas === 'fusion' && p.system !== 'hdzero' ? '融合' : '分集';
      if (how.textContent !== hw) how.textContent = hw;
      const ai = tr.querySelector('[data-k=abinfo]'), h = abInfo(p);
      if (ai.innerHTML !== h) ai.innerHTML = h;
      const ao = tr.querySelector('[data-k=shape] option[value="0"]'), at = p.wide_signal === 1 ? '自动 · 16:9' : p.wide_signal === 0 ? '自动 · 4:3' : '自动';
      if (ao && ao.textContent !== at) ao.textContent = at;  // what the camera's widescreen signal says
      const cam = tr.querySelector('[data-k=cam]');
      if (cam && document.activeElement !== cam) {
        cam.checked = camOn(p.slot);
        const t = cam.checked ? camName(p.slot) : '关闭', cn = tr.querySelector('[data-k=camname]');
        if (cn.textContent !== t) cn.textContent = t;
      }
    }
  }
  rows.addEventListener('change', async e => {
    const tr = e.target.closest('.sl-card'), k = e.target.dataset.k;
    if (!tr || !k) return;
    const n = tr.dataset.slot;
    if (k === 'gain') await post(`/api/gate/${n}`, {gain_db: Math.max(0, Math.min(45, Number(e.target.value) || 0))});
    else if (k === 'cam') {
      await setCam(Number(n), e.target.checked);
      e.target.blur();
    }
    else if (k === 'video') {
      await post(`/api/pilots/${n}`, {video: e.target.value});
      const c = CAPTURES.find(x => x.id === e.target.value);
      toast(!c ? `机位 ${n}：视频来自网卡` : c.net ? `机位 ${n}：视频来自画面节点 ${c.name}（它自行调谐到 ${S.state.slots[n - 1].channel}）` : `机位 ${n}：视频来自 ${c.name}。请自行将接收机设为 ${S.state.slots[n - 1].channel}。`);
    }
    else if (k === 'system') {
      await post(`/api/pilots/${n}`, {system: e.target.value});
      await pollState();
      const sl = S.state.slots[n - 1];
      toast(e.target.value === 'hdzero' ? `机位 ${n}：HDZero ${sl.channel}` : `机位 ${n}：模拟视频`);
    }
    else if (k === 'shape') {
      await post(`/api/pilots/${n}`, {shape: Number(e.target.value)});
      toast(`机位 ${n}：画面 ${['自动（摄像机指示 16:9 时）', '4:3', '16:9'][Number(e.target.value)]}`);
    }
    else if (k === 'adapter') {
      await post(`/api/pilots/${n}`, {adapter: e.target.value});
      toast(e.target.value ? `机位 ${n} 使用 ${adapterName(e.target.value)}` : `机位 ${n}：任意空闲网卡`);
    }
    else if (k === 'pid') {
      const id = Number(e.target.value);
      const p = list.find(x => x.id === id), cur = S.state.slots[n - 1].channel;
      // their usual channel too, unless a heat is loaded (the heat planned the channels)
      const usual = p?.channel && p.channel !== cur && !S.state?.heat ? S.channels.find(c => c.name === p.channel) : null;
      await post(`/api/pilots/${n}`, usual ? {pilot_id: id, mhz: usual.mhz, channel: usual.name} : {pilot_id: id});
      if (p) toast(`${p.name} 已分配到机位 ${n}${usual ? ` on their usual channel ${usual.name}` : p.channel && p.channel !== cur ? ` (their usual channel is ${p.channel})` : ''}`);
    }
    else await post(`/api/pilots/${n}`, k === 'mhz' ? chosen(e.target) : {name: e.target.value.trim()});
    sig = '';
    pollState();
  });
  rows.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('input')) e.target.blur(); });
  // the device list again when a picker opens (a receiver plugged in since)
  rows.addEventListener('focusin', e => { if (e.target.dataset.k === 'video') loadCaptures().then(() => { const v = e.target.value; const p = S.state.slots[e.target.closest('.sl-card').dataset.slot - 1]; e.target.innerHTML = videoOpts(p); e.target.value = v; }); });
  rows.addEventListener('click', async e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const n = b.closest('.sl-card').dataset.slot, p = S.state.slots[n - 1];
    if (b.dataset.act === 'copy') copy(p.url);
    if (b.dataset.act === 'autogain') {
      const g = await post(`/api/gate/${n}/autogain`);
      toast(`${p.name}: gain ${g.gain_db} dB`);
      sig = '';
      setTimeout(pollState, 300);
    }
    if (b.dataset.act === 'record') {
      // raw IQ of both antennas (40 MS/s: ~160 MB a second each, 20 MS/s half of that) -> rec\pilotN-<time>.cs16 / _b.cs16 / .json, then show the folder
      let r;
      const secs = recSecs(p);
      try { r = await post(`/api/record/${n}`, {seconds: secs}); } catch { toast(`Slot ${n}：网卡尚未收到信号`); return; }
      b.disabled = true;
      b.textContent = '录制中…';
      setTimeout(async () => {
        b.disabled = false;
        b.textContent = '录制信号';
        toast(`Slot ${n}：信号已保存为 ${String(r.file).split('/').pop()} （含 _b.cs16 与 .json）至 ${r.folder}`);
        try { await post('/api/record/open'); } catch {}
      }, 3000 + 1000 * secs);
    }
    if (b.dataset.act === 'remove' && confirm(`将 ${p.name} 从机位 ${n} 移除？`)) {
      try { await post(`/api/pilots/${n}/remove`); } catch { toast('请等待网卡打开完成'); }
      pollState();
    }
  });
  const off = onState(update), offL = onLeague(loadList);
  if (S.state) update();
  loadList();
  loadCaptures().then(() => { sig = ''; if (S.state) update(); });
  return {unmount() { off(); offL(); }};
};

function setHtml(box, html) { if (box.dataset.html !== html) { box.dataset.html = html; box.innerHTML = html; } }

// ---- Adapters & scan
views.adapters = (el, sub) => {
  const driverHelp = S.state?.platform === 'windows';
  el.innerHTML = `
    <div class="view-head"><h1>网卡与扫描</h1></div>
    <div class="grid-2"><div>
      <div class="card"><div class="card-h"><h3>网卡</h3><div class="spacer"></div><button class="btn btn-sm" id="rescan">重新扫描 USB</button></div>
        <div class="card-b flush"><table class="table"><thead><tr><th>USB 接口</th><th>名称</th><th>网卡</th><th>链路</th><th>使用者</th></tr></thead><tbody id="ad"></tbody></table></div></div>
      <div class="card"><div class="card-h"><h3>查找图传信号</h3><span class="faint">用空闲网卡扫描 5.3–6.0 GHz</span><div class="spacer"></div>
        <button class="btn btn-sm btn-primary" id="scan">扫描频段</button></div>
        <div class="card-b flush"><table class="table"><thead><tr><th>频道</th><th class="r">MHz</th><th>画面</th><th class="r">SNR</th><th></th></tr></thead><tbody id="found"></tbody></table></div></div>
    </div><div class="card"><div class="card-h"><h3>网卡设置</h3></div><div class="card-b hint" style="line-height:1.7">
      <b style="color:var(--text)">仅支持 RTL8812BU</b> （例如 TP-Link Archer T4U v3）。请插入 <b style="color:var(--text)">USB 3</b> 接口，每个 USB 控制器最多两块。<br><br>
      每块网卡都需要 <b style="color:var(--text)">WinUSB</b> 驱动。插上网卡后从开始菜单运行 <b style="color:var(--text)">${esc(S.state?.product || 'Play League')} - Set up adapters</b> ，然后拔下并重新插入网卡，再点击“重新扫描 USB”。（手动方式：Zadig → Options → List All Devices，选择网卡、WinUSB、Replace Driver。）<br><br>
      ${driverHelp ? `<b style="color:var(--text)">Windows 更新后无法工作？</b>若网卡显示<b style="color:var(--text)">驱动错误</b>或<b style="color:var(--text)">USB 2 · 速度太慢</b>，可能是 Windows Update 给它装上了 Realtek Wi-Fi 驱动。<a href="#/adapters/driver">如何检查并修复</a><br><br>` : ''}
      天线 1（A 路）提供画面；开启分集（设置 → 接收机）后天线 2（B 路）加入合成。<br><br>
      <b style="color:var(--text)">名称</b>（例如“桌面左侧”）便于在画面页选择网卡。Windows 仅通过
      所插 USB 接口区分网卡，因此名称与接口绑定：请将同一块网卡固定插在同一接口。</div></div></div>
    ${driverHelp ? `<div class="card" id="drv-help"><div class="card-h"><h3>Windows 更新后网卡无法工作</h3><div class="spacer"></div>
      <button class="btn btn-sm" id="drv-copy" title="粘贴到记事本用：中途需关闭应用">复制全部步骤</button></div><div class="card-b drv-help" id="drv-body"></div></div>` : ''}`;
  if (driverHelp) {
    $('#drv-help', el).addEventListener('click', copyClick);
    $('#drv-copy', el).onclick = async () => {
      const t = driverStepsText();
      try { await navigator.clipboard.writeText(t); toast('步骤已复制：请粘贴到记事本'); } catch { prompt('请复制：', t); }
    };
  }
  $('#rescan', el).onclick = () => post('/api/adapters/rescan').then(pollState);
  // naming an adapter (a USB port: the name stays with the port, whichever adapter is plugged into it)
  $('#ad', el).addEventListener('change', async e => {
    const id = e.target.dataset.name;
    if (id === undefined) return;
    await post('/api/adapters/name', {id, name: e.target.value.trim()});
    toast(e.target.value.trim() ? `端口 ${id}："${e.target.value.trim()}"` : `端口 ${id}：名称已清除`);
    pollState();
  });
  $('#ad', el).addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('input')) e.target.blur(); });
  $('#scan', el).onclick = () => post('/api/scan').then(pollState);
  $('#found', el).addEventListener('click', async e => {
    const b = e.target.closest('[data-mhz]');
    if (!b) return;
    const name = prompt((isRx() ? '画面' : '飞手') + ' 名称（' + b.dataset.name + '）？', '');
    if (name === null) return;
    try { await post('/api/pilots', {name, mhz: Number(b.dataset.mhz), channel: b.dataset.ch}); toast(isRx() ? '画面已添加' : '飞手已添加'); pollState(); } catch { toast('8 个机位已全部占用'); }
  });
  function update() {
    const st = S.state;
    const drv = $('#drv-body', el), drvSig = driverFiles().join();
    if (drv && drv.dataset.sig !== drvSig) drv.dataset.sig = drvSig, drv.innerHTML = driverSteps();
    const adSig = JSON.stringify(st.adapters) + st.usb_busy;
    if ($('#ad', el).dataset.sig !== adSig && !editing($('#ad', el))) {
    $('#ad', el).dataset.sig = adSig;
    $('#ad', el).innerHTML = st.adapters.length ? st.adapters.map(a => `<tr><td class="mono">${esc(a.id)}</td>
      <td><input class="input inline" data-name="${esc(a.id)}" value="${esc(a.label || '')}" placeholder="例如：桌面左侧" maxlength="40" style="min-width:120px"></td><td>${esc(a.name)}</td>
      <td>${a.driver ? `<span class="pill pill-bad" title="Windows Update 为这块网卡安装了自带的 Wi-Fi 驱动（${esc(a.driver)}）：修复步骤见本页下方">驱动错误</span>`
        : a.usb3 ? '<span class="pill pill-good">USB 3</span>' : '<span class="pill pill-bad">USB 2 · 速度太慢</span>'}</td>
      <td>${a.user === '空闲' ? '<span class="faint">空闲</span>' : esc(a.user)}</td></tr>`).join('')
      : `<tr><td colspan="5"><div class="empty"><b>${st.usb_busy ? '正在查找网卡…' : '未找到网卡'}</b>${st.usb_busy ? '' : '请检查 WinUSB 驱动和 USB 3 端口，然后重新扫描。'}</div></td></tr>`;
    }
    $('#rescan', el).disabled = st.usb_busy;
    const sc = st.scan;
    const btn = $('#scan', el);
    btn.disabled = sc.running || !sc.spare;
    btn.textContent = sc.running ? `正在扫描 ${sc.step + 1} / ${sc.steps || '…'}` : '扫描频段';
    btn.title = sc.spare ? '' : '所有网卡均被飞手占用';
    $('#found', el).innerHTML = sc.found.length ? sc.found.map(f => `<tr><td><b>${esc(f.name || '）？')}</b></td><td class="r">${f.mhz.toFixed(1)}</td>
      <td>${esc(f.std)}</td><td class="r">${f.snr.toFixed(0)} dB</td>
      <td class="r"><button class="btn btn-sm" data-mhz="${f.mhz}" data-ch="${esc(f.name)}" data-name="${esc(f.name || f.mhz.toFixed(0))}">${isRx() ? '添加画面' : '添加飞手'}</button></td></tr>`).join('')
      : `<tr><td colspan="5"><div class="empty">${sc.running ? '扫描中…' : sc.spare ? '尚未扫描。' : '扫描需要一个未被飞手占用的网卡。'}</div></td></tr>`;
  }
  const off = onState(update);
  if (S.state) update();
  if (sub === 'driver') $('#drv-help', el)?.scrollIntoView({block: 'start'});
  return {unmount: off};
};

// ---- Settings
// ---- OBS: every source Play League offers (what it is, its size, a copy button, a live preview), and the scenes
// (switch from here; automatic switching follows the race). Scene control needs the Play League window on the race
// PC (it alone can read the saved OBS password).
views.obs = el => {
  const rx = isRx(), base = location.origin;
  let alive = true, current = '', sig = '';
  el.innerHTML = `
    <div class="view-head"><h1>OBS</h1><span class="sub">所有可放入 OBS 的内容：每路画面作为一个来源。</span></div>
    <div class="card"><div class="card-h"><h3>来源</h3><div class="spacer"></div><span class="faint">OBS：来源 → + → 浏览器，粘贴 URL，设置所示尺寸</span></div>
      <div class="card-b flush" id="o-src"></div></div>
    <p class="hint">原始视频（<span class="mono">/feed/N.mjpg</span>）为 720 × 480，像素非正方形（HDZero 飞手为 960 × 720，已是 4:3）：在 OBS 中右键 → 变换 →
    编辑变换 → 边界框类型 <b>拉伸至边界</b>，4:3。每个来源请右键 → 缩放过滤 → <b>Lanczos</b>。</p>`;

  // ---------------- sources
  const pick = {};
  try { Object.assign(pick, JSON.parse(localStorage.getItem('obs.pick') || '{}')); } catch { /* none */ }
  // what each source shows (the options build its URL; OBS needs the URL copied again after a change)
  const qs = o => { const s = Object.entries(o).filter(([, v]) => v != null).map(([k, v]) => `${k}=${v}`).join('&'); return s ? '）？' + s : ''; };
  const pilotOpts = () => qs({name: pick.pname === false ? 0 : null, laps: pick.plaps === false ? 0 : null, slot: pick.pslot ? 1 : null});
  const chk = (k, label, on) => `<label class="row tight"><input type="checkbox" class="switch" data-pick="${k}" ${on ? 'checked' : ''}><span>${label}</span></label>`;
  const sources = () => {
    const out = [];
    const feeds = usedSlots();
    for (const s of feeds) out.push({group: rx ? '画面' : '飞手画面', key: 'p' + s.slot, title: `${esc(s.name)} <span class="faint">${esc(s.channel)}</span>`,
      what: rx ? '该画面的视频。' : '该机位的视频，带飞手名牌和圈数计数器。飞手更换时 URL 保留在机位上。',
      path: `/pilot/${s.slot}${rx ? '' : pilotOpts()}`, size: '1440 × 1080', aspect: '4 / 3',
      opt: rx ? '' : `<div class="row" style="gap:6px 16px;flex-wrap:wrap">${chk('pname', '名牌', pick.pname !== false)}${chk('plaps', '圈数计数', pick.plaps !== false)}${chk('pslot', '机位编号', !!pick.pslot)}
        <span class="faint">（所有飞手画面）</span></div>`});
    for (const s of usedSlots()) out.push({group: '原始视频', key: 'r' + s.slot, title: `${esc(s.name)} <span class="faint">${esc(s.channel)}</span>`,
      what: '仅画面，Motion JPEG 格式（用于 OBS 媒体源或其他软件）。<span class="mono">/snapshot/' + s.slot + '.jpg</span> 为单帧画面。',
      path: `/feed/${s.slot}.mjpg`, size: '720 × 480 → 拉伸为 4:3', raw: true});
    return out;
  };
  const open = new Set();
  function drawSources() {
    const list = sources();
    const s = list.map(x => x.key + x.path).join('|') + [...open].join(',');
    if (s === sig) return;
    sig = s;
    let html = '', g = '';
    for (const x of list) {
      if (x.group !== g) { g = x.group; html += `<div class="o-group">${esc(g)}</div>`; }
      const url = base + x.path;
      html += `<div class="o-src" data-key="${x.key}"><div class="o-main"><div class="o-t">${x.title}</div><div class="o-what">${x.what}</div>
          ${x.opt ? `<div class="o-opt">${x.opt}</div>` : ''}
          <div class="o-url"><span class="mono o-urlbox" title="${esc(url)}">${esc(url)}</span><span class="o-size">${x.size}</span><button class="btn btn-sm" data-copy="${esc(url)}">复制</button>
            ${x.raw ? '' : `<button class="btn btn-sm btn-ghost" data-prev="${x.key}">${open.has(x.key) ? '隐藏预览' : '预览'}</button>`}</div></div>
        ${open.has(x.key) ? `<div class="o-prev${x.aspect ? ' 路画面' : ''}"><iframe src="${esc(x.path)}" title="预览" loading="lazy"></iframe></div>` : ''}</div>`;
    }
    $('#o-src', el).innerHTML = html || '<div class="empty" style="padding:var(--s4)">暂无来源：请在' + (rx ? '画面页添加一路画面' : '机位页添加一名飞手') + ' page.</div>';
  }
  $('#o-src', el).addEventListener('click', e => {
    const c = e.target.closest('[data-copy]');
    if (c) { copy(c.dataset.copy).then(() => toast('已复制：请粘贴到 OBS 浏览器来源')); return; }
    const p = e.target.closest('[data-prev]');
    if (p) { open.has(p.dataset.prev) ? open.delete(p.dataset.prev) : open.add(p.dataset.prev); drawSources(); }
  });
  $('#o-src', el).addEventListener('change', e => {
    const k = e.target.dataset.pick;
    if (!k) return;
    pick[k] = e.target.type === 'checkbox' ? e.target.checked : k === 'top' ? Math.max(3, Math.min(32, Number(e.target.value) || 10)) : e.target.value;
    try { localStorage.setItem('obs.pick', JSON.stringify(pick)); } catch { /* private window */ }
    drawSources();
  });
  const off = onState(drawSources);
  drawSources();
  return {unmount() { alive = false; off(); obsShow = () => {}; }};
};

const SETTINGS_SECTIONS = [
  ['receivers', '接收机', '频段、采样率、分集 / 融合、调谐', ''],
  ['picture', '画面', '平滑扫描线、OSD 边缘、闪烁修复、梳状滤波', ''],
  ['obs', '视频输出', 'FPV Trackside、摄像头', ''],
  ['dvr', '录制', '录像机：文件夹、画质、磁盘上限', ''],
  ['data', '网络', '其他设备', ''],
];
views.settings = (el, arg) => {
  const sections = SETTINGS_SECTIONS.filter(x => !(isRx() && x[3]));
  let sec = sections.some(x => x[0] === arg) ? arg : (() => { try { return localStorage.getItem('settings.sec'); } catch { return null; } })();
  if (!sections.some(x => x[0] === sec)) sec = sections[0][0];
  el.innerHTML = `
    <div class="view-head"><h1>设置</h1><span class="sub">保存在本机，除特别说明外均立即生效。</span><div class="spacer"></div>
      <a class="btn" href="#/setup" title="重新运行首次使用引导：网卡、第一路画面、画面设置及用途">新手引导</a></div>
    <div class="set-layout"><nav class="set-nav" id="set-nav">${sections.map(([k, t, d, c]) => `<a href="#/settings/${k}" data-sec="${k}" class="${c}">
        <b>${t}</b><span>${d}</span></a>`).join('')}</nav>
    <div class="set-body">
    <div class="card" data-sec="receivers"><div class="card-h"><h3>频道</h3></div><div class="card-b" style="padding-top:0;padding-bottom:0">
      <div class="setting"><div><div class="setting-t">可用频段</div>
        <div class="setting-d">频道选择器中提供的频段。关闭某频段后，已使用该频段的飞手仍会保留其频道。</div></div>
        <div id="bands"></div></div>
    </div></div>
    <div class="card" data-sec="receivers"><div class="card-h"><h3>接收机</h3></div><div class="card-b" style="padding-top:0;padding-bottom:0">
      <div class="setting"><div><div class="setting-t">采样率</div>
        <div class="setting-d"><b>20 MS/s</b>（推荐）：在 Windows 上稳定传输不丢帧；采集频道周围约 18 MHz。
        <b>40 MS/s</b>：约 35 MHz，对频偏较大的图传余量更大，但需要暂停时间始终不超过约 0.2 ms 的 USB 接口；
        在许多 Windows 电脑上约每秒断流一次。适用于所有接收机，立即生效。</div></div>
        <select class="select" data-s="msps"><option value="20">20 MS/s</option><option value="40">40 MS/s</option></select></div>
      <div class="setting"><div><div class="setting-t">分集 / 融合</div>
        <div class="setting-d">同時使用每块网卡的两根天线。 <b>分集</b>：A 与 B 合成一路更干净的信号
        画面，一根天线信号衰落时可由另一根补上。 <b>融合</b>：每根天线先分别降噪，
        有助于弱信号以及墙面、地面反射；信号强时会自动减弱处理。
        <b>单天线</b>：仅使用天线 A。前两项需为每块网卡安装两根视频天线。HDZero 无论选哪项都会自行合成
        两根天线。实时画面页也可选择。
        每块网卡的 CPU 占用：分集约 10% 单核，融合最高约 20%。适用于所有接收机，立即生效。</div></div>
        <select class="select" data-s="antennas" data-t="str">${ANT_OPTIONS}</select></div>
      <div class="setting"><div><div class="setting-t">在频道旁调谐</div>
        <div class="setting-d">每块网卡会在所属飞手频道旁偏移约 4 MHz 调谐。芯片会滤掉调谐中心处的信号，而在频道中心处那恰好是画面的黑电平，结果是
        
        左侧出现条纹和淡重影。开启（推荐）可避开该问题。适用于所有接收机，立即生效。
        </div></div>
        <input type="checkbox" class="switch" data-s="offset_tune"></div>
      <div class="setting"><div><div class="setting-t">USB 3 恢复 <span class="pill pill-warn">新增</span></div>
        <div class="setting-d">在某些 USB 3 接口（多见于较旧的笔记本）上，网卡的 USB 链路会偶尔锁死，导致
        画面中断几秒。开启（推荐）：本机首次出现锁死后，网卡会自行恢复，
        通常不会丢画面；迟到的数据块会被跳过，而不必重启
        视频流。若某块网卡开启后反而更差，请关闭此项。在下次开始视频流时生效。</div></div>
        <input type="checkbox" class="switch" data-s="usb3_recovery"></div>
      <div class="setting"><div><div class="setting-t">多核分摊解码 <span class="pill pill-warn">新增</span></div>
        <div class="setting-d">适合性能较弱的电脑（Intel N100、赛扬或较旧笔记本）：每路画面的解码工作分摊到更多 CPU 核心，
        而不是由一个核心承担大部分。若画面卡顿或日志中
        <span class="mono">decode</span> 接近 100%，请开启此项。画面内容相同，仅延迟零点几毫秒。在性能较强的电脑上
        无影响，立即生效。</div></div>
        <input type="checkbox" class="switch" data-s="two_core"></div>
      <div class="setting" id="usbcheck-row"><div style="flex:1"><div class="setting-t">USB 检测</div>
        <div class="setting-d">持续监测所有已打开网卡 20 秒，报告视频流到达比例、所连接的 USB 控制器，
        以及电脑是否使用电池供电。不会中断任何画面：检测在网卡运行时进行，
        因此请先为每块网卡设置频道。若网卡频繁断流，可复制报告发给我们。
        为获得最佳结果：笔记本请接电源，Windows 电源模式设为“最佳性能”。</div>
        <div id="usbcheck-out" class="stack" style="margin-top:8px"></div></div>
        <div class="row" style="gap:6px"><button class="btn btn-sm" id="usbcheck-go">运行检测</button>
        <button class="btn btn-sm" id="usbcheck-copy" hidden>复制报告</button></div></div>
    </div></div>
    <div class="card" data-sec="picture"><div class="card-h"><h3>画面</h3><div class="spacer"></div><span class="faint">适用于所有接收机，立即生效；不增加帧延迟</span></div><div class="card-b" style="padding-top:0;padding-bottom:0">
      <div class="setting"><div><div class="setting-t">清晰 OSD</div>
        <div class="setting-d">更清晰的 OSD 文字。画面静止时（主要是 OSD），隔行半帧之间的行采用另一半帧的真实行，而不是插值补齐，
        
        运动部分仍按原方式插值。同时去除文字周围的彩色镶边。仅使用已显示的画面：无延迟，立即生效。
        </div></div>
        <input type="checkbox" class="switch" data-s="sharp_osd"></div>
      <div class="setting"><div><div class="setting-t">更清晰的画面 <span class="pill pill-warn">新增</span></div>
        <div class="setting-d">减少接收机与本机应用窗口、OBS 之间的压缩：色彩边缘更干净，
        块状伪影更少。约增加 1 毫秒延迟和少量 CPU 占用。网络中的手机和其他电脑
        仍使用较小的画面。电脑较慢时请关闭。立即生效。</div></div>
        <input type="checkbox" class="switch" data-s="sharp_feeds"></div>
      <div class="setting"><div><div class="setting-t">HDZero 画面修复 <span class="pill pill-warn">新增</span></div>
        <div class="setting-d">HDZero 不发送纠错数据，弱信号表现为闪烁的噪点方块。开启：受损的方块会保留前一刻的内容（或由周围像素填补），
        
        仅使用已显示的画面：无延迟。关闭：完全按收到的内容显示每个方块。立即生效。</div></div>
        <input type="checkbox" class="switch" data-s="hdz_clean"></div>
      <div class="setting"><div><div class="setting-t">平滑线条</div>
        <div class="setting-d">模拟视频每次只发送隔行的一行。关闭：这些行各显示两次（边缘呈阶梯状，并有轻微上下闪烁）。
        开启：每行放在正确位置，行间沿边缘插值补齐。斜线更平滑、画面更稳定，无延迟，立即生效。
        </div></div>
        <input type="checkbox" class="switch" data-s="smooth_lines"></div>
      <div class="setting"><div><div class="setting-t">无信号时显示雪花</div>
        <div class="setting-d">无信号时，模拟画面显示接收机自身的雪花，如同眼镜一样，便于观察弱信号何时出现或消失。
        适用于画面显示的所有位置：实时画面、OBS、低延迟窗口。关闭：黑屏并显示“无信号”。
        HDZero 为数字信号，没有雪花：仍显示“无信号”。立即生效。</div></div>
        <input type="checkbox" class="switch" data-s="show_static"></div>
      <div class="setting"><div><div class="setting-t">清晰 OSD 边缘</div>
        <div class="setting-d">自适应梳状滤波（NTSC，且开启梳状滤波时）：OSD 文字等黑白锐利边缘
        不再出现彩虹镶边或淡光晕。若上一行明显不同，则该处回退到
        较简单的滤波，并逐行分离色度。不增加延迟，立即生效。</div></div>
        <input type="checkbox" class="switch" data-s="acomb"></div>
      <div class="setting"><div><div class="setting-t">闪烁修复</div>
        <div class="setting-d">适用于单天线弱信号：黑白噪点（信号瞬间丢失处）
        由前后画面修补，严重断行由上下相邻行重绘。
        开启分集 / 融合或信号强时效果很小，建议关闭。不增加延迟，立即生效。</div></div>
        <input type="checkbox" class="switch" data-s="repair"></div>
      <div class="setting"><div><div class="setting-t">梳状滤波（NTSC）</div>
        <div class="setting-d">利用前一行分离色度与亮度：边缘后无回声环。关闭：使用经典
        陷波滤波器。适用于所有接收机，立即生效。</div></div>
        <input type="checkbox" class="switch" data-s="comb"></div>
    </div></div>
    <div class="card" data-sec="obs" id="ts-card"><div class="card-h"><h3>FPV Trackside</h3><div class="spacer"></div><span class="pill" id="ts-pill"></span></div>
      <div class="card-b" style="padding-top:0;padding-bottom:0">
      <div class="setting"><div><div class="setting-t">把画面送到 FPV Trackside</div>
        <div class="setting-d">每名飞手的画面作为独立视频流送往 Trackside。在 Trackside 中：<b>Video Setup → Add → RTMP Server</b>，
        每名飞手添加一次，保留其建议端口：第一个（19301）对应飞手 1，下一个（19302）对应飞手 2，依此类推。
        </div></div>
        <input type="checkbox" class="switch" data-s="ts_on"></div>
      <div class="setting"><div><div class="setting-t">Trackside 电脑</div>
        <div class="setting-d">Trackside 运行在本机时填 127.0.0.1；否则填其在网络中的地址（如 192.168.1.20），
        例如把树莓派的画面送到 Trackside 电脑。</div></div>
        <input class="input" data-s="ts_host" data-t="str"></div>
      <div class="setting"><div><div class="setting-t">起始端口、帧率与画质</div>
        <div class="setting-d">飞手 1 使用起始端口，飞手 2 用下一个，依此类推（Trackside 从 19301 开始）。每秒 30 帧
        对屏幕已足够，并可减半工作量；每名飞手 2500 kbit/s 画质清晰。</div></div>
        <div class="sc-grid three"><label class="sl-f"><span>首选接口</span><input class="input num" data-s="ts_port" type="number" min="1" max="65000"></label>
        <label class="sl-f"><span>帧率</span><select class="select" data-s="ts_fps"><option value="30">30 fps</option><option value="60">60 fps</option></select></label>
        <label class="sl-f"><span>画质 <i>kbit/s</i></span><input class="input num" data-s="ts_kbps" type="number" min="300" max="20000" step="100"></label></div></div>
      <div class="setting"><div><div class="setting-t">画面比例</div>
        <div class="setting-d">Trackside 以 4:3 飞手视图显示每路视频流，因此<b>填充</b>（推荐）让画面铺满视频流，
        Trackside 会将其还原为真实的 4:3 比例。 <b>黑边</b> 在 16:9 视频流中保持 4:3，两侧加黑边：
        仅当画面在 16:9 布局中显得过宽时才使用。</div></div>
        <select class="select" data-s="ts_bars" data-t="bool"><option value="false">填充</option><option value="true">黑边</option></select></div>
      <div class="setting" style="display:block"><div class="setting-t" style="margin-bottom:6px">视频流</div><div id="ts-list" class="stack" style="gap:4px"></div></div>
    </div></div>
    <div class="card ${vcamOk() ? '' : 'hidden'}" data-sec="obs" id="cam-card"><div class="card-h"><h3>摄像头</h3><div class="spacer"></div><span class="pill" id="cam-pill"></span></div>
      <div class="card-b" style="padding-top:0;padding-bottom:0">
      <div class="setting"><div><div class="setting-t">机位作为摄像头</div>
        <div class="setting-d">A slot switched on here (or in its row on the ${isRx() ? '画面' : '机位'} page) shows up as a webcam,
        “${esc(camName(1))}”, “${esc(camName(2))}”……，可在 Discord、FPV Trackside、OBS、Zoom 等软件中使用，不增加延迟。
        在该软件的摄像头或视频设置中选择。开启后请重启软件：多数软件只在启动时搜索摄像头。
        仅列出已开启的项。没有飞手（或没有画面）的摄像头会显示“无画面”卡片。</div>
        <div class="setting-d" id="cam-err"></div></div></div>
      <div class="setting" style="display:block"><div class="row" id="cam-list" style="gap:8px 18px"></div></div>
    </div></div>
    <div class="card" data-sec="dvr"><div class="card-h"><h3>录像（DVR）</h3><div class="spacer"></div><span class="pill" id="dvr-pill"></span></div>
      <div class="card-b" style="padding-top:0;padding-bottom:0">
      <div class="setting"><div><div class="setting-t">录制每路 ${isRx() ? '路画面' : '机位'}</div>
        <div class="setting-d">${isRx() ? '开启后将录制每一路画面' : "每个机位的视频都会持续录制"} ，以 H.264 MP4（任意播放器均可播放）保存，每 5 分钟一个文件，
        每天一个文件夹。 ${isRx() ? '每次启动 Play RX 时默认关闭。' : "回放页面可结合每场比赛的圈速播放录像。"} 实时画面不会等待它。
        <b>录制</b>：实时画面页上的按钮与此开关相同。</div>
        <div class="setting-d" id="dvr-now"></div></div>
        <input type="checkbox" class="switch" data-s="dvr_on"></div>
      <div class="setting"><div><div class="setting-t">当画面丢失时</div>
        <div class="setting-d">画面丢失信号后录像等待多久。等待期间仍会继续录制（模拟雪花或黑屏），
        若及时恢复则继续写入同一片段；超时后保存片段并暂停录制，画面恢复后自动开始
        新片段。开启“录制无信号 / 雪花画面”时此项无效：那种模式下从不暂停。</div></div>
        <select class="select" style="width:260px;height:32px" data-s="dvr_hold_s">${[0, 5, 10, 15, 30, 60].map(s => `<option value="${s}">${s ? `等待 ${s} 秒` : '立即暂停（0 秒）'}</option>`).join('')}</select></div>
      <div class="setting"><div><div class="setting-t">录制无信号 / 雪花画面</div>
        <div class="setting-d">无信号时也继续录制：模拟画面录接收机雪花，HDZero 与 USB 视频录黑屏。
        关闭：仅在有画面时录制。开启后，只要录制开着，每路画面都会持续占用磁盘空间。</div></div>
        <input type="checkbox" class="switch" data-s="dvr_nosignal"></div>
      <div class="setting"><div><div class="setting-t">保存录像到</div><div class="setting-d mono" id="dvr-dir" style="overflow-wrap:anywhere"></div></div>
        <div class="row tight"><button class="btn btn-sm" id="dvr-pick">更改…</button><button class="btn btn-sm btn-ghost" id="dvr-open">打开文件夹</button>
          <button class="btn btn-sm btn-ghost hidden" id="dvr-default">使用默认</button></div></div>
      <div class="setting"><div><div class="setting-t">画质</div>
        <div class="setting-d">画质越高，噪点多或高速画面保留的细节越多，文件也越大。更改后会开始新文件，旧录像保持不变。</div>
        <div class="setting-d" id="dvr-rate"></div></div>
        <div class="stack" style="gap:var(--s2)"><select class="select" style="width:100%;height:32px" data-s="dvr_quality" data-t="str"><option value="small">小文件 · 2 Mbit/s</option><option value="standard">标准 · 4 Mbit/s</option>
          <option value="high">高画质 · 8 Mbit/s</option><option value="max">最佳 · 15 Mbit/s</option><option value="custom">自定义…</option></select>
          <div class="sc-unit hidden" id="dvr-custom" title="适用于每路画面，模拟或 HDZero：1 至 50"><input class="input num" type="number" min="1" max="50" step="0.5" data-s="dvr_mbps"><span class="faint">Mbit/s</span></div></div></div>
      <div class="setting"><div><div class="setting-t">磁盘上限</div>
        <div class="setting-d">录像总大小超过此上限时，将优先删除最旧的录像。${isRx() ? '要长期保留某段录像，请复制到其他文件夹。' : '在回放页面标记为<b>保留</b>的录像不会被删除。'}</div><div class="setting-d" id="dvr-use"></div></div>
        <div class="sc-unit"><input class="input num" type="number" min="1" max="100000" step="10" data-s="dvr_max_gb"><span class="faint">GB</span></div></div>
    </div></div>
    <div class="card" data-sec="data"><div class="card-h"><h3>网络</h3></div><div class="card-b" style="padding-top:0;padding-bottom:0">
      <div class="setting"><div><div class="setting-t">允许网络中的其他设备</div>
        <div class="setting-d">允许平板或其他电脑通过本机地址访问应用界面和 OBS 画面源。
        首次使用时 Windows 会询问是否允许通过防火墙。 <b>重启应用后生效。</b></div>
        <div class="setting-d" id="lan-now"></div></div>
        <input type="checkbox" class="switch" id="lan"></div>
      <div class="setting"><div><div class="setting-t">服务器地址</div><div class="setting-d">应用与 OBS 画面源的地址。</div></div>
        <span class="mono" id="addr"></span></div>
    </div></div>
    </div></div>`;
  // one section at a time; the address follows it (#/settings/picture) without rebuilding the page
  const showSec = k => {
    sec = k;
    $$('#set-nav [data-sec]', el).forEach(x => x.classList.toggle('on', x.dataset.sec === k));
    $$('.set-body > .card[data-sec]', el).forEach(x => x.classList.toggle('hidden', x.dataset.sec !== k || (x.id === 'cam-card' && !vcamOk())));
    try { localStorage.setItem('settings.sec', k); } catch { /* private window */ }
    if (location.hash !== '#/settings/' + k) history.replaceState(null, '', '#/settings/' + k);
  };
  $('#set-nav', el).addEventListener('click', e => {
    const x = e.target.closest('[data-sec]');
    if (!x) return;
    e.preventDefault();
    showSec(x.dataset.sec);
  });
  showSec(sec);
  const s = S.settings;
  multiSelect($('#bands', el), {
    options: BANDS, selected: s.bands, min: 1,
    summary: (sel, names) => (sel.length === BANDS.length ? '所有频段' : names.join(', ')),
    async onChange(bands) {
      S.settings = await post('/api/settings', {bands});
      toast(`频道选择器现在提供 ${bands.length === BANDS.length ? '所有频段' : bands.length === 1 ? BANDS.find(b => b.value === bands[0]).label : bands.length + ' 个频段'}`);
    },
  });
  // race start & voice: every control with data-s="key" saves on change
  for (const c of $$('[data-s]', el)) {
    const k = c.dataset.s;
    if (c.type === 'checkbox') c.checked = !!s[k]; else c.value = c.dataset.t === 'bool' ? String(!!s[k]) : s[k];
    c.addEventListener('change', async () => {
      const v = c.type === 'checkbox' ? c.checked : c.dataset.t === 'str' ? c.value : c.dataset.t === 'bool' ? c.value === 'true' : Number(c.value);
      S.settings = await post('/api/settings', {[k]: v});
      if (c.tagName === 'INPUT' && c.dataset.t === 'str' && v.trim() && String(S.settings[k] ?? '') !== v) {
        c.value = S.settings[k] ?? '';
        toast(k === 'obs_url' ? 'OBS 地址以 ws:// 开头（例如 ws://localhost:4455）：已保留原值' : '未被接受：已保留原值');
      }
      for (const o of $$('[data-s="' + k + '"]', el)) if (o !== c && o.type === 'checkbox') o.checked = !!S.settings[k];  // the same switch shown twice
    });
  }
  const lan = $('#lan', el);
  lan.checked = s.lan;
  lan.onchange = async () => { S.settings = await post('/api/settings', {lan: lan.checked}); show(); toast('重启应用后生效'); };
  // ---- FPV Trackside card: each pilot's stream and how it is doing
  const tsShow = () => {
    const t = S.state?.trackside, pill = $('#ts-pill', el), list = $('#ts-list', el);
    if (!t || !pill || !list) return;
    const slots = usedSlots(), live = t.slots.filter(x => x.state === 'live').length;
    pill.className = 'pill ' + (!t.on ? '' : !t.supported ? 'pill-bad' : live ? 'pill-good' : 'pill-warn');
    pill.textContent = !t.on ? '关闭' : !t.supported ? '本机尚未支持' : live ? `${live} 路直播` : '等待 Trackside';
    const lbl = {live: ['直播中', 'pill-good'], waiting: ['等待 Trackside', 'pill-warn'], connecting: ['连接中', 'pill-accent'],
                 error: ['错误', 'pill-bad'], unsupported: ['不可用', 'pill-bad'], idle: ['无视频', ''], off: ['关闭', '']};
    const h = !t.on ? '<span class="faint">已关闭。</span>' : slots.length ? slots.map(p => {
      const x = t.slots[p.slot - 1] || {}, [txt, cls] = lbl[x.state] || [x.state || '）？', ''];
      return `<div class="row tight" style="flex-wrap:wrap"><b style="min-width:110px">${p.slot} · ${esc(p.name)}</b><span class="pill ${cls}">${txt}${x.state === 'live' && x.fps ? ' · ' + x.fps + ' fps' : ''}</span>
        <span class="mono faint" style="word-break:break-all">${esc(x.url || '')}</span>${x.error && x.state !== 'live' ? `<span class="faint">${esc(x.error)}</span>` : ''}</div>`;
    }).join('') : '<span class="faint">暂无飞手。</span>';
    if (list.innerHTML !== h) list.innerHTML = h;
  };
  const offTs = onState(tsShow);
  tsShow();
  // ---- Cameras card: which slots are listed as webcams
  const camShow = () => {
    const box = $('#cam-list', el);
    if (!box) return;
    $('#cam-card', el).classList.toggle('hidden', !vcamOk() || sec !== 'obs');  // its own section only
    const on = [1, 2, 3, 4, 5, 6, 7, 8].filter(camOn), err = S.state?.vcam?.error || '';
    const pill = $('#cam-pill', el);
    pill.className = 'pill ' + (err ? 'pill-bad' : on.length ? 'pill-good' : '');
    pill.textContent = err ? '有问题' : on.length ? `${on.length} 个已开启` : '关闭';
    $('#cam-err', el).textContent = err;
    if (editing(box)) return;
    const names = Object.fromEntries(usedSlots().map(p => [p.slot, p.name]));
    const h = [1, 2, 3, 4, 5, 6, 7, 8].map(n => `<label class="row tight" style="flex-wrap:nowrap"><input type="checkbox" class="switch" data-cam="${n}" ${camOn(n) ? 'checked' : ''}>
      <span><b>${esc(camName(n))}</b>${names[n] ? ` <span class="faint">· ${esc(names[n])}</span>` : ''}</span></label>`).join('');
    if (box.dataset.h !== h) { box.dataset.h = h; box.innerHTML = h; }
  };
  $('#cam-list', el).addEventListener('change', async e => {
    const n = Number(e.target.dataset.cam);
    if (!n) return;
    await setCam(n, e.target.checked);
    e.target.blur();
    camShow();
  });
  const offCam = onState(camShow);
  camShow();
  $('[data-s=antennas]', el).addEventListener('change', e => { const v = e.target.value; setTimeout(() => S.settings.antennas === v && toast(antToast()), 400); });
  usbCheck(el);
  // ---- Recording (DVR)
  const dvrShow = async () => {
    const d = await get('/api/dvr').catch(() => null);
    if (!d || !alive) return;
    $('#dvr-dir', el).textContent = S.settings.dvr_dir_now || d.dir;
    $('#dvr-default', el).classList.toggle('hidden', !S.settings.dvr_dir);
    const pill = $('#dvr-pill', el);
    pill.className = 'pill ' + (d.error ? 'pill-bad' : d.recording.length ? 'pill-bad pill-live' : d.on ? 'pill-good' : '');
    pill.textContent = d.error ? '有问题' : d.recording.length ? `录制 ${d.recording.length}` : d.on ? '开启' : '关闭';
    $('#dvr-now', el).innerHTML = d.error ? `<span style="color:var(--bad)">${esc(d.error)}</span>`
      : d.recording.length ? `录制 ${isRx() ? '路画面' : '机位'}${d.recording.length > 1 ? '' : ''} ${d.recording.map(r => r.slot).join(', ')} now.` : d.on ? '当前没有可录制的内容（无画面）。' : '';
    const st = S.settings, preset = {small: 2, standard: 4, high: 8, max: 15}[st.dvr_quality], gbh = m => (m * 0.46).toFixed(1);  // GB an hour, as measured
    $('#dvr-custom', el).classList.toggle('hidden', !!preset);
    const hours = st.dvr_max_gb / ((preset || st.dvr_mbps) * 0.46);
    $('#dvr-rate', el).textContent = (preset ? `约 ${gbh(preset)} GB / ${isRx() ? '路画面' : '机位'} 每小时（HDZero 画面较大，约 ${gbh(preset * 1.7)} GB）` : `约 ${gbh(st.dvr_mbps)} GB / ${isRx() ? '路画面' : '机位'} 每小时`)
      + `。磁盘上限约可容纳 ${hours >= 10 ? Math.round(hours) : hours.toFixed(1)} 小时（单路） ${isRx() ? '路画面' : '机位'}, ${hours / 4 >= 10 ? Math.round(hours / 4) : (hours / 4).toFixed(1)} （四路）`;
    $('#dvr-use', el).textContent = `已使用 ${d.used_gb.toFixed(1)} GB 的 ${d.max_gb} GB 空间 ${d.segments} 个文件${d.segments === 1 ? '' : ''}${d.free_gb >= 0 ? ` · ${d.free_gb.toFixed(0)} GB 可用磁盘空间` : ''}.`;
  };
  let alive = true;
  every(3000, dvrShow, () => alive);
  $('#dvr-pick', el).classList.toggle('hidden', S.state?.platform === 'linux');  // no folder window there
  $('#dvr-pick', el).onclick = async () => {
    toast('在弹出的窗口中选择文件夹');
    const r = await post('/api/dvr/pick').catch(() => null);
    if (r?.dir) { S.settings = await post('/api/settings', {dvr_dir: r.dir}); toast('录像现在保存到 ' + r.dir); dvrShow(); }
  };
  for (const c of $$('[data-s^="dvr_"]', el)) c.addEventListener('change', () => setTimeout(dvrShow, 300));  // the sizes and state follow at once
  $('#dvr-open', el).onclick = () => post('/api/dvr/open');
  $('#dvr-default', el).onclick = async () => { S.settings = await post('/api/settings', {dvr_dir: ''}); dvrShow(); };
  const show = () => {
    $('#addr', el).textContent = `http://${S.settings.lan_active ? '<本机>' : 'localhost'}:${S.settings.port}/`;
    $('#lan-now', el).textContent = S.settings.lan_active ? '当前：已开启。' : '当前：仅本机。';
  };
  show();
  return {unmount() { alive = false; offTs(); offCam(); }};
};

// ---- Log
// ---- Feed node: lend this PC's adapters to a race PC on the network (shared cameras). Here: switch the mode
// on, see what is being sent. On a race PC: which feed nodes it can see, and nodes added by address.
views.node = el => {
  let alive = true, vid = null, sig = '';
  el.innerHTML = `
    <div class="view-head"><h1>画面节点</h1><span class="sub">共享摄像头：用第二台电脑提供超过单台电脑 USB 承载能力的网卡。</span></div>
    <div class="card"><div class="card-h"><div><h3>本机作为画面节点</h3>
        <div class="faint">本机的网卡为网络中另一台运行 Play RX 的电脑（主电脑）接收画面，由主电脑选择频道、显示和发送视频。</div></div>
        <div class="spacer"></div><input type="checkbox" class="switch" id="nd-on"></div>
      <div class="card-b stack" id="nd-body"></div></div>
    <div class="card" id="nd-race"><div class="card-h"><div><h3>在主电脑上</h3>
        <div class="faint">使用画面节点的网卡接收画面：画面 → 该画面的 <b>视频</b> → <b>网络 · 节点名称</b>。</div></div></div>
      <div class="card-b stack">
        <div class="setting" style="padding:0"><div><div class="setting-t">在网络中发现的画面节点</div>
          <div class="setting-d" id="nd-heard">查找中…</div></div></div>
        <div class="setting" style="padding:0"><div><div class="setting-t">按地址添加画面节点</div>
          <div class="setting-d">如果无法自动发现（不同子网、防火墙）：填写该节点“画面节点”页面显示的地址，
          例如 <span class="mono">192.168.1.20:8090</span>。多个地址用逗号分隔。</div></div>
          <div class="row tight"><input class="input mono" id="nd-manual" style="width:260px" placeholder="192.168.1.20:8090"><button class="btn btn-sm" id="nd-save">保存</button></div></div>
      </div></div>
    <div class="card"><div class="card-h"><h3>工作原理</h3></div><div class="card-b"><ul class="hint" style="margin:0;padding-left:18px;line-height:1.6">
      <li>每个 USB 3 控制器只能承载有限数量的网卡。第二台带有自己网卡的电脑（笔记本或迷你主机）可以扩展更多。</li>
      <li>尽量用<b>有线以太网</b>（千兆）连接两台电脑：每路画面约 25 Mbit/s 视频。Wi-Fi 可承载一两路画面，但会增加延迟和丢流。</li>
      <li>节点发送每路画面的图像。OBS、FPV Trackside 和摄像头都在主电脑上运行，与使用其自身网卡时完全一样。</li>
      <li>首次使用时，Windows 会在两台电脑上询问是否允许应用通过防火墙：请在专用网络中选择允许。</li></ul></div></div>`;
  const on = () => !!S.settings.node_mode;
  function draw() {
    if (!alive) return;
    $('#nd-on', el).checked = on();
    $('#nd-race', el).classList.toggle('hidden', on());
    const st = S.state || {}, body = $('#nd-body', el);
    if (!on()) {
      if (vid) { vid.close(); vid = null; }
      sig = '';
        body.innerHTML = '<p class="hint" style="margin:0">已关闭：本机显示自己的画面。开启后可将网卡共享给主电脑：菜单会精简为节点所需页面，主电脑可在网络中找到它。</p>';
      return;
    }
    const lent = (st.slots || []).filter(s => s.used);
    const s = `${st.lan}|${(st.ips || []).join()}|${st.host}|` + lent.map(x => [x.slot, x.name, x.channel, x.state, x.node_streams, x.node_lent].join(':')).join('|');
    if (s === sig) return;
    sig = s;
    const addr = (st.ips || []).map(ip => `<div class="nd-addr">${esc(ip)}:${st.port}</div>`).join('') || '<div class="faint">无网络地址（未连接网络？）</div>';
    body.innerHTML = `
      ${st.lan ? '' : `<div class="card empty" style="text-align:left"><b>重启应用以完成设置</b>主电脑需重启后才能访问本机（此前尚未允许网络中的其他设备连接）。</div>`}
      <div class="row" style="align-items:flex-start;gap:var(--s6);flex-wrap:wrap">
        <div><div class="faint">主电脑看到的名字</div><input class="input" id="nd-name" style="width:220px;font-weight:600" maxlength="40" value="${esc(st.host || '')}" title="修改后按回车"></div>
        <div><div class="faint">地址（主电脑无法自动发现时）</div>${addr}</div>
        <div><div class="faint">网卡</div><b style="font-size:var(--fs-lg)">${(st.adapters || []).length}</b></div></div>
      <div class="o-group" style="margin:0 calc(-1 * var(--s4))">主电脑从该节点网卡获取的画面</div>
      ${lent.length ? `<div class="nd-slots">${lent.map(x => {
        const lab = STATE_LABEL[x.state] || [x.state, ''];
        return `<div class="nd-slot"><canvas data-slot="${x.slot}"></canvas><div class="nd-cap"><b>${esc(x.name)}</b><span class="faint">${esc(x.channel)}</span>
          <span class="pill ${lab[1]}">${esc(lab[0])}</span><div class="spacer"></div>
          ${x.node_streams ? '<span class="pill pill-good plain">发送中</span>' : '<span class="pill plain">未发送</span>'}</div></div>`;
      }).join('')}</div>` : '<div class="empty" style="padding:var(--s4)"><b>等待主电脑</b>在主电脑上：画面 → 某路画面的视频 → 网络 · ' + esc(st.host || '此节点') + '。</div>'}`;
    if (vid) vid.close();
    vid = lent.length ? video(lent.map(x => x.slot), n => $(`canvas[data-slot="${n}"]`, el)) : null;
  }
  el.addEventListener('change', async e => {  // the node's name, as race PCs list it
    if (e.target.id !== 'nd-name') return;
    S.settings = await post('/api/settings', {node_name: e.target.value.trim()});
    toast('已重命名');
    sig = '';
    await pollState();
  });
  $('#nd-on', el).onchange = async e => {
    const want = e.target.checked;
    if (want && !await ask({title: '将本机设为画面节点？', ok: '设为画面节点', text:
      '本机的网卡将为网络中的主电脑接收画面。菜单会精简为节点所需页面，'
      + '并允许网络中的其他设备连接（Windows 可能会询问防火墙设置）。'
      + (S.state?.lan ? '' : '<br><br><b>之后需要重启应用</b>，主电脑才能访问本机。')})) { e.target.checked = false; return; }
    S.settings = await post('/api/settings', {node_mode: want});
    toast(want ? '画面节点模式已开启' : '画面节点模式已关闭：本机重新显示自己的画面');
    route();
  };
  // race PC: nodes heard (through /api/captures, the same list the Slots page offers)
  async function heard() {
    if (!alive || on()) return;
    const l = await get('/api/captures').catch(() => []);
    const nodes = l.filter(c => c.net);
    $('#nd-heard', el).innerHTML = nodes.length ? nodes.map(n => `<div><b>${esc(n.name)}</b> <span class="mono faint">${esc(n.id.slice(4))}</span></div>`).join('')
      : '暂无。请在另一台电脑上开启画面节点模式（并重启一次）；几秒内它会出现在这里。';
  }
  $('#nd-manual', el).value = S.settings.nodes || '';
  $('#nd-save', el).onclick = async () => {
    S.settings = await post('/api/settings', {nodes: $('#nd-manual', el).value.trim()});
    toast('已保存');
    heard();
  };
  every(3000, heard, () => alive);
  heard();
  const off = onState(draw);
  draw();
  return {unmount() { alive = false; off(); if (vid) vid.close(); }};
};

// CPU use (Log page): every named thread's processor time from the OS (GET /api/perf, % of ONE core over ~1 s),
// a row per pilot slot (its radio, decoder, recording, ...) and the shared work below.
const PERF_JOBS = [['usb', 'USB'], ['sim signal', '模拟信号'], ['demod', '解调'], ['decode', '解码'], ['decode 2', '解码 2'],
  ['pictures', '画面'], ['DVR', 'DVR'], ['Trackside', 'Trackside']];
function perfCard(el) {
  const host = $('#perf', el);
  let text = '';
  const pct = v => (v >= 0.05 ? `${v < 10 ? v.toFixed(1) : Math.round(v)}%` : '–');
  const draw = p => {
    if (!p.seconds) { host.innerHTML = '<div class="card-b hint">测量中…</div>'; return; }
    const slots = new Map(), shared = [];
    for (const t of p.threads) {
      const m = /^(slot \d+|scanner) (.+)$/.exec(t.name);
      if (!m) { shared.push(t); continue; }
      if (!slots.has(m[1])) slots.set(m[1], {jobs: {}, total: 0});
      const s = slots.get(m[1]);
      s.jobs[m[2]] = (s.jobs[m[2]] || 0) + t.cpu;
      s.total += t.cpu;
    }
    // a slot with nothing running (its recorder waiting, no radio) is left out
    const rows = [...slots].filter(([, s]) => s.total >= 0.05 || Object.keys(s.jobs).some(j => j !== 'DVR' && j !== 'Trackside'))
      .sort((a, b) => (a[0] === 'scanner') - (b[0] === 'scanner') || parseInt(a[0].slice(5)) - parseInt(b[0].slice(5)));
    const cols = PERF_JOBS.filter(([k]) => rows.some(([, s]) => k in s.jobs));
    const who = k => {
      if (k === 'scanner') return '扫描器';
      const n = Number(k.slice(5)), sl = S.state?.slots?.[n - 1];
      return `${n}${sl?.used && sl.name ? ` · ${esc(sl.name)}` : ''}`;
    };
    if (p.other >= 0.05) shared.push({name: '其他（未命名：USB 库、系统）', n: 0, cpu: p.other});
    shared.sort((a, b) => b.cpu - a.cpu);
    const whole = p.total / p.cores;
    $('#perf-sum', el).textContent = `${(p.total / 100).toFixed(2)} cores · ${whole.toFixed(1)}占本机（${p.cores} threads)`;
    host.innerHTML = `<div class="card-b flush"><table class="table perf-t">
        <thead><tr><th>机位</th>${cols.map(([, l]) => `<th class="r">${l}</th>`).join('')}<th class="r">总计</th></tr></thead>
        <tbody>${rows.map(([k, s]) => `<tr><td>${who(k)}</td>${cols.map(([j]) => `<td class="r">${pct(s.jobs[j] || 0)}</td>`).join('')}<td class="r"><b>${pct(s.total)}</b></td></tr>`).join('') ||
          `<tr><td colspan="${cols.length + 2}" class="hint">没有正在运行的网卡</td></tr>`}</tbody></table>
      <table class="table perf-t"><thead><tr><th>共享</th><th class="r">线程</th><th class="r">CPU</th></tr></thead>
        <tbody>${shared.filter(t => t.cpu >= 0.05).map(t => `<tr><td>${esc(t.name)}</td><td class="r">${t.n || ''}</td><td class="r">${pct(t.cpu)}</td></tr>`).join('') ||
          '<tr><td colspan="3" class="hint">没有其他繁忙任务</td></tr>'}</tbody></table></div>`;
    text = `Play League ${$('#brand-ver')?.textContent || ''}: ${$('#perf-sum', el).textContent} （% = 单个核心）\n` +
      rows.map(([k, s]) => `${k}: ${Object.entries(s.jobs).filter(([, v]) => v >= 0.05).map(([j, v]) => `${j} ${pct(v)}`).join(', ')} = ${pct(s.total)}`).join('\n') +
      '\n' + shared.filter(t => t.cpu >= 0.05).map(t => `${t.name}${t.n > 1 ? ` (${t.n})` : ''}: ${pct(t.cpu)}`).join('\n');
  };
  $('#perf-copy', el).onclick = () => text && copy(text);
  return draw;
}

// ---------------------------------------------------------------- What's new: every version (web/changelog.js)
const NEWS_KIND = {new: ['新增', 'pill-good'], better: ['改进', 'pill-accent'], fixed: ['修复', 'pill-warn']};
const newsApp = () => (isRx() ? 'rx' : 'league');
// (a change's text; [name](https://github.com/name) in it: whoever is thanked, a link that opens in the browser)
const newsText = t => esc(t).replace(/\[([^\]]+)\]\((https:\/\/github\.com\/[\w-]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
const newsRows = list => list.map(e => `<section class="news-v"><div class="news-h"><b>${esc(e.v)}</b><span>${
  new Date(e.d + 'T12:00').toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric'})}</span></div>
  <ul>${e.c.map(([k, t]) => `<li><span class="pill plain ${NEWS_KIND[k][1]}">${NEWS_KIND[k][0]}</span><span>${newsText(t)}</span></li>`).join('')}</ul></section>`).join('');
views.news = el => {
  const all = logFor(newsApp()), ver = S.state?.version || '';
  el.innerHTML = `<div class="view-head"><h1>更新内容</h1><span class="muted">${ver ? '当前版本 ' + esc(ver) : ''}</span><div class="spacer"></div>
    <input class="input news-find" id="news-find" type="search" placeholder="查找更新内容" aria-label="查找更新内容"></div>
    <div class="card"><div class="card-b news" id="news-list"></div></div>`;
  const show = () => {
    const w = $('#news-find', el).value.trim().toLowerCase();
    const list = !w ? all : all.map(e => (e.v.startsWith(w) ? e : {...e, c: e.c.filter(x => x[1].toLowerCase().includes(w))})).filter(e => e.c.length);
    $('#news-list', el).innerHTML = newsRows(list) || '<div class="faint">未找到相关内容。</div>';
  };
  $('#news-find', el).oninput = show;
  show();
  return {};
};
// After an update: every version up to this one in a window that scrolls, what is new since the version last seen on
// this computer first, then the earlier updates. It comes back at every start until it
// is closed; closing it is kept by the app (seen_version), so it stays away until the next update.
async function newsNote() {
  let ver = S.state?.version, seen = S.settings?.seen_version;
  for (let i = 0; i < 60 && !(ver && seen); i++) {  // (the engine may still be starting)
    await new Promise(r => setTimeout(r, 1000));
    try { S.settings = await get('/api/settings'); } catch { /* next time */ }
    ver = S.state?.version;
    seen = S.settings?.seen_version;
  }
  if (!ver || !seen) return;
  const all = logFor(newsApp()).filter(e => cmpVer(e.v, ver) <= 0), fresh = all.filter(e => cmpVer(e.v, seen) > 0), old = all.slice(fresh.length);
  if (!fresh.length) return;
  const bg = document.createElement('div');
  bg.className = 'ask-bg';
  bg.innerHTML = `<div class="ask news-note" role="dialog" aria-modal="true" aria-label="更新内容"><h3>更新内容：${esc(S.state.product || '')} ${esc(ver)}</h3>
    <div class="news" tabindex="0">${newsRows(fresh)}${old.length ? '<div class="news-old">更早的更新</div>' + newsRows(old) : ''}</div>
    <div class="row news-foot"><span class="faint">始终可在菜单中的“更新内容”找到</span><div class="spacer"></div><button class="btn btn-primary" data-n="ok">知道了</button></div></div>`;
  const close = async () => {
    bg.remove();
    document.removeEventListener('keydown', key, true);
    try { S.settings = await post('/api/settings', {seen_version: ver}); } catch { /* shown again next time */ }
  };
  const key = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  bg.addEventListener('click', e => { if (e.target.closest('[data-n]')) close(); });
  document.addEventListener('keydown', key, true);
  document.body.append(bg);
  $('.news', bg).focus();  // (arrow keys and Page Down scroll it)
}

// ---- Guided setup: opens on a new installation's first start (setting setup_done), and again from Settings.
// Short steps, each of which can be skipped: is the adapter all right, a first picture, how it looks, what it is for,
// and in Play League what a race needs. Nothing here is special to setup: it changes the same settings and feeds as
// the pages it points to.
const SU = {made: 0, sys: '', use: new Set(['watch']), wantScan: false};  // made: the feed setup itself added (it may move it)
try { SU.made = Number(sessionStorage.getItem('setup.made')) || 0; } catch { /* private window */ }
const suMade = n => { SU.made = n; try { sessionStorage.setItem('setup.made', n); } catch { /* private window */ } };
const setupDone = async to => {
  try { S.settings = await post('/api/settings', {setup_done: true}); } catch { /* asked again next start */ }
  if (to) location.hash = to;
};
// one setting's row: bound by data-s in views.setup
const suRow = (t, d, ctl) => `<div class="setting"><div><div class="setting-t">${t}</div><div class="setting-d">${d}</div></div>${ctl}</div>`;
const suSwitch = (k, t, d) => suRow(t, d, `<input type="checkbox" class="switch" data-s="${k}" aria-label="${t}">`);
const suUrl = u => `<div class="drv-cmd"><code class="mono">${esc(u)}</code><button class="btn btn-sm" data-copy="${esc(u)}">复制</button></div>`;

views.setup = (el, arg) => {
  const rx = isRx(), app = esc(S.state?.product || 'Play League'), win = S.state?.platform === 'windows', feed = rx ? '路画面' : '机位';
  // the feed the steps show: the one setup added, else the first there is
  const slot = () => usedSlots().find(s => s.slot === SU.made) || usedSlots()[0];
  const goodAdapters = () => (S.state?.adapters || []).filter(a => a.usb3 && !a.driver);
  let offVideo = null, vidKey = 0, alive = true;
  // the live picture (steps 2 and 3)
  const vidHtml = '<div class="su-vid"><canvas></canvas><div class="su-msg"></div></div><div class="su-under"></div>';
  const vidShow = () => {
    const s = slot(), n = s?.slot || 0;
    if (n !== vidKey) {
      offVideo?.close();
      vidKey = n;
      const c = $('.su-vid canvas', el);
      c.getContext('2d').clearRect(0, 0, c.width, c.height);
      offVideo = n ? video([n], () => $('.su-vid canvas', el)) : null;
    }
    const m = {no_signal: '无信号', opening: '正在打开网卡', no_adapter: '无网卡', error: '网卡错误', paused: '已暂停', timing: '仅计时', rotorhazard: 'ROTORHAZARD 计时', usb_wait: 'USB 无画面', usb_error: 'USB 视频错误'};
    $('.su-msg', el).textContent = S.state?.scan.running ? '正在查找飞行器' : !s ? '尚未选择频道' : m[s.state] || '';
    const u = s ? `<b>${esc(s.channel)} ${Math.round(s.mhz)}</b> ${statePill(s)}${s.state === 'locked' ? `<span class="faint">${s.fps} fps</span>` : ''}` : '';
    const box = $('.su-under', el);
    if (box.innerHTML !== u) box.innerHTML = u;
  };

  const steps = [{
    t: '网卡', h: '网卡准备好了吗？',
    ok: () => goodAdapters().length > 0,
    html: () => `<p class="su-lead">${app} 通过带有 <b>RTL8812BU</b> 芯片的 USB 无线网卡接收画面，例如 TP-Link Archer T4U v3。
        请将其插入<b>USB 3</b> 接口（通常为蓝色）。每块网卡提供一路${feed}。</p>
      <div class="su-ads" id="su-ads"></div>
      <div class="row"><button class="btn" id="su-rescan">重新查找</button></div>
      <div class="drv-help su-drv hidden" id="su-drv"></div>`,
    mount() {
      $('#su-rescan', el).onclick = () => post('/api/adapters/rescan').then(pollState).catch(() => toast('无法查找网卡'));
      $('#su-drv', el).addEventListener('click', copyClick);
    },
    update() {
      const st = S.state, probs = st.driver_problems || [];
      const item = (cls, head, text) => `<div class="su-ad ${cls}"><i>${cls === 'ok' ? '✓' : '!'}</i><div><b>${head}</b><div>${text}</div></div></div>`;
      const setUp = win ? `请关闭 ${app}，从开始菜单运行 <b>${app} - Set up adapters</b>，拔下网卡后重新插入，再启动 ${app}。` : '';
      let h = st.adapters.map(a => {
        const who = `${esc(a.label || a.name || '网卡')} <span class="faint">端口 ${esc(a.id)}</span>`;
        if (a.driver) return item('bad', who, 'Windows 给这块网卡装上了自己的 Wi-Fi 驱动。下面的步骤会恢复接收机驱动。');
        if (!a.usb3) return item('bad', who, `当前为 USB 2 连接，对视频来说太慢。请换用蓝色 USB 3 接口，并直接插在电脑上。${win ? ' 已经插在 USB 3 接口？Windows 可能更换了驱动：<a href="#/adapters/driver">如何检查</a>。' : ''}`);
        return item('ok', who, `就绪：已找到并以 USB 3 连接${win ? '，驱动正确' : ''}.`);
      }).join('');
      if (!st.adapters.length && probs.length) h = item('bad', '驱动错误', 'Windows 给网卡装上了自己的 Wi-Fi 驱动。下面的步骤会恢复接收机驱动。');
      else if (!st.adapters.length) h = st.usb_busy ? item('wait', '正在查找网卡…', '需要几秒钟。')
        : item('bad', '未找到网卡', `请插入网卡，然后点击 <b>重新查找</b>。${win ? ` 已经插上了？可能尚未安装接收机驱动。 ${setUp}` : ''}`);
      const box = $('#su-ads', el), d = $('#su-drv', el), sig = probs.length ? 'on' + driverFiles().join() : '';
      if (box.dataset.h !== h) box.dataset.h = h, box.innerHTML = h;
      $('#su-rescan', el).disabled = st.usb_busy;
      if (d.dataset.sig !== sig) { d.dataset.sig = sig; d.classList.toggle('hidden', !sig); d.innerHTML = sig ? driverSteps() : ''; }
    },
  }, {
    t: 'First picture', h: '获取第一路画面', vid: true,
    ok: () => slot()?.state === 'locked',
    html: () => `<p class="su-lead">给几米外的飞行器通电，然后选择其图像制式和频道。不知道频道时，可以让 ${app} 自动查找。</p>
      <div class="su-form"><div class="field"><span>图像制式</span><div class="seg su-seg" id="su-sys"><button data-v="analog">模拟</button><button data-v="hdzero">HDZero</button></div></div>
        <label class="field"><span>频道</span><select class="select" id="su-ch"></select></label></div>
      <div class="su-scan"><button class="btn" id="su-scan">查找我的飞行器</button><span class="hint" id="su-scanmsg"></span></div>
      <div class="su-found" id="su-found"></div>
      <div class="su-tip" id="su-tip"></div>`,
    mount() {
      const sel = $('#su-ch', el), sys = () => SU.sys || slot()?.system || 'analog';
      const fill = () => {
        const s = slot(), hdz = sys() === 'hdzero';
        for (const b of $$('#su-sys button', el)) b.classList.toggle('on', b.dataset.v === sys());
        // every band, not only those switched on: someone new does not know theirs is off (choosing one switches it on)
        sel.innerHTML = '<option value="">Choose…</option>' + BANDS.filter(b => !hdz || b.value === 'R').map(b => `<optgroup label="${esc(b.label)}">${S.channels.filter(c => c.band === b.value)
          .map(c => `<option value="${esc(c.name)}" data-mhz="${c.mhz}">${esc(c.name)} · ${c.mhz}</option>`).join('')}</optgroup>`).join('');
        sel.value = s && (s.system || 'analog') === sys() ? s.channel : '';
        if (sel.selectedIndex < 0) sel.value = '';
      };
      this.fill = fill;
      this.tune = async (channel, mhz) => {
        const band = S.channels.find(c => c.name === channel)?.band;
        try {
          if (band && !S.settings.bands.includes(band)) S.settings = await post('/api/settings', {bands: [...S.settings.bands, band]});
          let n = slot()?.slot;
          if (!n) { n = (await post('/api/pilots', {name: '', pilot_id: 0, channel, mhz})).slot; suMade(n); }
          await post(`/api/pilots/${n}`, {system: sys(), channel, mhz});
          await pollState();
          fill();
        } catch (err) { toast(err.status === 409 ? '8 个机位已全部占用' : '无法调谐到该频道'); }
      };
      for (const b of $$('#su-sys button', el)) b.onclick = () => {
        SU.sys = b.dataset.v;
        const s = slot(), c = s && S.channels.find(x => x.name === s.channel);
        fill();
        if (c && (SU.sys === 'analog' || c.band === 'R')) this.tune(c.name, c.mhz);
      };
      sel.onchange = () => { const c = chosen(sel); sel.blur(); if (c.channel) this.tune(c.channel, c.mhz); };
      // looking needs an adapter nobody uses: with one adapter, the feed setup added steps aside for it
      $('#su-scan', el).onclick = async () => {
        try {
          if (!S.state.scan.spare && SU.made && usedSlots().some(s => s.slot === SU.made)) { await post(`/api/pilots/${SU.made}/remove`); suMade(0); }
          for (let i = 0; i < 20 && !S.state.scan.spare; i++) { await new Promise(r => setTimeout(r, 250)); await pollState(); }
          SU.sys = 'analog';
          fill();
          SU.wantScan = true;
          await post('/api/scan');
          await pollState();
        } catch { toast('无法开始查找'); }
      };
      $('#su-found', el).addEventListener('click', e => {
        const b = e.target.closest('[data-mhz]');
        if (b) { SU.sys = 'analog'; this.tune(b.dataset.ch, Number(b.dataset.mhz)); }
      });
      fill();
      this.sig = '';
    },
    update() {
      const s = slot(), sc = S.state.scan, sig = s ? `${s.slot}/${s.channel}/${s.system}` : '';
      if (sig !== this.sig && document.activeElement !== $('#su-ch', el)) { this.sig = sig; this.fill(); }
      const can = sc.spare || (SU.made && s?.slot === SU.made), b = $('#su-scan', el);
      b.disabled = sc.running || !can;
      b.textContent = sc.running ? `Looking… ${sc.steps ? Math.min(99, Math.round(100 * sc.step / sc.steps)) + '%' : ''}` : '查找我的飞行器';
      $('#su-scanmsg', el).textContent = sc.running ? '正在检查所有频道' : !can ? (goodAdapters().length ? '需要一块未被占用的网卡。' : '需要一块可用的网卡（第 1 步）。') : '仅模拟图传：需要几秒钟。';
      const f = SU.wantScan && !sc.running ? (sc.found.length ? '<span class="faint">Found:</span>' + sc.found.map(x => `<button class="btn btn-sm${s && s.channel === x.name ? ' btn-primary' : ''}" data-mhz="${x.mhz}" data-ch="${esc(x.name)}">${esc(x.name || x.mhz.toFixed(0))} · ${x.snr.toFixed(0)} dB</button>`).join('')
        : '<span class="faint">未发现模拟图传信号。飞行器是否已通电、装好天线，且未处于维修（pit）模式？</span>') : '';
      const fb = $('#su-found', el);
      if (fb.dataset.h !== f) fb.dataset.h = f, fb.innerHTML = f;
      const tip = !s || sc.running ? '' : s.state === 'locked' ? '<b class="ok-t">正常。</b> 已经出画面了。'
        : s.state === 'no_signal' ? `<b>还没有画面？</b> 检查飞行器是否开机 <b>${esc(s.channel)}</b> （${Math.round(s.mhz)} MHz）已开机、未处于微调（pit）模式，且模拟或 HDZero 与实际图像制式一致。 ${s.system === 'hdzero' ? 'HDZero 可能需要几秒才出画面。' : ''}`
        : s.state === 'opening' ? '正在启动网卡：首次启动需要几秒钟。'
        : s.state === 'no_adapter' ? '没有可用网卡用于该频道，请返回第 1 步。'
        : s.state === 'error' ? `网卡无法启动${s.error ? '：' + esc(s.error) : ''}。请拔下后重新插入，再重试第 1 步。`
        : '';
      const tb = $('#su-tip', el);
      if (tb.dataset.h !== tip) tb.dataset.h = tip, tb.innerHTML = tip;
    },
  }, {
    t: '画面', h: '调整画面', vid: true,
    html: () => {
      // the computer the page runs on is the one decoding only when it is open there
      const slow = ['localhost', '127.0.0.1'].includes(location.hostname) && navigator.hardwareConcurrency <= 4;
      return `<p class="su-lead">这些设置已采用适合大多数人的默认值。可以逐项切换并观察画面${slot()?.state === 'locked' ? '' : ' （有画面后）'}。</p>
      ${suSwitch('diversity', '分集', '将网卡的两根天线合成一路更稳定的画面。装有两根天线时请保持开启。<div class="su-ab" id="su-ab"></div>')}
      ${suSwitch('sharp_osd', '清晰 OSD', '让模拟画面中的屏幕文字更清晰。飞行时若文字显示异常，可关闭此项。')}
      ${suSwitch('two_core', '性能较弱的电脑', `将解码工作分摊到更多 CPU 核心，适合 Intel N100、赛扬或较旧的笔记本。 ${slow ? '<b class="ok-t">建议在此电脑上开启。</b>' : '大多数电脑无需开启。'}`)}`;
    },
    update() {
      const s = slot(), h = s && s.system !== 'hdzero' && s.state === 'locked' ? '当前天线 B：' + abInfo(s) : '';
      const b = $('#su-ab', el);
      if (b.dataset.h !== h) b.dataset.h = h, b.innerHTML = h;
    },
  }, {
    t: 'Use', h: '你打算用它做什么？',
    html: () => {
      const c = (k, t, d) => `<button class="su-use" data-use="${k}" aria-pressed="false"><b>${t}</b><span>${d}</span></button>`;
      return `<p class="su-lead">可多选，页面只显示与你所选用途相关的设置。</p>
      <div class="su-uses">${c('watch', '观看', '在本机观看画面')}${c('obs', 'OBS', '用 OBS 推流或录制')}${c('ts', 'FPV Trackside', '把画面送到 Trackside')}
      </div><div id="su-panels"></div>`;
    },
    mount() {
      $('.su-uses', el).onclick = e => {
        const b = e.target.closest('[data-use]');
        if (!b) return;
        SU.use[SU.use.has(b.dataset.use) ? 'delete' : 'add'](b.dataset.use);
        this.show();
      };
      $('#su-panels', el).addEventListener('click', copyClick);
      this.show = () => {
        for (const b of $$('[data-use]', el)) { const on = SU.use.has(b.dataset.use); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }
        const s = slot(), n = s?.slot || 1, ts = S.state.trackside;
        const box = (t, h) => `<div class="su-panel"><h3>${t}</h3>${h}</div>`;
        let h = '';
        if (SU.use.has('watch')) h += box('观看', `<ul>
          <li><b>实时画面</b>页显示所有画面。点击其中一路可单独观看，按 F11 全屏。</li>
          <li>点击<b>+ 观看频道</b>可添加另一路画面，每块网卡对应一路。</li>
          ${S.state.lowlat?.supported ? '<li><b>低延迟</b>以最低延迟在独立窗口中打开一路画面，适合飞行。</li>' : ''}
          <li><b>录制</b>：把画面保存为视频文件。文件夹与画质在“设置 → 录像”中。</li></ul>`);
        if (SU.use.has('obs')) h += box('OBS', `<p>在 OBS 中：来源 → + → <b>浏览器</b>。粘贴以下地址，宽度设为 1280，高度设为 960：</p>
          ${suUrl(s?.url || `http://localhost:${S.state.port}/pilot/${n}`)}
          <p>The <b>OBS</b> page has the address of every other feed and source.</p>`);
        if (SU.use.has('ts')) h += box('FPV Trackside', ts && !ts.supported ? '<p>这台电脑暂不支持。</p>'
          : suSwitch('ts_on', '把画面送到 FPV Trackside', `然后在 Trackside 中： <b>Video Setup → Add → RTMP Server</b>，每名${feed}添加一次，保留其建议端口。Trackside 在另一台电脑上？请在“设置 → 视频输出”中填写其地址。`));
        $('#su-panels', el).innerHTML = h;
        bind($('#su-panels', el));
      };
      this.show();
    },
  }];
  const n = Math.min(steps.length, Math.max(1, Number(arg) || 1)), step = steps[n - 1], last = n === steps.length;

  // the same switches as in Settings
  function bind(root) {
    for (const c of $$('[data-s]', root)) {
      const k = c.dataset.s, set = () => { if (c.type === 'checkbox') c.checked = !!S.settings[k]; else c.value = S.settings[k]; };
      set();
      c.addEventListener('change', async () => {
        try { S.settings = await post('/api/settings', {[k]: c.type === 'checkbox' ? c.checked : c.value}); } catch { toast('无法更改'); }
        set();
      });
    }
  }

  el.innerHTML = `<div class="su"><div class="view-head"><h1>设置 ${app}</h1><div class="spacer"></div><button class="btn btn-ghost" id="su-close">关闭引导</button></div>
    <nav class="steps su-steps" aria-label="引导步骤">${steps.map((x, i) => `<a class="step ${i + 1 === n ? 'now' : i + 1 < n ? 'done' : ''}" href="#/setup/${i + 1}"${i + 1 === n ? ' aria-current="step"' : ''}><i>${i + 1}</i>${x.t}</a>`).join('')}</nav>
    <div class="card"><div class="card-b"><h2>${step.h}</h2>
      ${step.vid ? `<div class="su-two"><div>${step.html()}</div><div>${vidHtml}</div></div>` : step.html()}</div>
      <div class="su-foot"><button class="btn" id="su-back"${n === 1 ? ' disabled' : ''}>上一步</button><div class="spacer"></div><button class="btn btn-primary" id="su-next"></button></div></div>
    <p class="hint">随时可在“设置”中重新打开。</p></div>`;
  bind(el);
  step.mount?.();
  const home = rx ? '#/live' : '#/dash';
  $('#su-close', el).onclick = () => { toast('可在“设置”中重新打开'); setupDone(home); };
  $('#su-back', el).onclick = () => { location.hash = `#/setup/${n - 1}`; };
  $('#su-next', el).onclick = () => { if (last) setupDone(home); else location.hash = `#/setup/${n + 1}`; };
  const update = () => {
    if (!S.state) return;
    if (step.vid) vidShow();
    step.update?.();
    const good = !step.ok || step.ok(), b = $('#su-next', el), t = last ? '完成' : good ? '下一步' : '跳过此步';
    if (b.textContent !== t) b.textContent = t;
    b.classList.toggle('btn-primary', good);
  };
  const off = onState(update);
  update();
  return {unmount() { alive = false; off(); offVideo?.close(); }};
};

views.log = el => {
  el.innerHTML = `<div class="view-head"><h1>日志</h1></div>
    <div class="card"><div class="card-h"><h3>CPU 占用</h3><span class="hint">占单个核心的百分比，来自系统自身统计，每 2 秒更新</span><div class="spacer"></div>
      <span class="mono muted" id="perf-sum"></span><button class="btn btn-sm" id="perf-copy">复制</button></div><div id="perf"></div></div>
    <div class="card"><div class="log" id="log"></div></div>`;
  const box = $('#log', el);
  let seq = 0, alive = true;
  const perf = perfCard(el);
  const stopPerf = every(2000, async () => perf(await get('/api/perf')), () => alive);
  const stop = every(500, async () => {
    const j = await get('/api/log?since=' + seq);
    if (!j.lines.length) return;
    seq = j.seq;
    const atEnd = box.scrollTop + box.clientHeight >= box.scrollHeight - 20;
    box.insertAdjacentHTML('beforeend', j.lines.map(l => `<div class="${esc(l[0])}">${esc(l)}</div>`).join(''));
    while (box.childElementCount > 1000) box.firstElementChild.remove();
    if (atEnd) box.scrollTop = box.scrollHeight;
  }, () => alive);
  return {unmount() { alive = false; stop(); stopPerf(); }};
};

// ---------------------------------------------------------------- start
(async function start() {
  try { S.channels = await get('/api/channels'); } catch { S.channels = [{name: 'R1', band: 'R', mhz: 5658}]; }
  try { S.settings = await get('/api/settings'); } catch { /* defaults */ }
  try { S.state = await get('/api/state'); } catch { /* the engine may still be starting */ }
  applyEdition();  // before the first full poll: Play RX must not ask for the race start
  await pollState().catch(() => {});
  if (S.settings.setup_done === false && !location.hash) location.replace('#/setup');  // a new installation: the guided setup, until it is finished or closed
  route();
  every(400, pollState);
  newsNote();
  // live events: a pass, a phase change or a league edit refreshes at once (the poll is the fallback)
  let soon = 0;
  renderObsSwitch();
  events(e => {
    if (e.type === 'obs') { S.settings.obs_sources = e.on; renderObsSwitch(); return; }  // (switched from another device)
    if (e.type === 'league' || e.type === 'heat') for (const fn of leagueListeners) fn(e);
    if (!soon) soon = setTimeout(() => { soon = 0; pollState().catch(() => {}); }, 30);
  });
})();

// Settings -> Receivers -> USB check: start a 20 s watch of every open adapter's stream, show it filling in, then a
// report line to copy (GET/POST /api/usb_check).
function usbCheck(el) {
  const out = $('#usbcheck-out', el), go = $('#usbcheck-go', el), cp = $('#usbcheck-copy', el);
  if (!out || !go) return;
  let report = '', stop = null;
  const show = r => {
    report = r.report || '';
    cp.hidden = !report || r.running;
    go.disabled = !!r.running;
    go.textContent = r.running ? `检测中… ${Math.ceil(r.left)} 秒` : r.ran ? '再运行一次' : '运行检测';
    if (!r.ran) { out.innerHTML = ''; return; }
    const pc = [r.cpu, r.power && (r.power === 'battery' ? '<b class="warn-t">电池供电</b>' : '电源供电'),
      r.plan && `计划 ${esc(r.plan)}`, r.mode && (r.mode === '最佳电源效率' ? `<b class="warn-t">模式 ${esc(r.mode)}</b>` : `模式 ${esc(r.mode)}`)]
      .filter(Boolean).map(s => s === r.cpu ? esc(s) : s).join(' · ');
    const rows = (r.adapters || []).map(a => {
      const who = esc(a.label || a.name || '网卡') + ` <span class="faint">${esc(a.id)} · ${isRx() ? '画面' : '飞手'} ${a.slot} · USB ${a.usb3 ? 3 : 2}</span>`;
      let res;
      if (a.gone) res = '<span class="faint">检测期间已释放</span>';
      else if (a.pct < 0) res = `<span class="faint">${a.gapped ? '仅计时（有间隔）：无采样计数' : '未传输视频'}</span>`;
      else {
        const good = a.pct >= 99.5 && a.restarts === 0;
        res = `<b class="${good ? 'ok-t' : 'warn-t'}">${a.pct.toFixed(1)}%</b> 的采样已到达 · ${a.restarts} 次重启 · ${a.drops} 个数据块丢弃 · ${a.unwedged} 次锁死解除`;
      }
      const ctl = a.controller ? `<div class="faint">${esc(a.controller)}</div>` : '';
      const warn = !a.usb3 ? '<div class="warn-t">USB 2 链路：对视频来说太慢。请使用蓝色 USB 3 端口、USB 3 线缆或带供电的 USB 3 集线器。</div>' : '';
      return `<div>${who}<div>${res}</div>${ctl}${warn}</div>`;
    }).join('') || '<div class="faint">检测开始时没有已打开的网卡。请先为每个网卡设置频道，然后再运行一次。</div>';
    out.innerHTML = (pc ? `<div class="faint">${pc}</div>` : '') + rows;
  };
  const poll = () => get('/api/usb_check').then(r => {
    show(r);
    if (!r.running && stop) { stop(); stop = null; }
    return r;
  });
  const watch = () => { if (!stop) stop = every(1000, poll, () => el.isConnected); };
  go.onclick = () => post('/api/usb_check', {seconds: 20}).then(r => { show(r); watch(); });
  cp.onclick = async () => {
    try { await navigator.clipboard.writeText(report); toast('USB 检测报告已复制'); } catch { prompt('请复制：', report); }
  };
  poll().then(r => { if (r.running) watch(); }).catch(() => {});
}
