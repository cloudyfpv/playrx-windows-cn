// AnalogRX app: shell (race bar, navigation) and views. Talks to the engine over the JSON API.
import {$, $$, esc, get, post, toast, ask, copy, fit, cssVar, every, video, multiSelect, events} from './arx.js';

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
  const kind = id => (String(id).startsWith('net:') ? 'Network' : 'USB');  // a feed node on the network, or a USB device
  for (const c of CAPTURES) o += `<option value="${esc(c.id)}" ${c.id === cur ? 'selected' : ''}>${kind(c.id)} · ${esc(c.name)}</option>`;
  if (cur && !CAPTURES.some(c => c.id === cur)) o += `<option value="${esc(cur)}" selected>${kind(cur)} · ${esc(p.video_name || '设备')} (${kind(cur) === 'Network' ? '未收到' : '未插入'})</option>`;
  return o;
}
// an adapter's name for people: the one given on Adapters & scan, else "网卡 <USB 端口>"
const adapterName = id => { const a = S.state?.adapters?.find(x => x.id === id); return a?.label || (id ? '网卡 ' + id : ''); };
// Slots: the adapter picker for a slot (Auto, or one adapter by its USB port)
function adapterOpts(p) {
  const ads = S.state?.adapters || [];
  const cur = p.pin || '';
  let o = `<option value="" ${cur ? '' : 'selected'}>Auto${!cur && p.adapter ? ' · ' + esc(adapterName(p.adapter)) : ''}</option>`;
  for (const a of ads) o += `<option value="${esc(a.id)}" ${a.id === cur ? 'selected' : ''}>${esc(a.label || '网卡 ' + a.id)}${a.label ? ' · ' + esc(a.id) : ''}</option>`;
  if (cur && !ads.some(a => a.id === cur)) o += `<option value="${esc(cur)}" selected>${esc(adapterName(cur))} （未插入）</option>`;
  return o;
}
const statePill = s => {
  const [t, c] = STATE_LABEL[s.state] || [s.state || '?', ''];
  return `<span class="pill ${c}">${esc(t)}</span>`;
};
// two-antenna video: what each antenna adds (the radio's last second)
function abInfo(p) {
  if (p.system === 'hdzero') return '<span class="faint" title="目前 HDZero 只从一根天线（A）解码">单天线</span>';
  const d = p.ab;
  if (!d || !d.on) return '<span class="faint">关闭</span>';
  if (d.snr_a <= -99) return '<span class="faint">开启</span>';
  if (d.snr_a < 0 && d.snr_b < 0) return '<span class="faint">开启 · 无信号</span>';
  const share = Math.round(d.b_share * 100);
  const gain = d.snr_c - Math.max(d.snr_a, d.snr_b);
  const tip = `A ${d.snr_a.toFixed(1)} dB, B ${d.snr_b.toFixed(1)} dB, combined ${d.snr_c.toFixed(1)} dB SNR · A faded ${(d.a_fade * 100).toFixed(0)}% of the time${d.a_fade > 0 ? `, ${Math.round(d.rescued * 100)}% of that rescued by B` : ''}`;
  const cls = d.coherence < 0.1 && d.snr_b < 0 ? 'pill-warn' : 'pill-good';
  const txt = d.coherence < 0.1 && d.snr_b < 0 ? 'B 无信号' : `B ${share}% · +${Math.max(0, gain).toFixed(1)} dB`;
  return `<span class="pill ${cls}" title="${esc(tip)}">${txt}</span>`;
}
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

