import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';

type Update = { message?: { text?: string; chat: { id: number; type: string } } };
type Receipt = { message_id: number; chat: { id: number } };

@Injectable()
export class Telegram {
  private async request<T>(method: string, params: object): Promise<T> {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token || !/^\d+:[A-Za-z0-9_-]+$/.test(token)) {
      throw new Error('Проверьте TELEGRAM_BOT_TOKEN в .env.');
    }
    let response: Response;
    try {
      response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params), signal: AbortSignal.timeout(15_000), redirect: 'error',
      });
    } catch {
      // Не выводим причину fetch целиком. URL содержит токен.
      throw new Error('Нет ответа Telegram. Перед повторной отправкой проверьте чат.');
    }
    const data = await response.json().catch(() => null) as
      { ok: boolean; result: T; parameters?: { retry_after?: number } } | null;
    if (!response.ok || !data?.ok || !data.result) {
      const delay = data?.parameters?.retry_after;
      const hint = delay ? `Повторите через ${delay} с.` : 'Проверьте токен, чат и права бота.';
      throw new Error(`Telegram, HTTP ${response.status}. ${hint}`);
    }
    return data.result;
  }

  async send(html: string): Promise<number> {
    const id = process.env.TELEGRAM_CHAT_ID ?? '';
    if (!/^-?[1-9]\d*$/.test(id)) throw new Error('Укажите TELEGRAM_CHAT_ID в .env.');
    const sent = await this.request<Receipt>('sendMessage', {
      chat_id: id, text: html, parse_mode: 'HTML', disable_notification: true,
      link_preview_options: { is_disabled: true },
    });
    if (String(sent.chat?.id) !== id || !Number.isSafeInteger(sent.message_id) || sent.message_id <= 0) {
      throw new Error('Telegram не подтвердил отправку в заданный чат. Проверьте его перед повтором.');
    }
    return sent.message_id;
  }

  // Для нового бота. Чужой /start не может подменить получателя.
  async findPrivateChat() {
    const { username } = await this.request<{ username: string }>('getMe', {});
    const code = randomBytes(10).toString('hex');
    console.log(`В течение минуты откройте ссылку и нажмите «Запустить».\nhttps://t.me/${username}?start=${code}`);
    const until = Date.now() + 60_000;
    while (Date.now() < until) {
      const updates = await this.request<Update[]>('getUpdates', { timeout: 5 });
      const match = updates.find(({ message }) =>
        message?.chat.type === 'private' && message.text === `/start ${code}`);
      if (match?.message) return match.message.chat.id;
      if (updates.length) await new Promise(resolve => setTimeout(resolve, 1200));
    }
    throw new Error('Бот не получил нужный /start. Повторите с новой ссылкой и отдельным ботом.');
  }
}
