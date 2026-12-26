import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Advisor, checkedActions } from '../src/advisor.js';
import { analyze, rank } from '../src/analysis.js';
import { readTable, type Day } from '../src/csv.js';
import { render } from '../src/report.js';

const csv = readFileSync('data/shop.csv', 'utf8');
const table = readTable(csv);
const ranked = table.map(analyze).sort(rank);
const top = ranked.slice(0, 3);
process.env.AI_URL = 'http://127.0.0.1:11434/v1';

function scenario(changes: Partial<Day>, previous = 10) {
  const day = { ...table[0]![0]!, orders: previous, stock: 100, revenue: 10_000, adSpend: 0 };
  return analyze([day, { ...day, ...changes }]);
}

test('Эталон из CSV. 36 строк, четыре проблемных товара и три приоритета', () => {
  assert.equal(table.length, 12);
  assert.equal(table.flat().length, 36);
  assert.deepEqual(ranked.filter(r => r.signals.length).map(r => [r.last.sku, r.signals]), [
    ['BOX-12', ['low']], ['CUP-02', ['noRevenue', 'drop']],
    ['PLD-04', ['expensive', 'drop']], ['JAR-07', ['low']],
  ]);
  assert.equal(top[0]!.cover, 0.5);
  assert.equal(top[1]!.adPercent, null);
  assert.equal(top[1]!.last.adSpend, 96_000);
  assert.equal(top[2]!.baseline, 22);
  assert.equal(top[2]!.dropPercent, 50);
  assert.equal(top[2]!.adPercent, 24);
  assert.equal(ranked[3]!.cover, 5);
});

test('15% и 7 дней допустимы, одна копейка или штука меняют результат', () => {
  assert.deepEqual(scenario({ stock: 70, adSpend: 1500 }).signals, []);
  assert.deepEqual(scenario({ stock: 69, adSpend: 1501 }).signals, ['low', 'expensive']);
});

test('Округление не скрывает превышение порога на копейку', () => {
  const row = scenario({ adSpend: 15_001, revenue: 100_000 });
  const { text, report } = render([row], ['ads'], 'rules');
  assert.match(text, /чуть больше 15%/);
  assert.match(report, /чуть больше 15%/);
});

test('Нельзя советовать проверку ставок из-за слова «поставка» или неполного отчёта', () => {
  for (const note of ['Отчёт ещё неполный.', 'Завтра поставка.']) {
    const row = scenario({ revenue: 0, adSpend: 1200, note });
    assert.throws(() => checkedActions('{"p1":"bids"}', [row]), /choice/);
    assert.deepEqual(checkedActions('{"p1":"attribution"}', [row]), ['attribution']);
  }
});

test('Прямое предупреждение о неполном отчёте имеет приоритет и без модели', async t => {
  const row = scenario({ revenue: 0, adSpend: 1200, note: 'Ставки не менялись. Выгрузка пока неполная.' });
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  const answer = await new Advisor().choose([row], true);
  assert.equal(answer.source, 'rules');
  assert.deepEqual(answer.selected, ['attribution']);
  assert.equal(request.mock.callCount(), 0);
});

test('Учитываем прямое отрицание поставки или изменения ставок', () => {
  const noShipment = scenario({ stock: 5, note: 'Поставки пока нет.' });
  assert.deepEqual(noShipment.choices, ['replenish']);
  const sameBid = scenario({ revenue: 0, adSpend: 200, note: 'Ставки остались прежними.' });
  assert.equal(sameBid.choices.includes('bids'), false);
});

test('Внешний или ошибочный адрес модели оставляет данные на машине', async t => {
  const saved = process.env.AI_URL;
  t.after(() => { process.env.AI_URL = saved; });
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  for (const url of ['https://example.org/v1', 'bad url']) {
    process.env.AI_URL = url;
    const advice = await new Advisor().choose(top, true);
    assert.equal(advice.source, 'rules');
    assert.match(advice.reason!, /AI_URL/);
  }
  assert.equal(request.mock.callCount(), 0);
});

test('Падение от 30% значимо при базе от пяти заказов', () => {
  assert.deepEqual(scenario({ orders: 7 }).signals, ['drop']);
  assert.deepEqual(scenario({ orders: 8 }).signals, []);
  assert.deepEqual(scenario({ orders: 1 }, 4).signals, []);
  assert.deepEqual(scenario({ orders: 3 }, 5).signals, ['drop']);
});

test('Нулевой спрос не означает бесконечный запас. Нулевой остаток важнее рекламы', () => {
  const quiet = scenario({ orders: 0, revenue: 0 }, 0);
  assert.equal(quiet.cover, null);
  assert.equal(quiet.adPercent, null);
  assert.deepEqual(quiet.signals, []);
  const sold = scenario({ orders: 0, revenue: 0, adSpend: 100, stock: 0 });
  assert.deepEqual(sold.signals, ['empty', 'noRevenue', 'drop']);
  assert.equal(sold.choices[0], 'availability');
  assert.ok(rank(sold, top[0]!) < 0);
});

