import { parse } from 'csv-parse/sync';

export interface Day {
  date: string;
  sku: string;
  name: string;
  orders: number;
  revenue: number; // Копейки
  adSpend: number; // Копейки
  stock: number;
  note: string;
}

const required = ['date', 'sku', 'name', 'orders', 'revenue', 'ad_spend', 'stock'];
const dayMs = 86_400_000;

export function readTable(csv: string): Day[][] {
  const delimiter = csv.split(/\r?\n/, 1)[0]?.includes(';') ? ';' : ',';
  const lines: string[][] = parse(csv, {
    bom: true, delimiter, trim: true, skip_empty_lines: true, max_record_size: 4096,
  });
  const header = lines.shift() ?? [];
  if (new Set(header).size !== header.length || required.some(key => !header.includes(key))) {
    throw new Error(`Проверьте заголовок CSV. Обязательные поля: ${required.join(', ')}.`);
  }

  const dates = new Set<string>();
  const products = new Map<string, Day[]>();
  for (const [i, line] of lines.entries()) {
    const field = (key: string) => line[header.indexOf(key)]?.trim() ?? '';
    const invalid = (key: string): never => {
      throw new Error(`Запись ${i + 2}, проверьте поле ${key}.`);
    };
    const number = (key: string, money = false) => {
      const value = field(key);
      if (!/^\d{1,10}$/.test(value) && !(money && /^\d{1,10}[.,]\d{1,2}$/.test(value))) invalid(key);
      const [rubles, cents = ''] = value.split(/[.,]/);
      return money ? Number(rubles) * 100 + Number(cents.padEnd(2, '0')) : Number(value);
    };

    const date = field('date');
    const sku = field('sku');
    const name = field('name');
    const note = field('note');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0, 10) !== date) invalid('date');
    if (!/^[\p{L}\d][\p{L}\d._-]{0,39}$/u.test(sku)) invalid('sku');
    if (!name || name.length > 64 || /[\p{Cc}\p{Cf}\u2028\u2029]/u.test(name)) invalid('name');
    if (note.length > 300) invalid('note');

    const days = products.get(sku) ?? [];
    if (days.some(day => day.date === date)) throw new Error(`Повтор строки ${sku} за ${date}.`);
    if (days.length && days[0]?.name !== name) invalid('name');
    days.push({
      date, sku, name, note, orders: number('orders'), stock: number('stock'),
      revenue: number('revenue', true), adSpend: number('ad_spend', true),
    });
    products.set(sku, days);
    dates.add(date);
  }

  const calendar = [...dates].sort();
  if (![2, 3].includes(dates.size) ||
      Date.parse(calendar.at(-1)!) - Date.parse(calendar[0]!) !== (dates.size - 1) * dayMs) {
    throw new Error('Выгрузите два или три полных дня подряд.');
  }
  for (const [sku, days] of products) {
    const missing = calendar.find(date => !days.some(day => day.date === date));
    if (missing) throw new Error(`У ${sku} пропущено ${missing}. Проверьте выгрузку.`);
    days.sort((a, b) => a.date.localeCompare(b.date));
  }
  return [...products.values()];
}
