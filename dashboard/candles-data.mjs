export const INTERVALS = [60, 300, 900];
export const SPANS = [3600, 14400, 86400];

export function candleWindow(interval, span, now = Date.now()) {
  if (!INTERVALS.includes(interval) || !SPANS.includes(span)) throw new Error('Unsupported chart selection');
  const end = Math.floor((now - 5000) / (interval * 1000)) * interval * 1000;
  return { start: end - span * 1000, end, expected: span / interval };
}

export function normalizeOHLC(rows, start, end, interval) {
  if (!Array.isArray(rows)) throw new Error('Invalid market response');
  const unique = new Map();
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 6) throw new Error('Invalid candle');
    const [seconds, low, high, open, close, volume] = row.slice(0, 6).map(Number);
    if (![seconds, low, high, open, close, volume].every(Number.isFinite) || seconds % interval ||
        low <= 0 || high < low || open < low || open > high || close < low || close > high || volume < 0) {
      throw new Error('Invalid candle values');
    }
    const time = seconds * 1000;
    if (time < start || time + interval * 1000 > end) continue;
    const candle = { time, low, high, open, close, volume };
    if (unique.has(time) && JSON.stringify(unique.get(time)) !== JSON.stringify(candle)) throw new Error('Conflicting candles');
    unique.set(time, candle);
  }
  return [...unique.values()].sort((a, b) => a.time - b.time);
}

export async function loadCandles(interval, span, { now = Date.now(), signal, fetcher = fetch } = {}) {
  const window = candleWindow(interval, span, now);
  const candles = [];
  // Sequential batches keep 1m / 24h (1440 candles) within the API request limit.
  for (let start = window.start; start < window.end; start += interval * 1000 * 300) {
    const end = Math.min(window.end, start + interval * 1000 * 300);
    const params = new URLSearchParams({ granularity: interval, start: new Date(start).toISOString(), end: new Date(end).toISOString() });
    const response = await fetcher(`https://api.exchange.coinbase.com/products/BTC-USD/candles?${params}`, { signal, credentials: 'omit' });
    if (!response.ok) throw new Error(`Coinbase HTTP ${response.status}`);
    candles.push(...normalizeOHLC(await response.json(), start, end, interval));
  }
  return { ...window, candles, missing: window.expected - candles.length };
}