test('Порядок строк не меняет приоритеты, день отчёта берётся из файла', () => {
  const [header, ...lines] = csv.trim().split(/\r?\n/);
  const reverse = readTable([header, ...lines.reverse()].join('\n')).map(analyze).sort(rank);
  assert.deepEqual(reverse, ranked);
  assert.equal(reverse[0]!.last.date, '2026-10-08');
});

const head = 'date;sku;name;orders;revenue;ad_spend;stock';
const a = '2026-02-28;A;Ваза;2;100,05;1,20;15';
const b = '2026-03-01;A;Ваза;3;199;0;12';
test('Выгрузка с BOM, десятичной запятой и переходом между месяцами', () => {
  const rows = readTable(`\uFEFF${head}\r\n${a}\r\n${b}\r\n`);
  assert.equal(rows[0]![0]!.revenue, 10_005);
  assert.equal(rows[0]![0]!.adSpend, 120);
});

test('Не принимаем дубликаты, дырки, невозможные даты и испорченные суммы', () => {
  assert.throws(() => readTable([head, a, b, b].join('\n')), /Повтор/);
  assert.throws(() => readTable([head, a, b, b.replace(';A;', ';B;')].join('\n')), /пропущено/);
  assert.throws(() => readTable([head, a, b.replace('03-01', '03-02')].join('\n')), /подряд/);
  assert.throws(() => readTable([head, a.replace('02-28', '02-29'), b].join('\n')), /date/);
  for (const bad of ['', '-1', '12,333', 'NaN', '1e7']) {
    assert.throws(() => readTable([head, a.replace('100,05', bad), b].join('\n')), /revenue/);
  }
  assert.throws(() => readTable(head.replace('stock', 'orders')), /заголовок/);
  assert.throws(() => readTable(''), /заголовок/);
});

test('Нет сигналов, нет вызова модели, нет выдуманных рекомендаций', async () => {
  const row = scenario({});
  const result = await new Advisor().choose([], true);
  assert.deepEqual(result.selected, []);
  const { text } = render([row], result.selected, result.source);
  assert.match(text, /в пределах/);
  assert.doesNotMatch(text, /NaN|Infinity|Проверьте/);
});

test('Без заметок работаем по правилам и не спрашиваем модель о причинах', async t => {
  const rows = top.map(row => ({ ...row, last: { ...row.last, note: '' } }));
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  const answer = await new Advisor().choose(rows, true);
  assert.equal(request.mock.callCount(), 0);
  assert.equal(answer.source, 'rules');
  assert.deepEqual(answer.selected, ['replenish', 'spend', 'ads']);
});

test('Пропуск заметки в середине сохраняет привязку действий к товарам', async t => {
  const rows = structuredClone(top);
  rows[1]!.last.note = '';
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    choices: [{ message: { content: '{"p1":"shipment","p2":"price"}' } }],
  }));
  const answer = await new Advisor().choose(rows, true);
  assert.deepEqual(answer.selected, ['shipment', 'spend', 'price']);
  const { report } = render(rows, answer.selected, answer.source);
  assert.match(report, /бюджет\. \(правила\)/);
});

test('Пропуски, подмена товара, свободный текст и лишние поля от модели отклоняются', () => {
  const ok = { p1: 'shipment', p2: 'bids', p3: 'price' };
  assert.deepEqual(checkedActions(JSON.stringify(ok), top), ['shipment', 'bids', 'price']);
  for (const bad of [null, [], { p1: 'shipment' }, { ...ok, p1: 'price' },
    { ...ok, p2: 'Спишите 2000 ₽' }, { ...ok, fake: 1 }]) {
    assert.throws(() => checkedActions(JSON.stringify(bad), top));
  }
});

test('Три действия меняются, все числа совпадают. Четвёртый товар доступен в файле', () => {
  const ai = render(ranked, ['shipment', 'bids', 'price'], 'model');
  const manual = render(ranked, ['replenish', 'spend', 'ads'], 'rules');
  assert.deepEqual(ai.text.match(/\d+/g), manual.text.match(/\d+/g));
  assert.doesNotMatch(ai.text, /JAR-07/);
  assert.match(ai.report, /JAR-07/);
  assert.match(ai.report, /TWL-01/);
  assert.equal(ai.report.match(/Заказы /g)?.length, 12);
  assert.match(ai.text, /960 ₽/);
  assert.ok(ai.text.length < 700);
});

test('HTML от поставщика не может добавить ссылки или разметку в Telegram', () => {
  const row = scenario({ name: 'Чай & <кофе>', stock: 0 });
  const result = render([row], ['availability'], 'rules');
  assert.match(result.html, /Чай &amp; &lt;кофе&gt;/);
  assert.match(result.text, /Чай & <кофе>/);
});
