import { Injectable } from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import type { Action, Finding } from './analysis.js';

// Сопоставляем заметку с темой. Текст совета и цифры формирует приложение.
const topics: Record<Action, string> = {
  replenish: 'Планирование пополнения запаса',
  shipment: 'Поставка в пути, дата прибытия',
  availability: 'Доступность товара',
  spend: 'Расходы на запросы, нерелевантные клики и бюджет',
  bids: 'Меняли рекламные ставки',
  attribution: 'Неполный отчёт, задержка загрузки продаж',
  ads: 'Расходы на рекламу',
  price: 'Акция, скидка, изменение цены',
  traffic: 'Показы и посетители',
};

interface Advice {
  selected: Action[];
  source: 'model' | 'rules';
  reason?: string;
}

export function checkedActions(content: string, rows: Finding[]): Action[] {
  const result = JSON.parse(content);
  if (!result || typeof result !== 'object' || Array.isArray(result)
      || Object.keys(result).length !== rows.length) throw new Error('schema');
  return rows.map(({ choices }, i) => {
    const code = result[`p${i + 1}`];
    if (!choices.includes(code)) throw new Error('choice');
    return code;
  });
}

@Injectable()
export class Advisor {
  async choose(rows: Finding[], enabled: boolean): Promise<Advice> {
    const fallback = (reason?: string): Advice => ({
      selected: rows.map(row => row.choices[0]!), source: 'rules', reason,
    });
    // Без заметки модель угадывала контекст, например поставку в пути.
    const noted = rows.filter(row => row.last.note && row.choices.length > 1);
    if (!noted.length || !enabled) return fallback();

    const cases: Record<string, unknown> = {};
    const properties: Record<string, unknown> = {};
    for (const [i, row] of noted.entries()) {
      // Для выбора не нужны название магазина, артикул, цены и абсолютные продажи.
      const id = `p${i + 1}`;
      cases[id] = {
        note: row.last.note,
        options: Object.fromEntries(row.choices.map(code => [code, topics[code]])),
      };
      properties[id] = { type: 'string', enum: row.choices };
    }
    const model = process.env.AI_MODEL || 'qwen2.5:1.5b';
    const base = process.env.AI_URL || 'http://127.0.0.1:11434/v1';
    const url = URL.parse(`${base.replace(/\/$/, '')}/chat/completions`);
    if (!url || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
        !['http:', 'https:'].includes(url.protocol)) {
      return fallback('AI_URL должен указывать на локальный сервер модели');
    }

    const prompt = (await readFile('prompts/actions.txt', 'utf8')).trim();
    const body = {
      model, temperature: 0, max_tokens: 180,
      messages: [
        { role: 'system', content: prompt },
        { role: 'user', content: JSON.stringify(cases) },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'actions', strict: true,
          schema: { type: 'object', properties, required: Object.keys(cases), additionalProperties: false },
        },
      },
    };
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body), signal: AbortSignal.timeout(25_000), redirect: 'error',
      });
    } catch {
      return fallback('Нет ответа локальной модели');
    }
    if (!response.ok) return fallback(`Модель вернула HTTP ${response.status}`);
    try {
      const data = await response.json() as { choices: { message: { content: string } }[] };
      const suggestions = checkedActions(data.choices[0]!.message.content, noted);
      const selected = rows.map(row => suggestions[noted.indexOf(row)] ?? row.choices[0]!);
      return { selected, source: 'model' };
    } catch {
      return fallback('Ответ модели не прошёл проверку');
    }
  }
}
