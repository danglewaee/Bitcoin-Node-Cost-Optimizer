import { candleWindow, loadCandles } from './candles-data.mjs';

const $ = id => document.getElementById(id);
let data = null, controller = null, generation = 0, stopped = false;
let interval = 300, span = 14400;
let selectedTime = null;
const formatTime = time => new Date(time).toISOString().replace('T', ' ').slice(0, 16);
function showSelection() {
  const candle = data?.candles.find(c => c.time === selectedTime);
  if (!candle) selectedTime = null;
  $('candle-details').hidden = !candle;
  $('candles-chart').querySelectorAll('.candle-item').forEach(group => {
    group.setAttribute('aria-pressed', String(candle !== undefined && Number(group.dataset.time) === selectedTime));
  });
  if (!candle) return;
  $('selected-time').textContent = `${formatTime(candle.time)} - ${formatTime(candle.time + interval * 1000)} UTC / ${interval / 60}m`;
  for (const key of ['open', 'high', 'low', 'close', 'volume']) {
    $('selected-' + key).textContent = candle[key].toLocaleString('en-US', {
      minimumFractionDigits: key === 'volume' ? 0 : 2,
      maximumFractionDigits: key === 'volume' ? 8 : 2,
    });
  }
}
function draw() {
  const svg = $('candles-chart');
  svg.replaceChildren();
  if (!data?.candles.length) { showSelection(); return; }
  const { candles, start, expected } = data;
  const width = Math.max(850, $('candles-chart').parentElement.clientWidth, expected * 9 + 90);
  svg.setAttribute('width', width);
  svg.setAttribute('viewBox', `0 0 ${width} 400`);
  const step = (width - 90) / expected;
  const min = Math.min(...candles.map(c => c.low)), max = Math.max(...candles.map(c => c.high));
  const pad = Math.max((max - min) * .12, 1);
  const y = price => 20 + (max + pad - price) / (max - min + pad * 2) * 330;
  function node(tag, attrs, text) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
    if (text !== undefined) el.textContent = text;
    return el;
  }
  for (let i = 0; i < 5; i++) {
    const price = min - pad + (max - min + 2 * pad) * i / 4;
    svg.append(node('path', { d: `M0 ${y(price)} H${width - 85}`, stroke: '#25343c', 'stroke-dasharray': '3 5' }));
    svg.append(node('text', { x: width - 78, y: y(price) + 4, fill: '#9aabb7', 'font-size': 12 }, price.toLocaleString('en-US', { maximumFractionDigits: 0 })));
  }
  for (const c of candles) {
    const x = ((c.time - start) / (interval * 1000) + .5) * step;
    const color = c.close >= c.open ? '#55d6a0' : '#fb7f84';
    const group = node('g', { class: 'candle-item', 'data-time': c.time, role: 'button', tabindex: 0,
      'aria-label': `Show candle values for ${formatTime(c.time)} UTC`, 'aria-controls': 'candle-details' });
    group.append(node('rect', { class: 'candle-hit', x: x - step * .48, y: 15, width: step * .96, height: 340 }));
    group.addEventListener('click', () => { selectedTime = c.time; showSelection(); });
    group.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        selectedTime = c.time;
        showSelection();
      }
    });
    group.append(node('title', {}, `${formatTime(c.time)} UTC | Open ${c.open} / High ${c.high} / Low ${c.low} / Close ${c.close} / Volume ${c.volume} BTC`));
    group.append(node('path', { d: `M${x} ${y(c.high)} V${y(c.low)}`, stroke: color, 'stroke-width': 1.5 }));
    group.append(node('rect', { x: x - step * .3, y: Math.min(y(c.open), y(c.close)), width: step * .6, height: Math.max(1.5, Math.abs(y(c.open) - y(c.close))), fill: color }));
    svg.append(group);
  }
  for (let i = 0; i < expected; i += Math.max(1, Math.ceil(110 / step))) {
    svg.append(node('text', { x: (i + .5) * step, y: 382, fill: '#9aabb7', 'font-size': 12 }, formatTime(start + i * interval * 1000).slice(11)));
  }
  svg.setAttribute('aria-label', `${candles.length} Bitcoin candles, ${interval / 60} minutes each, ${span / 3600} hours. ${data.missing} missing candles.`);
  showSelection();
}

async function refresh(clear = false) {
  if (stopped) return;
  controller?.abort();
  const active = controller = new AbortController();
  const version = ++generation;
  if (clear) {
    data = null;
    draw();
    $('candle-time').textContent = '';
    $('count').textContent = `${interval / 60}m / ${span / 3600}h`;
  }
  $('candle-status').textContent = 'Loading closed candles...';
  $('candle-status').dataset.error = 'false';
  const timeout = setTimeout(() => active.abort(), 20000);
  try {
    const result = await loadCandles(interval, span, { signal: active.signal });
    if (version !== generation || stopped) return;
    data = result;
    $('count').textContent = `${interval / 60}m / ${span / 3600}h / ${data.candles.length} candles`;
    $('candle-status').textContent = data.missing
      ? `${data.missing} of ${data.expected} candles missing. Gaps are not filled.`
      : 'Auto-updates after candle close.';
    $('candle-status').dataset.error = String(data.missing > 0);
    $('candle-time').textContent = `${formatTime(data.start)} - ${formatTime(data.end)} UTC`;
    draw();
  } catch {
    if (version !== generation || stopped) return;
    $('candle-status').textContent = data ? 'Update failed. Showing previously received candles.' : 'Could not load Coinbase candles. Try Refresh.';
    $('candle-status').dataset.error = 'true';
  } finally {
    clearTimeout(timeout);
    if (version === generation) controller = null;
  }
}
for (const id of ['interval', 'span']) $(id).addEventListener('change', () => {
  interval = Number($('interval').value);
  span = Number($('span').value);
  refresh(true);
});
$('refresh').addEventListener('click', () => refresh());
$('close-details').addEventListener('click', () => {
  const selected = $('candles-chart').querySelector(`[data-time="${selectedTime}"]`);
  selectedTime = null;
  showSelection();
  selected?.focus();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') { selectedTime = null; showSelection(); }
});
function check() {
  if (!document.hidden && !controller && (!data || data.missing || candleWindow(interval, span).end !== data.end)) refresh();
}
const timer = setInterval(check, 30000);
document.addEventListener('visibilitychange', check);
window.addEventListener('online', check);
window.addEventListener('resize', draw);
window.addEventListener('pagehide', () => { stopped = true; controller?.abort(); clearInterval(timer); });
window.addEventListener('pageshow', event => { if (event.persisted) window.location.reload(); });
refresh(true);
