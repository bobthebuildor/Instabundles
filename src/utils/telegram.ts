/*import axios from 'axios';
import { ParsedBundle } from '../types/bundle';

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || 'BOTTOKEN';
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || 'NOID';

export async function sendBundleToTelegram(bundle: ParsedBundle): Promise<void> {
  try {
    const payload = {
      id: bundle.externalId,
      store: bundle.store,
      name: bundle.name,
      url: bundle.url,
      image_url: bundle.imageUrl,
      ends_at: bundle.endsAt,
      items: bundle.items,
      tiers: bundle.tiers,
    };

    // Send as a JSON blob in the message text. Telegram messages max out at 4096 chars,
    // so we truncate items if needed to stay under the limit.
    let text = JSON.stringify(payload);
    if (text.length > 4000) {
      // Trim items array to keep message small; Devvit will still get title/url/ends_at
      const trimmed = { ...payload, items: payload.items.slice(0, 10), tiers: [] };
      text = JSON.stringify(trimmed);
    }

    await axios.post(
      `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`,
      {
        chat_id: TELEGRAM_CHAT_ID,
        text,
      }
    );

    console.log(`[Telegram] Sent bundle: ${bundle.name}`);
  } catch (err: any) {
    console.error('[Telegram] Failed to send bundle:', err?.response?.data || err.message);
  }
}*/