// ---------------------------------------------------------------- race bar + shell
function renderBar() {
  const st = S.state;
  $('#sim-pill').classList.toggle('hidden', !st.sim);
  $('#foot').innerHTML = `${usedSlots().length} 路画面 · ${st.adapters.length} 块网卡<br>` +
    `OBS: <span class="mono">localhost:${st.port}</span>` + (st.feed_error ? `<br><span style="color:var(--bad)">${esc(st.feed_error)}</span>` : '');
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
// the Discord link: in the app window it opens in the system browser (a browser just opens a new tab)
$('#nav-discord').addEventListener('click', e => {
  if (!window.arxOpenExternal) return;
  e.preventDefault();
  window.arxOpenExternal(e.currentTarget.href);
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
  const nodeOff = nodeMode && !['node', 'live', 'pilots', 'adapters', 'settings', 'log', 'timing'].includes(name);  // a feed node: no racing pages (Timing: view only)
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
views.live = (el, arg) => {
  let focus = Number(arg) || 0, fsFocus = false;  // fsFocus: a tile's full-screen button chose the feed shown alone
  el.innerHTML = `
    <div class="view-head"><h1>实时画面</h1><span class="sub" id="live-sub"></span><div class="spacer"></div>
      <span class="faint">点击画面单独显示 · F11 全屏</span>
      <button class="btn hidden" id="live-ll" title="低延迟：将你点击的画面（或第一个）在独立窗口中逐行实时绘制，而不是整帧刷新。在该窗口按 F11 或双击可全屏：延迟最低。"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" style="vertical-align:-3px;margin-right:4px"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg><span>低延迟</span></button>
      <button class="btn" id="live-hd" title="所有画面启用高清画质：画面更稳定（OSD 字符和天空等静止部分不再抖动），远距离边缘噪点更少。不增加延迟。开启时按钮高亮。每路画面约占五分之一 CPU 核心。（清晰的 OSD 在 设置 → 画面 中。）">HD</button>
      <span class="faint hidden" id="live-llstat" title="应用内延迟：从 USB 收到一行数据到交给显示器显示的时间（平均值 · 最近一秒最差值）。还需加上显示器扫描输出时间：约半个刷新周期（60Hz 为 8 毫秒，240Hz 为 2 毫秒）。"></span>
      <label class="row tight hidden" id="live-llsolo" title="低延迟开启时，其他画面停止解码（包括计时和画面），让低延迟画面独占电脑性能。关闭低延迟后会自动恢复。"><input type="checkbox" class="switch"><span class="faint">暂停其他画面</span></label>
      <select class="select" id="live-add" title="观看频道：在该频道添加一路画面，无需设置"></select></div>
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
    const st = on ? (ll.age_ms ? `${ll.age_ms.toFixed(1)} ms in app · worst ${ll.age_max_ms.toFixed(1)}` : '等待画面') + (ll.fullscreen ? ' · 全屏' : ' · 窗口（按 F11 全屏）') : '';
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
    llUpdate();
    hdUpdate();
    $('#live-sub', el).textContent = slots.length ? `${slots.length} ${isRx() ? 'feed' : 'pilot'}${slots.length > 1 ? 's' : ''}` : '';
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
        ctl.onclick = e => e.stopPropagation();  // the controls: not "show this feed alone"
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
      t.querySelector('.tile-name').textContent = s.name;
      t.querySelector('.tile-ch').textContent = `${s.channel} ${Math.round(s.mhz)}`;
      const msg = {paused: '已暂停 · 低延迟', no_signal: '无信号', opening: '正在打开网卡', no_adapter: '无网卡', error: '网卡错误', timing: '仅计时', rotorhazard: 'ROTORHAZARD 计时', usb_wait: 'USB 无画面', usb_error: 'USB 视频错误'}[s.state] || '';
      // not locked, but pictures still arriving (a weak or breaking-up signal): don't cover them with "NO SIGNAL"
      const pics = performance.now() - Number(t.querySelector('canvas').dataset.at || -1e9) < 1500;
      const weak = s.state === 'no_signal' && pics;
      t.querySelector('.tile-msg').textContent = weak ? '' : msg;
      const r = raceOf(s.slot);
      const llPill = S.state?.lowlat?.slot === s.slot ? ' <span class="pill pill-accent plain" title="同时显示在低延迟窗口">低延迟</span>' : '';
      const foot = s.state === 'locked' ? `<span class="pill pill-good">${s.fps} fps</span>${llPill}` : weak ? '<span class="pill pill-warn" title="接收机尚未锁定该画面：请靠近一些，或检查频道">信号弱</span>' : '';
      const fe = t.querySelector('.tile-foot');
      if (fe.innerHTML !== foot) fe.innerHTML = foot;
    }
    if (!slots.length && !$('.empty', el)) tilesEl.insertAdjacentHTML('beforebegin',
      `<div class="card empty"><b>暂无可观看画面</b>从右上角的 <b>+ 观看频道</b> 中选择频道即可立即观看，或者设置命名的${isRx() ? '画面，请在 <a href="#/pilots">画面</a> 页面设置' : '机位，请在 <a href="#/pilots">机位</a> 页面设置'} page.</div>`);
    if (slots.length) $('.empty', el)?.remove();
    layout();
  }
  const off = onState(update);
  if (S.state) update();
  return {unmount() { off(); removeEventListener('resize', layout); stream?.close(); }};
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
          <div class="sl-acts"><button class="btn btn-sm" data-act="remove" title="从机位 ${p.slot} 移除">移除</button></div></div>
        <div class="sl-body">
          <section class="sl-sec sl-radio"><div class="rc-sec-h">射频</div><div class="sl-grid">
            ${fld('制式', `<select class="select" data-k="system"><option value="analog" ${p.system === 'hdzero' ? '' : 'selected'}>模拟</option><option value="hdzero" ${p.system === 'hdzero' ? 'selected' : ''}>HDZero</option></select>`, '飞手使用的图像制式。HDZero：仅支持竞速频段频道，以 40 MS/s 解码（每路 HDZero 约占一个 CPU 核心）。')}
            ${fld('频道', `<select class="select" data-k="mhz">${channelOptions(p.mhz, p.channel, p.system === 'hdzero')}</select>`)}
            ${fld('视频', `<select class="select" data-k="video">${videoOpts(p)}</select>`, '来自网卡的视频，或来自 USB 视频接收机 / 采集卡（频道在接收机上设置）。使用 USB 视频时，网卡仅用于圈速计时（使用 RotorHazard 时无需网卡）。')}
            ${fld('网卡', `<select class="select" data-k="adapter">${adapterOpts(p)}</select>`, '该机位使用哪个网卡。自动：使用任意空闲网卡。可在 网卡与扫描 页面为网卡命名。')}
            ${fld('分集', '<span class="sl-val" data-k="abinfo"></span>', '设置 → 分集：合并两根天线')}
            ${fld('画面', `<select class="select" data-k="shape"><option value="0" ${p.shape ? '' : 'selected'}>Auto</option><option value="1" ${p.shape === 1 ? 'selected' : ''}>4:3</option><option value="2" ${p.shape === 2 ? 'selected' : ''}>16:9</option></select>`, '摄像机的画面比例（模拟）。16:9：16:9 摄像机把画面压缩进 4:3 帧；显示时在同一框内以 16:9 呈现，上下加黑边。自动：摄像机发送宽屏信号时为 16:9（PAL WSS / NTSC ID-1）。很多穿越机摄像机不发送：此时请选择 16:9。')}
            ${rx ? fld('增益', `<div class="row tight" style="flex-wrap:nowrap"><input class="input num" data-k="gain" type="number" min="0" max="45" step="1" value="${p.gain_db < 0 ? 30 : p.gain_db}" style="width:64px"><span class="faint">dB</span><button class="btn btn-sm btn-ghost" data-act="autogain" title="根据最近 20 秒的最强信号设置">Auto</button></div>`) : ''}
          </div></section>
          ${rx ? '' : `<section class="sl-sec"><div class="rc-sec-h">计时</div><div class="sl-grid one">
            ${fld('飞行器', p.pilot_id ? `<div class="sl-qp" data-qp-slot="${p.slot}"></div>` : '<span class="faint sl-val">访客：无飞行器</span>', '该飞手驾驶的飞行器：其门计时（以及 RotorHazard 等级）随飞行器保存', 'div')}
            ${fld('门', `<div class="sl-val"><a class="btn btn-sm" href="#/timing/${p.slot}">调谐门</a></div>`, '', 'div')}</div></section>`}
          <section class="sl-sec"><div class="rc-sec-h">输出</div><div class="sl-grid one">
            ${fld('OBS 浏览器来源', `<div class="sl-val sl-url"><span class="mono" title="${esc(p.url)}">${esc(String(p.url).split('/').slice(3).map(x => '/' + x).join(''))}</span><button class="btn btn-sm" data-act="copy" title="复制 ${esc(p.url)}">复制</button></div>`, '', 'div')}
            ${vcamOk() ? fld('摄像头', '<div class="sl-val sl-cam"><input type="checkbox" class="switch" data-k="cam"><span class="faint" data-k="camname"></span></div>', `在 Discord、FPV Trackside、OBS 等软件中显示为 “${esc(camName(p.slot))}”（重启软件后可见新摄像头）`) : ''}</div></section>
        </div>
      </div>`).join('') : `<div class="card empty"><b>暂无${noun}</b>请在上方添加第一个。</div>`;
      // each pilot's quad (their gate timing), picked here too
    }
    for (const p of slots) {
      const tr = rows.querySelector(`.sl-card[data-slot="${p.slot}"]`);
      if (!tr) continue;
      const gl = p.glitches, gh = statePill(p) + (p.video_error || p.video_format ? `<div class="faint" style="font-size:var(--fs-xs);margin-top:2px;max-width:260px;white-space:normal">${esc(p.video_error || p.video_format)}</div>` : '') + (p.share_note ? `<div class="faint" style="font-size:var(--fs-xs);margin-top:2px;max-width:260px;white-space:normal">${esc(p.share_note)}</div>` : '') + (gl && (gl.restarts || gl.rephases || gl.lost) ? `<div class="faint" style="font-size:var(--fs-xs);margin-top:2px" title="自网卡打开以来。USB 重启：视频流暂停后重新开始。重新同步：画面跳变后解码器追上。丢失：画面丢失后重新找到。每种情况都表现为短暂的撕裂或滚动。">USB restarts ${gl.restarts} · re-syncs ${gl.rephases}${gl.lost ? ` · 丢失 ${gl.lost}` : ''}</div>` : '');
      const sc = tr.querySelector('[data-k=state]');
      if (sc.innerHTML !== gh) sc.innerHTML = gh;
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
      if (p) toast(`${p.name} 已分配到机位 ${n}${usual ? `，使用其常用频道 ${usual.name}` : p.channel && p.channel !== cur ? `（其常用频道为 ${p.channel}）` : ''}`);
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
views.adapters = el => {
  el.innerHTML = `
    <div class="view-head"><h1>网卡与扫描</h1></div>
    <div class="grid-2"><div>
      <div class="card"><div class="card-h"><h3>网卡</h3><div class="spacer"></div><button class="btn btn-sm" id="rescan">重新扫描 USB</button></div>
        <div class="card-b flush"><table class="table"><thead><tr><th>USB 端口</th><th>名称</th><th>网卡</th><th>链接</th><th>使用者</th></tr></thead><tbody id="ad"></tbody></table></div></div>
      <div class="card"><div class="card-h"><h3>查找发射机</h3><span class="faint">使用空闲网卡扫描 5.3–6.0 GHz</span><div class="spacer"></div>
        <button class="btn btn-sm btn-primary" id="scan">扫描频段</button></div>
        <div class="card-b flush"><table class="table"><thead><tr><th>频道</th><th class="r">MHz</th><th>视频</th><th class="r">信噪比</th><th></th></tr></thead><tbody id="found"></tbody></table></div></div>
    </div><div class="card"><div class="card-h"><h3>网卡设置</h3></div><div class="card-b hint" style="line-height:1.7">
      <b style="color:var(--text)">仅支持 RTL8812BU</b>（例如 TP-Link Archer T4U v3）。请插入 <b style="color:var(--text)">USB 3</b> 端口，每个 USB 控制器最多两个。<br><br>
      每个网卡需用 Zadig 切换为 <b style="color:var(--text)">WinUSB</b> 驱动：选项 → 列出所有设备，选择网卡，选择 WinUSB，点击替换驱动。然后重新扫描 USB。<br><br>
      天线 1（A 路）提供画面；开启分集（设置 → 接收机）后天线 2（B 路）会加入。<br><br>
      <b style="color:var(--text)">名称</b>（例如“桌面左”）可让画面页面的网卡选择器更易读。Windows 仅通过插入的 USB 端口区分网卡，因此名称属于端口：请将每个网卡固定插在同一端口。</div></div></div>`;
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
    const adSig = JSON.stringify(st.adapters) + st.usb_busy;
    if ($('#ad', el).dataset.sig !== adSig && !editing($('#ad', el))) {
    $('#ad', el).dataset.sig = adSig;
    $('#ad', el).innerHTML = st.adapters.length ? st.adapters.map(a => `<tr><td class="mono">${esc(a.id)}</td>
      <td><input class="input inline" data-name="${esc(a.id)}" value="${esc(a.label || '')}" placeholder="例如：桌面左" maxlength="40" style="min-width:120px"></td><td>${esc(a.name)}</td>
      <td>${a.usb3 ? '<span class="pill pill-good">USB 3</span>' : '<span class="pill pill-bad">USB 2 · 过慢</span>'}</td>
      <td>${a.user === 'free' ? '<span class="faint">空闲</span>' : esc(a.user)}</td></tr>`).join('')
      : `<tr><td colspan="5"><div class="empty"><b>${st.usb_busy ? '正在查找网卡…' : '未找到网卡'}</b>${st.usb_busy ? '' : '请检查 WinUSB 驱动和 USB 3 端口，然后重新扫描。'}</div></td></tr>`;
    }
    $('#rescan', el).disabled = st.usb_busy;
    const sc = st.scan;
    const btn = $('#scan', el);
    btn.disabled = sc.running || !sc.spare;
    btn.textContent = sc.running ? `正在扫描 ${sc.step + 1} / ${sc.steps || '…'}` : '扫描频段';
    btn.title = sc.spare ? '' : '所有网卡均被飞手占用';
    $('#found', el).innerHTML = sc.found.length ? sc.found.map(f => `<tr><td><b>${esc(f.name || '?')}</b></td><td class="r">${f.mhz.toFixed(1)}</td>
      <td>${esc(f.std)}</td><td class="r">${f.snr.toFixed(0)} dB</td>
      <td class="r"><button class="btn btn-sm" data-mhz="${f.mhz}" data-ch="${esc(f.name)}" data-name="${esc(f.name || f.mhz.toFixed(0))}">${isRx() ? '添加画面' : '添加飞手'}</button></td></tr>`).join('')
      : `<tr><td colspan="5"><div class="empty">${sc.running ? '扫描中…' : sc.spare ? '尚未扫描。' : '扫描需要一个未被飞手占用的网卡。'}</div></td></tr>`;
  }
  const off = onState(update);
  if (S.state) update();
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
  const qs = o => { const s = Object.entries(o).filter(([, v]) => v != null).map(([k, v]) => `${k}=${v}`).join('&'); return s ? '?' + s : ''; };
  const pilotOpts = () => qs({name: pick.pname === false ? 0 : null, laps: pick.plaps === false ? 0 : null, slot: pick.pslot ? 1 : null});
  const chk = (k, label, on) => `<label class="row tight"><input type="checkbox" class="switch" data-pick="${k}" ${on ? 'checked' : ''}><span>${label}</span></label>`;
  const sources = () => {
    const out = [];
    const feeds = usedSlots();
    for (const s of feeds) out.push({group: rx ? '画面' : '飞手画面', key: 'p' + s.slot, title: `${esc(s.name)} <span class="faint">${esc(s.channel)}</span>`,
      what: rx ? '该画面的视频。' : '该机位的视频，带飞手名牌和圈数计数器。飞手更换时 URL 保留在机位上。',
      path: `/pilot/${s.slot}${rx ? '' : pilotOpts()}`, size: '1440 × 1080', aspect: '4 / 3',
      opt: rx ? '' : `<div class="row" style="gap:6px 16px;flex-wrap:wrap">${chk('pname', '名牌', pick.pname !== false)}${chk('plaps', '圈数计数', pick.plaps !== false)}${chk('pslot', '机位编号', !!pick.pslot)}
        <span class="faint">(all pilot feeds)</span></div>`});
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
          <div class="o-url"><span class="mono o-urlbox" title="${esc(url)}">${esc(url)}</span><span class="o-size">${x.size}</span><button class="btn btn-sm" data-copy="${esc(url)}">Copy</button>
            ${x.raw ? '' : `<button class="btn btn-sm btn-ghost" data-prev="${x.key}">${open.has(x.key) ? '隐藏预览' : '预览'}</button>`}</div></div>
        ${open.has(x.key) ? `<div class="o-prev${x.aspect ? ' feed' : ''}"><iframe src="${esc(x.path)}" title="预览" loading="lazy"></iframe></div>` : ''}</div>`;
    }
    $('#o-src', el).innerHTML = html || '<div class="empty" style="padding:var(--s4)">暂无来源：请在机位页面添加飞手。</div>';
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
  ['receivers', '接收机', '频段、采样率、分集、调谐', ''],
  ['picture', '画面', '平滑扫描线、OSD 边缘、闪烁修复、梳状滤波', ''],
  ['obs', '视频输出', 'FPV Trackside、摄像头', ''],
  ['data', '网络', '其他设备', ''],
];
views.settings = (el, arg) => {
  const sections = SETTINGS_SECTIONS.filter(x => !(isRx() && x[3]));
  let sec = sections.some(x => x[0] === arg) ? arg : (() => { try { return localStorage.getItem('settings.sec'); } catch { return null; } })();
  if (!sections.some(x => x[0] === sec)) sec = sections[0][0];
  el.innerHTML = `
    <div class="view-head"><h1>设置</h1><span class="sub">保存在本机，除特别说明外立即生效。</span></div>
    <div class="set-layout"><nav class="set-nav" id="set-nav">${sections.map(([k, t, d, c]) => `<a href="#/settings/${k}" data-sec="${k}" class="${c}">
        <b>${t}</b><span>${d}</span></a>`).join('')}</nav>
    <div class="set-body">
    <div class="card" data-sec="receivers"><div class="card-h"><h3>频道</h3></div><div class="card-b" style="padding-top:0;padding-bottom:0">
      <div class="setting"><div><div class="setting-t">可用频段</div>
        <div class="setting-d">频道选择器提供哪些频段。已使用某频段的飞手在关闭该频段后仍保留其频道。</div></div>
        <div id="bands"></div></div>
    </div></div>
    <div class="card" data-sec="receivers"><div class="card-h"><h3>接收机</h3></div><div class="card-b" style="padding-top:0;padding-bottom:0">
      <div class="setting"><div><div class="setting-t">采样率</div>
        <div class="setting-d"><b>20 MS/s</b>（推荐）：在 Windows 上稳定不丢流；采集频道周围约 18 MHz。
        <b>40 MS/s</b>：约 35 MHz，对频点偏移的图传余量更大，但需要暂停时间从不超过约 0.2 毫秒的 USB 端口；
        在许多 Windows 电脑上约每秒丢流一次。立即应用到所有接收机。</div></div>
        <select class="select" data-s="msps"><option value="20">20 MS/s</option><option value="40">40 MS/s</option></select></div>
      <div class="setting"><div><div class="setting-t">分集接收</div>
        <div class="setting-d">使用每个网卡两根天线的视频，类似分集眼镜：A 和 B 合并为更干净的一路画面，一根天线衰落时由另一根补偿。
        请为每个网卡安装两根视频天线。每块网卡约占 10% 的 CPU 核心。立即应用到所有接收机。</div></div>
        <input type="checkbox" class="switch" data-s="diversity"></div>
      <div class="setting"><div><div class="setting-t">偏向频道调谐</div>
        <div class="setting-d">每个网卡在飞手频道一侧偏移约 4 MHz 调谐。芯片会滤除调谐中心处的信号，而在频道本身这正是画面的黑电平：
        结果是左边缘出现条纹和淡淡的重影轮廓。开启（推荐）可避免此问题。立即重新调谐所有接收机。</div></div>
        <input type="checkbox" class="switch" data-s="offset_tune"></div>
      <div class="setting"><div><div class="setting-t">USB 3 恢复 <span class="pill pill-warn">新</span></div>
        <div class="setting-d">在某些 USB 3 端口（多见于较旧笔记本）上，网卡的 USB 链路会偶尔锁死，画面中断几秒。
        开启（推荐）：在本机首次锁死后，网卡会自行恢复，通常不会丢失画面，迟到的数据块将被跳过而不是重启视频流。
        如果某网卡开启后表现更差，请关闭。在网卡下次开始视频流时生效。</div></div>
        <input type="checkbox" class="switch" data-s="usb3_recovery"></div>
      <div class="setting"><div><div class="setting-t">多核心分担解码 <span class="pill pill-warn">新</span></div>
        <div class="setting-d">适用于较慢的电脑（Intel N100 或 Celeron、较旧笔记本）：每路画面的工作分摊到更多 CPU 核心，
        而不是由一个核心承担大部分。如果画面卡顿或日志中 <span class="mono">decode</span> 接近 100%，请开启。
        画面相同，仅延迟极小的零头毫秒。在高性能电脑上没有区别。立即生效。</div></div>
        <input type="checkbox" class="switch" data-s="two_core"></div>
      <div class="setting" id="usbcheck-row"><div style="flex:1"><div class="setting-t">USB 检测</div>
        <div class="setting-d">监测所有已打开的网卡 20 秒，报告视频流到达比例、所插入的 USB 控制器以及电脑是否使用电池。
        不会中断任何工作：检测在网卡运行时进行，因此请先为每个网卡设置频道。如果网卡持续丢流，可复制报告反馈。
        为获得最佳结果：笔记本请插电源，Windows 电源模式设为“最佳性能”。</div>
        <div id="usbcheck-out" class="stack" style="margin-top:8px"></div></div>
        <div class="row" style="gap:6px"><button class="btn btn-sm" id="usbcheck-go">运行检测</button>
        <button class="btn btn-sm" id="usbcheck-copy" hidden>复制报告</button></div></div>
    </div></div>
    <div class="card" data-sec="picture"><div class="card-h"><h3>画面</h3><div class="spacer"></div><span class="faint">所有接收机立即生效；均不增加延迟</span></div><div class="card-b" style="padding-top:0;padding-bottom:0">
      <div class="setting"><div><div class="setting-t">清晰 OSD</div>
        <div class="setting-d">更清晰的 OSD 文字。画面静止处（主要是 OSD），两场之间的扫描线使用另一场的真实数据而非填充，
        因此字母和数字保持完整的垂直细节；运动部分仍按原方式填充。同时去除字母周围的彩色边缘。
        只使用已显示的画面：无延迟。立即生效。</div></div>
        <input type="checkbox" class="switch" data-s="sharp_osd"></div>
      <div class="setting"><div><div class="setting-t">平滑扫描线</div>
        <div class="setting-d">模拟视频每次发送画面的一半扫描线。关闭：每条线显示两次（边缘呈阶梯状，并有轻微上下闪烁）。
        开启：每条线显示在正确位置，边缘处填充其间缺失的线。斜线更平滑、画面更稳定、无延迟。立即生效。</div></div>
        <input type="checkbox" class="switch" data-s="smooth_lines"></div>
      <div class="setting"><div><div class="setting-t">洁净 OSD 边缘</div>
        <div class="setting-d">自适应梳状滤波（NTSC 且开启梳状滤波时）：清晰的黑白边缘（如 OSD 文字）不再出现彩虹边或淡淡光晕。
        当上一行明显不同时，该处回退到较简单的滤波，并逐行分离颜色。不增加延迟。立即生效。</div></div>
        <input type="checkbox" class="switch" data-s="acomb"></div>
      <div class="setting"><div><div class="setting-t">闪烁修复</div>
        <div class="setting-d">针对单天线弱信号：白色和黑色的闪点（信号瞬间丢失处）用前后画面修补，严重损坏的行由上下行重绘。
        开启分集或信号强时收益很小：建议保持关闭。不增加延迟。立即生效。</div></div>
        <input type="checkbox" class="switch" data-s="repair"></div>
      <div class="setting"><div><div class="setting-t">梳状滤波（NTSC）</div>
        <div class="setting-d">利用前一行将颜色与亮度分离：边缘后不再有回声环。关闭：使用传统的陷波滤波器。立即应用到所有接收机。</div></div>
        <input type="checkbox" class="switch" data-s="comb"></div>
    </div></div>
    <div class="card" data-sec="obs" id="ts-card"><div class="card-h"><h3>FPV Trackside</h3><div class="spacer"></div><span class="pill" id="ts-pill"></span></div>
      <div class="card-b" style="padding-top:0;padding-bottom:0">
      <div class="setting"><div><div class="setting-t">将画面发送给 FPV Trackside</div>
        <div class="setting-d">每位飞手的视频作为独立流发送给 Trackside。在 Trackside 中：<b>视频设置 → 添加 → RTMP 服务器</b>，
        每位飞手设置一次，保留其建议的端口：第一个（19301）显示飞手 1，下一个（19302）显示飞手 2，以此类推。
        </div></div>
        <input type="checkbox" class="switch" data-s="ts_on"></div>
      <div class="setting"><div><div class="setting-t">Trackside 电脑</div>
        <div class="setting-d">当 Trackside 运行在本电脑时填 127.0.0.1；否则填其在网络中的地址（例如 192.168.1.20），
        例如将树莓派的画面发送到 Trackside 电脑。</div></div>
        <input class="input" data-s="ts_host" data-t="str"></div>
      <div class="setting"><div><div class="setting-t">起始端口、帧率和质量</div>
        <div class="setting-d">飞手 1 使用第一个端口，飞手 2 使用下一个，以此类推（Trackside 从 19301 开始）。30 帧每秒对屏幕已足够，
        并可将工作量减半；每位飞手 2500 kbit/s 画质清晰。</div></div>
        <div class="sc-grid three"><label class="sl-f"><span>起始端口</span><input class="input num" data-s="ts_port" type="number" min="1" max="65000"></label>
        <label class="sl-f"><span>帧率</span><select class="select" data-s="ts_fps"><option value="30">30 fps</option><option value="60">60 fps</option></select></label>
        <label class="sl-f"><span>质量 <i>kbit/s</i></span><input class="input num" data-s="ts_kbps" type="number" min="300" max="20000" step="100"></label></div></div>
      <div class="setting"><div><div class="setting-t">画面比例</div>
        <div class="setting-d">Trackside 以 4:3 飞手视图显示每个流，因此 <b>填充</b>（推荐）发送铺满流的画面，
        Trackside 会将其还原为真实的 4:3 比例。<b>侧边黑边</b> 在 16:9 流中保持 4:3 并在两侧加黑边：
        仅在 16:9 布局中画面看起来过宽时使用。</div></div>
        <select class="select" data-s="ts_bars" data-t="bool"><option value="false">填充</option><option value="true">侧边黑边</option></select></div>
      <div class="setting" style="display:block"><div class="setting-t" style="margin-bottom:6px">视频流</div><div id="ts-list" class="stack" style="gap:4px"></div></div>
    </div></div>
    <div class="card ${vcamOk() ? '' : 'hidden'}" data-sec="obs" id="cam-card"><div class="card-h"><h3>摄像头</h3><div class="spacer"></div><span class="pill" id="cam-pill"></span></div>
      <div class="card-b" style="padding-top:0;padding-bottom:0">
      <div class="setting"><div><div class="setting-t">将机位作为摄像头</div>
        <div class="setting-d">在此处开启的机位（或在 ${isRx() ? '画面' : '机位'} 页面对应行中开启）会作为网络摄像头出现，
        名称为 “${esc(camName(1))}”、“${esc(camName(2))}”…，可用于 Discord、FPV Trackside、OBS、Zoom 等软件，不增加延迟。
        在该软件的摄像头或视频设置中选择。开启后请重启软件：大多数软件只在启动时查找摄像头。
        仅列出已开启的摄像头。没有飞手（或没有视频）的摄像头会显示“无视频”。</div>
        <div class="setting-d" id="cam-err"></div></div></div>
      <div class="setting" style="display:block"><div class="row" id="cam-list" style="gap:8px 18px"></div></div>
    </div></div>
    <div class="card" data-sec="data"><div class="card-h"><h3>Network</h3></div><div class="card-b" style="padding-top:0;padding-bottom:0">
      <div class="setting"><div><div class="setting-t">允许网络中的其他设备访问</div>
        <div class="setting-d">允许平板或另一台电脑通过本机地址打开应用和 OBS 画面。
        Windows 首次会询问是否允许通过防火墙。<b>重启应用后生效。</b></div>
        <div class="setting-d" id="lan-now"></div></div>
        <input type="checkbox" class="switch" id="lan"></div>
      <div class="setting"><div><div class="setting-t">服务器地址</div><div class="setting-d">应用和 OBS 画面的访问地址。</div></div>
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
      const x = t.slots[p.slot - 1] || {}, [txt, cls] = lbl[x.state] || [x.state || '?', ''];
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
  $('[data-s=diversity]', el).addEventListener('change', e => toast(e.target.checked ? '分集已开启：每个网卡使用两根天线' : '分集已关闭：仅使用天线 A'));
  usbCheck(el);
  let alive = true;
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
    const addr = (st.ips || []).map(ip => `<div class="nd-addr">${esc(ip)}:${st.port}</div>`).join('') || '<div class="faint">No network address (not connected?)</div>';
    body.innerHTML = `
      ${st.lan ? '' : `<div class="card empty" style="text-align:left"><b>请重启应用以完成</b>主电脑只有在重启后才能访问本机（尚未允许网络中的其他设备访问）。</div>`}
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
    $('#perf-sum', el).textContent = `${(p.total / 100).toFixed(2)} cores · ${whole.toFixed(1)}% of this PC (${p.cores} threads)`;
    host.innerHTML = `<div class="card-b flush"><table class="table perf-t">
        <thead><tr><th>机位</th>${cols.map(([, l]) => `<th class="r">${l}</th>`).join('')}<th class="r">总计</th></tr></thead>
        <tbody>${rows.map(([k, s]) => `<tr><td>${who(k)}</td>${cols.map(([j]) => `<td class="r">${pct(s.jobs[j] || 0)}</td>`).join('')}<td class="r"><b>${pct(s.total)}</b></td></tr>`).join('') ||
          `<tr><td colspan="${cols.length + 2}" class="hint">没有运行中的射频</td></tr>`}</tbody></table>
      <table class="table perf-t"><thead><tr><th>共享</th><th class="r">线程</th><th class="r">CPU</th></tr></thead>
        <tbody>${shared.filter(t => t.cpu >= 0.05).map(t => `<tr><td>${esc(t.name)}</td><td class="r">${t.n || ''}</td><td class="r">${pct(t.cpu)}</td></tr>`).join('') ||
          '<tr><td colspan="3" class="hint">没有其他繁忙任务</td></tr>'}</tbody></table></div>`;
    text = `Play League ${$('#brand-ver')?.textContent || ''}: ${$('#perf-sum', el).textContent} (% = one core)\n` +
      rows.map(([k, s]) => `${k}: ${Object.entries(s.jobs).filter(([, v]) => v >= 0.05).map(([j, v]) => `${j} ${pct(v)}`).join(', ')} = ${pct(s.total)}`).join('\n') +
      '\n' + shared.filter(t => t.cpu >= 0.05).map(t => `${t.name}${t.n > 1 ? ` (${t.n})` : ''}: ${pct(t.cpu)}`).join('\n');
  };
  $('#perf-copy', el).onclick = () => text && copy(text);
  return draw;
}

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
  route();
  every(400, pollState);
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
      r.plan && `计划 ${esc(r.plan)}`, r.mode && (r.mode === 'best power efficiency' ? `<b class="warn-t">模式 ${esc(r.mode)}</b>` : `模式 ${esc(r.mode)}`)]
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
