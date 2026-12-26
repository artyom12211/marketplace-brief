import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { Advisor } from './advisor.js';
import { Brief } from './brief.js';
import { Telegram } from './telegram.js';

@Module({ providers: [Advisor, Telegram, Brief] })
class BriefModule {}

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      send: { type: 'boolean' }, 'no-ai': { type: 'boolean' },
      'chat-id': { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    },
    allowPositionals: true,
  });
  if (values.help) {
    console.log(`npm start -- [путь.csv] [--no-ai] [--send]
По умолчанию используется data/shop.csv, отправка выключена.
--no-ai     Использовать только правила.
--send      Отправить сводку в Telegram.
--chat-id   Узнать ID личного чата с новым ботом без отправки отчёта.`);
    return;
  }
  if (positionals.length > 1 || (values['chat-id'] && (values.send || positionals.length || values['no-ai']))) {
    throw new Error('Проверьте параметры запуска. Справка доступна по npm start -- --help.');
  }
  if (existsSync('.env')) process.loadEnvFile();
  const app = await NestFactory.createApplicationContext(BriefModule, { logger: false, abortOnError: false });
  try {
    if (values['chat-id']) {
      const id = await app.get(Telegram).findPrivateChat();
      console.log(`Внесите в .env строку TELEGRAM_CHAT_ID=${id}`);
    } else {
      await app.get(Brief).run(positionals[0] ?? 'data/shop.csv', { ai: !values['no-ai'], send: !!values.send });
    }
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Не удалось подготовить сводку.');
  process.exitCode = 1;
});
