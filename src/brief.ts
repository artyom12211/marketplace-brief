import { Injectable } from '@nestjs/common';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { Advisor } from './advisor.js';
import { analyze, rank } from './analysis.js';
import { readTable } from './csv.js';
import { render } from './report.js';
import { Telegram } from './telegram.js';

@Injectable()
export class Brief {
  constructor(private readonly advisor: Advisor, private readonly telegram: Telegram) {}

  async run(file: string, options: { ai: boolean; send: boolean }) {
    const rows = readTable(await readFile(file, 'utf8')).map(analyze).sort(rank);
    const urgent = rows.filter(row => row.signals.length).slice(0, 3);
    const advice = await this.advisor.choose(urgent, options.ai);
    const { text, html, report } = render(rows, advice.selected, advice.source);

    const path = `reports/${rows[0]!.last.date}.txt`;
    await mkdir('reports', { recursive: true });
    await writeFile(path, report, 'utf8');

    console.log(text);
    if (advice.reason) console.warn(`\n${advice.reason}. Использованы правила.`);
    else if (urgent.length) console.log(`\nРекомендации · ${advice.source === 'model' ? 'правила и локальная модель' : 'правила'}`);
    console.log(`Полный отчёт · ${path}`);
    if (options.send) {
      const id = await this.telegram.send(html);
      console.log(`Telegram подтвердил отправку сообщения № ${id}.`);
    } else {
      console.log('Предпросмотр. Для отправки добавьте --send.');
    }
  }
}
