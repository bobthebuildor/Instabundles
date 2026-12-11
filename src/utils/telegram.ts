import axios from 'axios';
import { ParsedBundle } from '../types/bundle';

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || 'BOTTOKEN';
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || 'NOID';

export async function sendBundleToTelegram(bundle: ParsedBundle): Promise<void> {
  try {
    const payload = {
      id: bundle.externalId,
      store: bundle.store,
      type: bundle.type,
      name: bundle.name,
      headline: bundle.headline,
      url: bundle.url,
      image_url: bundle.imageUrl,
      ends_at: bundle.endsAt,
      keyExpiryDate: bundle.keyExpiryDate,
      items: bundle.items,
      tiers: bundle.tiers,
      charityInfo: bundle.charityInfo
    };

    let text = JSON.stringify(payload);
    if (text.length > 4000) {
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
}