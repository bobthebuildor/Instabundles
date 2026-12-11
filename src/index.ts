import 'dotenv/config';
import './discord/logger';
import { startDiscordBot } from './discord/index';
import { checkHumbleBooks, checkHumbleBundles, checkHumbleChoice} from './scrapers/humble';
import { checkFanaticalBooks, checkFanaticalBundles } from './scrapers/fanatical';
// import { checkGmgBundles } from './scrapers/gmg'; CURRENTLY BROKEN. FUCK GMG
import { checkForExpiry } from './discord/notifier';
import { checkDigiphileBundles } from './scrapers/digiphile';
import { initLogger } from './discord/logger';

async function runScraperCycle() {
  console.log(`[Cron] Started at ${new Date().toTimeString()}`);
  
  try {
    //await checkHumbleBundles();
    //await checkHumbleBooks();
    //await checkFanaticalBundles();
    await checkFanaticalBooks();
    // await checkGmgBundles(); CURRENTLY BROKEN. FUCK GMG
    //await checkDigiphileBundles();
    //await checkForExpiry();
    console.log('[Cron] Cycle complete.');
  } catch (error) {
    console.error('[Cron] Critical error in scraper cycle:', error);
  }

  scheduleNextRun();
}

function scheduleNextRun() {
  const now = new Date();
  
  const intervalMs = parseInt(process.env.INTERVAL || '610000');
  const intervalMinutes = Math.floor(intervalMs / 60000);
  const extraMs = intervalMs % 60000;

  const minutesPastLastMark = now.getMinutes() % intervalMinutes;
  const minutesToNextMark = intervalMinutes - minutesPastLastMark;
  
  const msToNextCleanMark = 
    (minutesToNextMark * 60 * 1000) - 
    (now.getSeconds() * 1000) - 
    now.getMilliseconds();

  let delay = msToNextCleanMark + extraMs;

  if (delay > intervalMs) {
    delay -= (intervalMinutes * 60 * 1000);
  }
  
  if (delay <= 0) {
    delay += (intervalMinutes * 60 * 1000);
  }

  const nextDate = new Date(now.getTime() + delay);
  console.log(`[Cron] Next run scheduled in ${Math.round(delay / 1000)}s | at ${nextDate.toTimeString()}`);
  
  setTimeout(runScraperCycle, delay);
}

function scheduleHumbleChoice() {
  const now = new Date();
  
  const getFirstTuesday = (year: number, month: number) => {
    const date = new Date(year, month, 1, 19, 1, 0, 0);
    const day = date.getDay();
    const daysUntilTuesday = (2 - day + 7) % 7;
    date.setDate(date.getDate() + daysUntilTuesday);
    return date;
  };

  let target = getFirstTuesday(now.getFullYear(), now.getMonth());

  // if it's already past this month we wait for next month
  if (target.getTime() <= now.getTime()) {
    target = getFirstTuesday(now.getFullYear(), now.getMonth() + 1);
  }

  const delay = target.getTime() - now.getTime();
  // handle signed 32-bit integer overflow
  const maxDelay = 2147483647;
  
  if (delay > maxDelay) {
    console.log(`[Cron] Next Humble Choice check is on ${target.toDateString()}. Waiting 24 days (max timeout)...`);
    setTimeout(scheduleHumbleChoice, maxDelay);
    return;
  }

  console.log(`[Cron] Next Humble Choice check scheduled for ${target.toString()}`);

  setTimeout(async () => {
    console.log('[Cron] Running scheduled Humble Choice check...');
    try {
      await checkHumbleChoice();
    } catch (error) {
      console.error('[Cron] Error running Humble Choice check:', error);
    }
    scheduleHumbleChoice();
  }, delay);
}

async function main() {
  try {
    initLogger();
    await startDiscordBot();
    console.log('[Startup] Checking Humble Choice...');
    await checkHumbleChoice(true);
    runScraperCycle();
    scheduleHumbleChoice();
    
  } catch (error) {
    console.error('Fatal startup error:', error);
    process.exit(1);
  }
}

main();