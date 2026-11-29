export const PRODUCT = 'BTC-USD';
export const REST = 'https://api.exchange.coinbase.com';
export const FEED = 'wss://ws-feed.exchange.coinbase.com';
export const RANGES = {
  '1h': { seconds: 3600, granularity: 60 },
  '24h': { seconds: 86400, granularity: 300 },
  '7d': { seconds: 604800, granularity: 3600 },
};
export const STALE_MS = 15000;

export function parseTicker(message, now = Date.now()) {
  if (!message || message.type !== 'ticker' || message.product_id !== PRODUCT) return null;
  const price = Number(message.price);
  const time = Date.parse(message.time);
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(time) || time > now + 5000) return null;
  const positive = value => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : null;
  const open = positive(message.open_24h);
  return { price, time, change: open === null ? null : (price / open - 1) * 100,
    high: positive(message.high_24h), low: positive(message.low_24h), volume: positive(message.volume_24h) };
}

export function connectionState({ online, connected, receivedAt, quote, now = Date.now() }) {
  if (!online) return 'offline';
  if (!connected) return quote ? 'reconnecting' : 'connecting';
  if (!quote) return 'waiting';
  if (now - receivedAt > STALE_MS || now - quote.time > STALE_MS) return 'stale';
  return 'live';
}

export function normalizeCandles(rows, start, end) {
  if (!Array.isArray(rows)) throw new Error('Invalid candle response');
  const points = new Map();
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 5) continue;
    const time = Number(row[0]) * 1000;
    const price = Number(row[4]);
    if (Number.isFinite(time) && time >= start && time <= end && Number.isFinite(price) && price > 0) points.set(time, { time, price });
  }
  return [...points.values()].sort((a, b) => a.time - b.time);
}

export function retryDelay(attempt, random = Math.random) {
  return Math.min(30000, 1000 * 2 ** Math.min(attempt, 5)) + Math.floor(random() * 500);
}
