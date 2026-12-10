import { WebhookClient } from 'discord.js';
import util from 'node:util';

const originalLog = console.log;
const originalError = console.error;
let logWebhook: WebhookClient | null = null;

function getWebhook(): WebhookClient | null {
  if (!logWebhook && process.env.LOG_WEBHOOK_URL) {
    logWebhook = new WebhookClient({ url: process.env.LOG_WEBHOOK_URL });
  }
  return logWebhook;
}

function sendToWebhook(msg: string, isError = false) {
  if (!msg || msg.trim().length === 0) return;

  const webhook = getWebhook();
  if (!webhook) return;

  const safeMsg = msg.length > 1900 ? `${msg.slice(0, 1900)}... [truncated]` : msg;
  const content = isError
    ? `**Error:**\n\`\`\`\n${safeMsg}\n\`\`\`||@here||`
    : `\`${safeMsg}\``;

  webhook.send({ content }).catch((e) => {
    process.stderr.write(`[Logger Error] Failed to send to webhook: ${e.message}\n`);
  });
}

export function initLogger() {
  console.log = (...args) => {
    originalLog.apply(console, args);
    sendToWebhook(util.format(...args), false);
  };

  console.error = (...args) => {
    originalError.apply(console, args);
    sendToWebhook(util.format(...args), true);
  };
}