// GET https://api.digiphile.co/api/customer/purchases/bundle/01KNTJNCQPWM1SV78KV1F6SZ3K (replace with tier id?)
// POST https://api.digiphile.co/api/customer/checkout/estimate-tax  {"bundleId":"01KNTJNCQPWM1SV78KV1F6SZ3K","baseTierId":"01KNTJNCSG5WT3X1F5R7G88X7P"}
// GET https://api.digiphile.co/api/customer/bundles/01KNTJNCQPWM1SV78KV1F6SZ3K/tier-availability returns tiers and stock. no names though.
import { parseDigiphileBundle } from "../parsers/digiphile.parser";
import { insertBundle, getBundleThreadId, getBundle, updateBundleEndsAt } from "../db/bundles.repo";
import { notifyNewBundle, notifyExtension } from "../discord/notifier";

let isTestMode = process.argv.includes('--test');

export async function checkDigiphileBundles() {
  try {
    const res = await fetch("https://api.digiphile.co/api/customer/bundles");
    const bundles = await res.json() as any[];

    for (const b of bundles) {
      if (b.status !== "Active") continue;
      
      const storedBundle = await getBundle("digiphile", b.id);

      const parsed = await parseDigiphileBundle(b.id);

      if (parsed) {
        if (storedBundle) {
             // Only check for extension if the stored bundle has already expired (or is in the past)
             if (parsed.endsAt && storedBundle.endsAt && 
                 storedBundle.endsAt.getTime() < Date.now() && 
                 parsed.endsAt.getTime() > storedBundle.endsAt.getTime() + 1000 * 60 * 60) {
                 
                 console.log(`[Digiphile] Bundle Extended: ${parsed.name}`);
                 await updateBundleEndsAt("digiphile", parsed.externalId, parsed.endsAt);
                 await notifyExtension(parsed, storedBundle.endsAt);
             }
             const threadIds = await getBundleThreadId("digiphile", parsed.externalId);
             if (!threadIds || threadIds.length === 0) {
                 console.log(`[Digiphile] Backfilling thread_id for ${parsed.name}`);
                 await notifyNewBundle(parsed);
             }
             continue;
        } else {
             await insertBundle(parsed);
        }
        
        console.log(`[Digiphile] New Bundle: ${parsed.name}`);

        // Notify Discord
        await notifyNewBundle(parsed);
      }
    }
  } catch (error) {
    console.error("[Digiphile] Error scraping:", error);
  }
}