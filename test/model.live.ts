import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { Advisor } from '../src/advisor.js';
import { analyze, rank } from '../src/analysis.js';
import { readTable } from '../src/csv.js';

if (existsSync('.env')) process.loadEnvFile();
const table = readTable(readFileSync('data/shop.csv', 'utf8'));
function priorities(notes: Record<string, string> = {}) {
  const copy = structuredClone(table);
  for (const days of copy) {
    const last = days.at(-1)!;
    last.note = notes[last.sku] ?? last.note;
  }
  return copy.map(analyze).sort(rank).slice(0, 3);
}

test('Локальная модель различает смену ставок и задержку отчёта при одинаковых цифрах', async () => {
  const advisor = new Advisor();
  async function check(rows: ReturnType<typeof priorities>, expected: string[]) {
    const result = await advisor.choose(rows, true);
    assert.equal(result.source, 'model', result.reason);
    assert.deepEqual(result.selected, expected);
  }

  await check(priorities(), ['shipment', 'bids', 'price']);

  // Цифры и допустимые действия те же. Меняется только смысл заметки.
  const clicks = priorities({ 'CUP-02': 'Бюджет ушёл на клики по нерелевантным запросам.' });
  const delayed = priorities({ 'CUP-02': 'Площадка досылает данные о продажах утром.' });
  assert.deepEqual(clicks[1]!.choices, delayed[1]!.choices);
  await check(clicks, ['shipment', 'spend', 'price']);
  await check(delayed, ['shipment', 'attribution', 'price']);

  // Правило определяет действие для кружек, модель по-прежнему обрабатывает другие товары.
  const unchanged = priorities({ 'CUP-02': 'Ставки не менялись. Выгрузка продаж пока неполная.' });
  assert.deepEqual(unchanged[1]!.choices, ['attribution']);
  await check(unchanged, ['shipment', 'attribution', 'price']);
  const partial = { 'CUP-02': 'Отчёт ещё неполный.' };
  await check(priorities(partial), ['shipment', 'attribution', 'price']);
  await check(priorities({ ...partial, 'BOX-12': '' }), ['replenish', 'attribution', 'price']);
});
