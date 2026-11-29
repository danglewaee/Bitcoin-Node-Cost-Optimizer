import { PRODUCT, REST, FEED, RANGES, STALE_MS, parseTicker, connectionState, normalizeCandles, retryDelay } from './market.mjs';

const $ = id => document.getElementById(id);
const money = value => value === null ? '--' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value);
let quote = null;
let socket = null;
let receivedAt = 0;
let activityAt = 0;
let openedAt = 0;
let attempt = 0;
let reconnectTimer = null;
let range = '24h';
let points = [];
let historyRequest = null;
let historyGeneration = 0;
let lastDraw = 0;
let disposed = false;

function renderStatus() {
  const state = connectionState({ online: navigator.onLine, connected: socket?.readyState === WebSocket.OPEN, receivedAt, quote });
  const labels = { live: 'Live', stale: 'Price delayed', offline: 'Offline', reconnecting: 'Reconnecting', connecting: 'Connecting', waiting: 'Waiting for price' };
  $('status').dataset.state = state;
  $('status').textContent = labels[state];
  $('retry').hidden = state === 'live';
  if (quote) {
    const age = Math.max(0, Math.floor((Date.now() - quote.time) / 1000));
    $('updated').textContent = `Trade ${age < 60 ? `${age}s` : `${Math.floor(age / 60)}m`} ago`;
    $('updated').title = new Date(quote.time).toLocaleString();
  }
}

function renderQuote() {
  if (!quote) return;
  $('price').replaceChildren(document.createTextNode(money(quote.price)));
  const currency = document.createElement('span');
  currency.className = 'currency';
  currency.textContent = ' USD';
  $('price').append(currency);
  $('change').textContent = quote.change === null ? '--' : `${quote.change >= 0 ? '+' : ''}${quote.change.toFixed(2)}%`;
  $('change').className = quote.change === null ? '' : quote.change >= 0 ? 'positive' : 'negative';
  $('high').textContent = money(quote.high);
  $('low').textContent = money(quote.low);
  $('volume').textContent = quote.volume === null ? '--' : `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(quote.volume)} BTC`;
}

function connect() {
  if (disposed) return;
  clearTimeout(reconnectTimer);
  if (socket) {
    socket.onclose = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onopen = null;
    socket.close();
  }
  socket = null;
  if (!navigator.onLine) { renderStatus(); return; }
  openedAt = Date.now();
  receivedAt = 0;
  activityAt = 0;
  renderStatus();
  try {
    const active = socket = new WebSocket(FEED);
    active.onopen = () => {
      if (active !== socket) return;
      openedAt = Date.now();
      active.send(JSON.stringify({ type: 'subscribe', product_ids: [PRODUCT], channels: ['ticker', 'heartbeat'] }));
      renderStatus();
    };
    active.onmessage = event => {
      if (active !== socket) return;
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (!message || typeof message !== 'object') return;
      if (message.product_id === PRODUCT && message.type === 'heartbeat') {
        activityAt = Date.now();
        return;
      }
      if (message.type === 'error') { active.close(); return; }
      const next = parseTicker(message);
      if (!next || (quote && next.time < quote.time)) return;
      quote = next;
      receivedAt = Date.now();
      activityAt = receivedAt;
      if (receivedAt - quote.time < STALE_MS) attempt = 0;
      // Quotes update independently from history and any research API requests.
      if (Date.now() - lastDraw >= 250) {
        renderQuote();
        renderChart();
        lastDraw = Date.now();
      }
      renderStatus();
    };
    active.onerror = () => active.close();
    active.onclose = () => {
      if (active !== socket || disposed) return;
      renderStatus();
      reconnectTimer = setTimeout(connect, retryDelay(attempt++));
    };
  } catch {
    reconnectTimer = setTimeout(connect, retryDelay(attempt++));
  }
}

