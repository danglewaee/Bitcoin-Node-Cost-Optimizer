import test from 'node:test';
import assert from 'node:assert/strict';
import { candleWindow, normalizeOHLC, loadCandles } from '../candles-data.mjs';

test('interval and span independently determine expected count', () => {
  assert.equal(candleWindow(300, 14400).expected, 48);
  assert.equal(candleWindow(60, 14400).expected, 240);
  assert.equal(candleWindow(900, 14400).expected, 16);
  assert.equal(candleWindow(60, 86400).expected, 1440);
  assert.throws(() => candleWindow(120, 14400));
});
test('close delay excludes the just-closing candle', () => {
  assert.equal(candleWindow(300, 3600, 904000).end, 600000);
  assert.equal(candleWindow(300, 3600, 905000).end, 900000);
});
test('OHLC sorts, deduplicates, and excludes open and out-of-window candles', () => {
  const row = t => [t, 90, 110, 100, 105, 2];
  const result = normalizeOHLC([row(900), row(600), row(300), row(300), row(0)], 300000, 900000, 300);
  assert.deepEqual(result.map(c => c.time), [300000, 600000]);
  assert.equal(result[0].close, 105);
  assert.throws(() => normalizeOHLC([[300, 90, 110, 100, 120, 2]], 0, 900000, 300));
});
test('1m / 24h loads all 1440 candles in bounded sequential batches', async () => {
  let calls = 0;
  const fetcher = async url => {
    calls++;
    const params = new URL(url).searchParams;
    const start = Date.parse(params.get('start')) / 1000;
    const end = Date.parse(params.get('end')) / 1000;
    assert.ok((end - start) / 60 <= 300);
    const rows = [];
    // Include the endpoint as Coinbase may return overlapping buckets.
    for (let t = start; t <= end; t += 60) rows.push([t, 90, 110, 100, 105, 2]);
    return { ok: true, json: async () => rows.reverse() };
  };
  const result = await loadCandles(60, 86400, { now: 200000000, fetcher });
  assert.equal(calls, 5);
  assert.equal(result.candles.length, 1440);
  assert.equal(result.missing, 0);
});
test('missing candles are reported, not synthesized; API failure rejects', async () => {
  const result = await loadCandles(900, 3600, { fetcher: async () => ({ ok: true, json: async () => [] }) });
  assert.equal(result.missing, 4);
  assert.equal(result.candles.length, 0);
  await assert.rejects(loadCandles(300, 3600, { fetcher: async () => ({ ok: false, status: 429 }) }));
});
