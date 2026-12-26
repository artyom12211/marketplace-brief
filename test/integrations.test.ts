import 'reflect-metadata';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, copyFileSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Advisor } from '../src/advisor.js';
import { Brief } from '../src/brief.js';
import { Telegram } from '../src/telegram.js';

const file = resolve('data/shop.csv');
const path = 'reports/2026-10-08.txt';
const token = '1:dummy';
function setup(t: TestContext) {
  const cwd = process.cwd();
  const temp = mkdtempSync(join(tmpdir(), 'marketplace-brief-'));
  t.after(() => {
    process.chdir(cwd);
    rmSync(temp, { recursive: true, force: true });
  });
  mkdirSync(join(temp, 'prompts'));
  copyFileSync('prompts/actions.txt', join(temp, 'prompts/actions.txt'));
  process.chdir(temp);
  process.env.TELEGRAM_BOT_TOKEN = token;
  process.env.TELEGRAM_CHAT_ID = '123';
  process.env.AI_URL = 'http://127.0.0.1:11434/v1';
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'warn', () => {});
  return new Brief(new Advisor(), new Telegram());
}

const response = (content: string) => Response.json({ choices: [{ message: { content } }] });
const receipt = (id: number) => Response.json({ ok: true, result: { chat: { id }, message_id: 7 } });

test('Один запрос к модели, запись файла, одна отправка в указанный чат', async t => {
  const brief = setup(t);
  const calls = t.mock.method(globalThis, 'fetch', async (url: string | URL, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (String(url).endsWith('/chat/completions')) {
      assert.equal(body.messages.length, 2);
      assert.doesNotMatch(body.messages[1].content, /BOX-12|3168|TELEGRAM/);
      assert.match(body.messages[1].content, /В пути/);
      return response('{"p1":"shipment","p2":"bids","p3":"price"}');
    }
    assert.ok(existsSync(path));
    assert.equal(body.chat_id, '123');
    assert.equal(body.parse_mode, 'HTML');
    assert.equal(body.disable_notification, true);
    assert.match(body.text, /Сверьте дату и объём/);
    assert.doesNotMatch(body.text, /JAR-07|dummy/);
    return receipt(123);
  });
  await brief.run(file, { ai: true, send: true });
  assert.equal(calls.mock.callCount(), 2);
  assert.match(readFileSync(path, 'utf8'), /поставки\. \(модель\)/);
});

test('Ошибка модели и недопустимое действие сохраняют рабочую сводку', async t => {
  const brief = setup(t);
  const calls = t.mock.method(globalThis, 'fetch', async () => response('{"p1":"price","p2":"bids","p3":"price"}'));
  await brief.run(file, { ai: true, send: false });
  const result = readFileSync(path, 'utf8');
  assert.match(result, /пополнить запас\. \(правила\)/);
  calls.mock.mockImplementation(async () => { throw new Error('timeout'); });
  await brief.run(file, { ai: true, send: false });
  assert.equal(readFileSync(path, 'utf8'), result);
  await brief.run(file, { ai: false, send: false });
  assert.equal(calls.mock.callCount(), 2);
});

test('Telegram недоступен. Отчёт сохранён, повторов и токена в ошибке нет', async t => {
  const brief = setup(t);
  const calls = t.mock.method(globalThis, 'fetch', async (url: string) => { throw new Error(url); });
  await assert.rejects(brief.run(file, { ai: false, send: true }), (err: Error) => {
    assert.match(err.message, /Нет ответа Telegram/);
    assert.ok(!err.message.includes(token));
    return true;
  });
  assert.match(readFileSync(path, 'utf8'), /JAR-07/);
  assert.equal(calls.mock.callCount(), 1);
});

test('Проверяем ответ Telegram, а не только HTTP. Учитываем лимит и ID чата', async t => {
  setup(t);
  const bot = new Telegram();
  const api = t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: false }));
  await assert.rejects(bot.send('Тест'), /Telegram/);
  api.mock.mockImplementation(async () => Response.json({ ok: false, parameters: { retry_after: 12 } }, { status: 429 }));
  await assert.rejects(bot.send('Тест'), /через 12 с/);
  api.mock.mockImplementation(async () => receipt(456));
  await assert.rejects(bot.send('Тест'), /не подтвердил/);
  api.mock.mockImplementation(async () => receipt(123));
  assert.equal(await bot.send('Тест'), 7);
  assert.equal(api.mock.callCount(), 4);
});

test('Личный чат определяется только по одноразовой команде запуска', async t => {
  setup(t);
  let link = '';
  t.mock.method(console, 'log', (line: string) => { link = line; });
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.endsWith('getMe')) return Response.json({ ok: true, result: { username: 'test_bot' } });
    const text = `/start ${link.split('?start=')[1]}`;
    return Response.json({ ok: true, result: [
      { message: { text: '/start', chat: { type: 'private', id: 100 } } },
      { message: { text, chat: { type: 'group', id: -200 } } },
      { message: { text, chat: { type: 'private', id: 123 } } },
    ] });
  });
  assert.equal(await new Telegram().findPrivateChat(), 123);
  assert.match(link, /https:\/\/t\.me\/test_bot\?start=[a-f0-9]{20}/);
});