async function loadHistory(clear = false) {
  historyRequest?.abort();
  const controller = historyRequest = new AbortController();
  const generation = ++historyGeneration;
  const { seconds, granularity } = RANGES[range];
  const end = Date.now();
  const start = end - seconds * 1000;
  if (clear) {
    points = [];
    $('chart').replaceChildren();
    $('chart-range').textContent = '';
    $('chart-message').textContent = 'Loading market history...';
  }
  $('reload-chart').hidden = true;
  const timeout = setTimeout(() => controller.abort(), 12000);

  // output loading message
  try {
    const params = new URLSearchParams({ granularity, start: new Date(start).toISOString(), end: new Date(end).toISOString() });
    const response = await fetch(`${REST}/products/${PRODUCT}/candles?${params}`, { signal: controller.signal, credentials: 'omit' });
    if (!response.ok) throw new Error(`History HTTP ${response.status}`);
    const next = normalizeCandles(await response.json(), start, end);
    if (next.length < 2) throw new Error('Insufficient history');
    if (generation !== historyGeneration) return;
    points = next;
    $('chart-message').textContent = '';
    $('chart-caption').textContent = `${granularity / 60}-minute closes + latest trade / local time`;
    renderChart();
  } catch {
    if (generation !== historyGeneration || disposed) return;
    $('chart-message').textContent = points.length ? '' : 'Market history unavailable.';
    $('chart-caption').textContent = points.length ? 'History update failed. Showing last received history.' : 'Could not load history from Coinbase.';
    $('reload-chart').hidden = false;
  } finally {
    clearTimeout(timeout);
  }
}
//  function to render the chart
function renderChart() {
  if (!points.length) return;
  const { seconds, granularity } = RANGES[range];
  const end = Date.now();
  const start = end - seconds * 1000;
  const data = points.filter(p => p.time >= start && p.time <= end);
  // Only the current bucket is provisional; never rewrite a closed historical candle.
  if (quote && quote.time >= start && quote.time <= end) {
    const bucket = Math.floor(quote.time / (granularity * 1000)) * granularity * 1000;
    if (!data.length || bucket >= data.at(-1).time) {
      if (data.at(-1)?.time === bucket) data.pop();
      data.push({ time: quote.time, price: quote.price });
    }
  }
  if (data.length < 2) return;
  const width = 900, height = 350, right = 90, top = 20, bottom = 35;
  const values = data.map(p => p.price);
  const min = Math.min(...values), max = Math.max(...values);
  const pad = Math.max((max - min) * .15, max * .0001);
  const low = min - pad, high = max + pad;
  const x = time => (time - start) / (end - start) * (width - right - 10) + 5;
  const y = price => top + (high - price) / (high - low) * (height - top - bottom);
  const svg = $('chart');
  const ns = 'http://www.w3.org/2000/svg';
  function element(tag, attrs, text) {
    const node = document.createElementNS(ns, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
    if (text !== undefined) node.textContent = text;
    return node;
  }
  const children = [];
  for (let i = 0; i < 4; i++) {
    const value = low + (high - low) * i / 3;
    children.push(element('line', { x1: 0, x2: width - right, y1: y(value), y2: y(value), stroke: '#24313b', 'stroke-dasharray': '3 5' }));
    children.push(element('text', { x: width - right + 12, y: y(value) + 4, fill: '#8e9faa', 'font-size': 12, 'font-family': 'Consolas, monospace' }, Math.round(value).toLocaleString('en-US')));
  }
  const dateOptions = range === '7d' ? { month: 'short', day: 'numeric' } : { hour: '2-digit', minute: '2-digit' };
  for (let i = 0; i < 5; i++) {
    const time = start + (end - start) * i / 4;
    children.push(element('text', { x: x(time), y: height - 5, fill: '#8e9faa', 'font-size': 11, 'font-family': 'Consolas, monospace', 'text-anchor': i === 0 ? 'start' : i === 4 ? 'end' : 'middle' }, new Date(time).toLocaleString(undefined, dateOptions)));
  }
  const path = data.map((p, i) => `${i === 0 || p.time - data[i - 1].time > granularity * 1500 ? 'M' : 'L'}${x(p.time).toFixed(2)},${y(p.price).toFixed(2)}`).join(' ');
  children.push(element('path', { d: path, fill: 'none', stroke: '#ffbd69', 'stroke-width': 2.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'vector-effect': 'non-scaling-stroke' }));
  const last = data.at(-1);
  children.push(element('circle', { cx: x(last.time), cy: y(last.price), r: 4, fill: '#ffbd69' }));
  svg.replaceChildren(...children);
  svg.setAttribute('aria-label', `Bitcoin ${range} chart. Latest displayed price ${money(last.price)}. Gaps indicate missing candles.`);
  $('chart-range').textContent = `${new Date(data[0].time).toLocaleDateString()} - ${new Date(last.time).toLocaleDateString()}`;
}

document.querySelectorAll('[data-range]').forEach(button => button.addEventListener('click', () => {
  if (range === button.dataset.range) return;
  range = button.dataset.range;
  document.querySelectorAll('[data-range]').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
  loadHistory(true);
}));
$('retry').addEventListener('click', connect);
$('reload-chart').addEventListener('click', () => loadHistory());

// this part handles network status changes
window.addEventListener('online', () => { connect(); loadHistory(); });
window.addEventListener('offline', () => { clearTimeout(reconnectTimer); socket?.close(); renderStatus(); });
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { renderStatus(); loadHistory(); if (!activityAt || Date.now() - activityAt > STALE_MS) connect(); }
});
const healthTimer = setInterval(() => {
  renderStatus();
  renderQuote();
  if (socket && socket.readyState < WebSocket.CLOSING && Date.now() - (activityAt || openedAt) > STALE_MS) socket.close();
}, 1000);
const historyTimer = setInterval(() => { if (!document.hidden) loadHistory(); }, 60000);

// this part handles page visibility changes
window.addEventListener('pagehide', () => {
  disposed = true;
  clearInterval(healthTimer);
  clearInterval(historyTimer);
  clearTimeout(reconnectTimer);
  historyRequest?.abort();
  socket?.close();
});
window.addEventListener('pageshow', event => { if (event.persisted) window.location.reload(); });
const readKey = new URLSearchParams(window.location.search).get('read_api_key');
if (readKey) {
  document.querySelectorAll('a[href="./research.html"]').forEach(link => {
    const url = new URL(link.getAttribute('href'), window.location.href);
    url.searchParams.set('read_api_key', readKey);
    link.href = url.href;
  });
}
connect();
loadHistory(true);
