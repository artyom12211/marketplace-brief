import type { Day } from './csv.js';

export const limits = { adPercent: 15, days: 7, criticalDays: 2, dropPercent: 30, minBase: 5 };

export const actions = {
  replenish: 'Уточните, как быстро можно пополнить запас.',
  shipment: 'Сверьте дату и объём ближайшей поставки.',
  availability: 'Проверьте доступность товара и срок пополнения.',
  spend: 'Проверьте, на какие запросы ушёл бюджет.',
  bids: 'Сверьте историю ставок и заказы по дням.',
  attribution: 'Проверьте, успели ли продажи попасть в отчёт.',
  ads: 'Проверьте ставки по запросам с низкой конверсией.',
  price: 'Сравните цену и конверсию до и после акции.',
  traffic: 'Сравните показы и конверсию карточки по дням.',
};

export type Action = keyof typeof actions;
export type Signal = 'empty' | 'low' | 'noRevenue' | 'expensive' | 'drop';

// Подсказка с конкретным контекстом допустима только при упоминании темы.
// Наличие слова ещё не доказывает причину изменения продаж.
const context: Partial<Record<Action, RegExp>> = {
  shipment: /поставк|поступлен|отгруз|парти[яию]|в пути|едет|везут|машин[ауеы]/iu,
  bids: /(?:^|[^\p{L}])ставо?к|цен[аыуе] клик|cpc/iu,
  price: /скидк|распродаж|акци[яиюе]|промо/iu,
};
const excluded: Partial<Record<Action, RegExp>> = {
  bids: /ставки (?:не меня|прежн|те же|без измен|остались прежн)|не меняли ставки/iu,
  shipment: /поставк[аиу] (?:пока )?не(?:т| заказ| заплан)|нет поставки/iu,
};

export function analyze(days: Day[]) {
  const last = days.at(-1)!;
  const total = days.reduce((sum, day) => sum + day.orders, 0);
  const baseline = (total - last.orders) / (days.length - 1);
  const cover = total ? (last.stock * days.length) / total : null;
  const adPercent = last.revenue ? (100 * last.adSpend) / last.revenue : null;
  const dropPercent = baseline ? (100 * (baseline - last.orders)) / baseline : null;
  const signals: Signal[] = [];

  if (last.stock === 0) signals.push('empty');
  else if (cover !== null && cover < limits.days) signals.push('low');
  if (last.adSpend > 0 && last.revenue === 0) signals.push('noRevenue');
  else if (last.adSpend * 100 > last.revenue * limits.adPercent) signals.push('expensive');
  if (baseline >= limits.minBase && dropPercent !== null && dropPercent >= limits.dropPercent) {
    signals.push('drop');
  }

  // Сначала проверяем доступность. При дефиците рост трафика может навредить.
  let priority = 0;
  let choices: Action[] = [];
  if (signals.includes('empty')) {
    priority = 6;
    choices = ['availability', 'shipment'];
  } else if (cover !== null && cover < limits.criticalDays) {
    priority = 5;
    choices = ['replenish', 'shipment'];
  } else if (signals.includes('noRevenue')) {
    priority = 4;
    // Пока выгрузка неполная, сравнивать эффективность ставок рано.
    choices = /неполн|не загруж|задержк[аиу] (?:данных|отч[её]та)/iu.test(last.note)
      ? ['attribution'] : ['spend', 'bids', 'attribution'];
  } else if (signals.includes('expensive') && signals.includes('drop')) {
    priority = 3;
    choices = ['ads', 'price', 'traffic'];
  } else if (signals.includes('low')) {
    priority = 2;
    choices = ['replenish', 'shipment'];
  } else if (signals.length) {
    priority = 1;
    choices = signals.includes('expensive') ? ['ads', 'spend'] : ['traffic', 'price'];
  }

  choices = choices.filter(code =>
    (!context[code] || context[code].test(last.note)) && !excluded[code]?.test(last.note));
  return { last, baseline, cover, adPercent, dropPercent, signals, priority, choices };
}

export type Finding = ReturnType<typeof analyze>;

export function rank(a: Finding, b: Finding) {
  return b.priority - a.priority
    || (a.cover ?? Infinity) - (b.cover ?? Infinity)
    || b.last.adSpend - a.last.adSpend
    || a.last.sku.localeCompare(b.last.sku, 'ru');
}
