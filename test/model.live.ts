import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { Advisor } from '../src/advisor.js';
import { analyze, rank } from '../src/analysis.js';
import { readTable } from '../src/csv.js';

if (existsSync('.env')) process.loadEnvFile();
const table = readTable(readFileSync('data/shop.csv', 'utf8'));
const priorities = () => table.map(analyze).sort(rank).slice(0, 3);

test('Локальная модель различает смену ставок и задержку отчёта при одинаковых цифрах', async () => {
  const advisor = new Advisor();
  const top = priorities();
  const original = await advisor.choose(top, true);
  assert.equal(original.source, 'model', original.reason);
  assert.deepEqual(original.selected, ['shipment', 'bids', 'price']);

  top[1]!.last.note = 'Отчёт ещё неполный.';
  const changed = await advisor.choose(priorities(), true);
  assert.equal(changed.source, 'model', changed.reason);
  assert.deepEqual(changed.selected, ['shipment', 'attribution', 'price']);

  top[0]!.last.note = '';
  const mixed = await advisor.choose(priorities(), true);
  assert.equal(mixed.source, 'model', mixed.reason);
  assert.deepEqual(mixed.selected, ['replenish', 'attribution', 'price']);
});
