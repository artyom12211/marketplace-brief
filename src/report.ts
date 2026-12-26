import { actions, limits, type Action, type Finding, type Signal } from './analysis.js';

const format = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const num = (n: number) => format.format(n).replaceAll('\u00a0', ' ');
const rub = (cents: number) => `${num(cents / 100)} ₽`;
const share = (value: number) => value > limits.adPercent && num(value) === num(limits.adPercent)
  ? `чуть больше ${limits.adPercent}%` : `${num(value)}%`;
const plurals = new Intl.PluralRules('ru');
function units(n: number, forms: [string, string, string]) {
  const group = plurals.select(n);
  return forms[group === 'one' ? 0 : group === 'many' ? 2 : 1];
}

function problem(row: Finding, signal: Signal) {
  const { last, baseline, adPercent, dropPercent, cover } = row;
  switch (signal) {
    case 'empty': return 'Товар закончился.';
    case 'low': {
      const days = Math.floor(cover! * 10) / 10;
      const duration = days < 0.1 ? 'менее чем на 0,1 дня' :
        `на ${num(days)} ${units(days, ['день', 'дня', 'дней'])}`;
      return `Осталось ${last.stock} шт., хватит ${duration}.`;
    }
    case 'noRevenue': return `На рекламу ушло ${rub(last.adSpend)} при нулевой выручке.`;
    case 'expensive': return `На рекламу ушло ${share(adPercent!)} выручки.`;
    case 'drop': return `Заказов ${last.orders} против ${num(baseline)} в среднем (−${num(dropPercent!)}%).`;
  }
}

const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function render(rows: Finding[], selected: Action[], source: 'model' | 'rules') {
  const date = rows[0]!.last.date;
  const count = rows.filter(row => row.signals.length).length;
  const label = new Date(date).toLocaleDateString('ru-RU', { timeZone: 'UTC', day: 'numeric', month: 'long' });
  const title = `Магазин · ${label}`;
  const summary = count ? `Проверить ${count} из ${rows.length} ${units(rows.length, ['товара','товаров','товаров'])}.`
    : `Проверено ${rows.length} ${units(rows.length, ['товар', 'товара', 'товаров'])}. Все показатели в пределах порогов.`;
  const brief = (html: boolean) => {
    const bold = (text: string) => html ? `<b>${escape(text)}</b>` : text;
    const blocks = [`${bold(title)}\n${summary}`];
    for (const [i, action] of selected.entries()) {
      const row = rows[i]!;
      const heading = `${i + 1}. ${row.last.name} · ${row.last.sku}`;
      const facts = row.signals.map(s => problem(row, s)).join(' ');
      blocks.push(`${bold(heading)}\n${facts}\n${actions[action]}`);
    }
    const more = count - selected.length;
    if (more) blocks.push(`Ещё ${more} ${units(more, ['товар', 'товара', 'товаров'])} в полном отчёте.`);
    return blocks.join('\n\n');
  };

  const details = rows.map((row, i) => {
    const { last, cover, baseline, adPercent } = row;
    const action = selected[i] ?? row.choices[0];
    const drr = adPercent === null ? 'не определена' : share(adPercent);
    const stock = cover === null ? 'Нет продаж за период' :
      cover > 0 && cover < 0.01 ? 'Запас менее 0,01 дн.' : `Запас ${num(Math.floor(cover * 100) / 100)} дн.`;
    return [
      `${i + 1}. ${last.name} · ${last.sku}`,
      `Заказы ${last.orders} (база ${num(baseline)}) · Выручка ${rub(last.revenue)} · Реклама ${rub(last.adSpend)} · ДРР ${drr}`,
      `Остаток ${last.stock} шт. · ${stock}`,
      row.signals.map(s => problem(row, s)).join(' '),
      action && `${actions[action]} (${selected[i] && last.note && row.choices.length > 1 && source === 'model' ? 'модель' : 'правила'})`,
    ].filter(Boolean).join('\n');
  });
  return {
    text: brief(false), html: brief(true),
    report: [`Магазин · ${date}\n${summary}`, ...details].join('\n\n') + '\n',
  };
}
