import { parseHumbleBundle, parseHumbleChoice, parseHumbleBooks } from "../parsers/humble.parser";
import { insertBundle, insertImpactLink, getImpactLink, getBundleThreadId, getBundle, updateBundleEndsAt } from "../db/bundles.repo";
import { ParsedBundle } from "../types/bundle";
import { getSteamLink } from "../utils/steam";
import { generateImpactLink } from "../utils/impact";
import { notifyNewBundle, notifyExtension } from "../discord/notifier";
import * as cheerio from "cheerio";

let isTestMode = process.argv.includes('--test');

export async function checkHumbleChoice(verbose: boolean = false) {
  try {
    const headers = {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    };
    const res = await fetch("https://www.humblebundle.com/membership", { headers });
    const html = await res.text();
    const $ = cheerio.load(html);
    
    var scriptContent = "";
    var choiceInfo: any[] | undefined;

    // find and get the script containing info
    $("script").each((_, element) => {
        const text = $(element).html() || "";
        if (text.includes("self.__next_f.push([1,")) {
            const match = text.match(/self\.__next_f\.push\(\[\s*1\s*,\s*("(?:[^"\\]|\\.)*")\s*\]\)/);
            if (match) {
            scriptContent += JSON.parse(match[1]);
            }
        }
    });

    // strip stupid chars from thingy
    for (const line of scriptContent.split("\n")) {
        if (!line.includes('"feedItems"')) continue;

        const colonIndex = line.indexOf(":");
        if (colonIndex === -1) continue;

        const jsonPart = line.slice(colonIndex + 1); // strips "3f:"
        const parsedLine = JSON.parse(jsonPart);     // -> ["$", "$L7d", "...", { feedItems: [...] }]

        // find the object inside the array that holds feedItems
        const propsObj = parsedLine.find((el: any) => el && typeof el === "object" && "feedItems" in el);
        if (propsObj) {
            choiceInfo = propsObj.subscriptionProducts  ;
            break;
        }
    }

    const parsed = await parseHumbleChoice(html);

    if (parsed) {
      const storedBundle = await getBundle("humble", parsed.externalId);
      if (storedBundle) {
        const threadIds = await getBundleThreadId("humble", parsed.externalId);
        if (!threadIds || threadIds.length === 0) {
             console.log(`[Humble] Backfilling thread_id for ${parsed.name}`);
             await notifyNewBundle(parsed);
        }
        if (verbose) console.log(`[Humble] Choice bundle "${parsed.name}" already exists/processed.`);
        return;
      }

      await Promise.all(parsed.items.map(async (item) => {
        const steamUrl = await getSteamLink(item.name);
        if (steamUrl) item.url = steamUrl;
      }));

      await insertBundle(parsed);
      console.log(`[Humble] New Choice Bundle: ${parsed.name}`);

      // Generate Impact Link
      const nameParts = parsed.name.split(' ');
      let customPath = "";
      if (nameParts.length >= 2 && /^\d{4}$/.test(nameParts[1])) {
        const month = nameParts[0].toLowerCase();
        const year = nameParts[1];
        customPath = `dsc_${month}-${year}Choice`;
      } else {
        const now = new Date();
        const month = now.toLocaleString('en-US', { month: 'long' }).toLowerCase();
        const year = now.getFullYear();
        customPath = `dsc_${month}${year}Choice`;
      }
      console.log(parsed.externalId, customPath, parsed.url)
      
      let impactLink = await getImpactLink("humble", parsed.externalId, true);
      if (!impactLink) {
        impactLink = await generateImpactLink("humble", parsed.url, parsed.externalId, customPath);
        if (impactLink) await insertImpactLink(parsed.externalId, impactLink, "humble", true);
      }
      if (impactLink) parsed.url = impactLink;

      // Notify Discord
      await notifyNewBundle(parsed);
    }
  } catch (error) {
    console.error("[Humble] Error scraping Choice:", error);
  }
}

export async function checkHumbleBundles() {
  try {
    const headers = {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    };
    const res = await fetch("https://www.humblebundle.com/games", { headers });
    const html = await res.text();
    const $ = cheerio.load(html);
    
    var scriptContent = "";
    var bundleFeed: any[] | undefined;

    // find and get the script containing info
    $("script").each((_, element) => {
        const text = $(element).html() || "";
        if (text.includes("self.__next_f.push([1,")) {
            const match = text.match(/self\.__next_f\.push\(\[\s*1\s*,\s*("(?:[^"\\]|\\.)*")\s*\]\)/);
            if (match) {
            scriptContent += JSON.parse(match[1]);
            }
        }
    });

    // strip stupid chars from thingy
    for (const line of scriptContent.split("\n")) {
        if (!line.includes('"feedItems"')) continue;

        const colonIndex = line.indexOf(":");
        if (colonIndex === -1) continue;

        const jsonPart = line.slice(colonIndex + 1); // strips "3f:"
        const parsedLine = JSON.parse(jsonPart);     // -> ["$", "$L7d", "...", { feedItems: [...] }]

        // find the object inside the array that holds feedItems
        const propsObj = parsedLine.find((el: any) => el && typeof el === "object" && "feedItems" in el);
        if (propsObj) {
            bundleFeed = propsObj.feedItems;
            break;
        }
    }

    if (!bundleFeed) return;

    for (const bBase of bundleFeed) {
        const b = bBase.value;
        console.log(`[Ingest] Processing: ${b.title} | ID: ${b.productKey}`);
        if (!b || b.productType !== "humble-bundle") continue;

        const bundleUrl = `https://www.humblebundle.com${b.url}`;
        const storedBundle = await getBundle("humble", b.productKey);

        const halfBundle: ParsedBundle = {
            store: "humble",
            isChoice: false,
            externalId: b.productKey,
            slug: b.slug,
            type: "game",
            platform: "humble",
            name: b.title,
            url: bundleUrl,
            imageUrl: b.thumbnail,
            endsAt: b.endDate ? new Date(b.endDate) : undefined,
            tiersAreCumulative: true,
            rawData: b,
            items: [],
            tiers: [],
        };

        if (storedBundle) {
          // Check for extension
          if (
              halfBundle.endsAt &&
              storedBundle.endsAt &&
              storedBundle.endsAt.getTime() < Date.now() &&
              halfBundle.endsAt.getTime() > storedBundle.endsAt.getTime() + 1000 * 60 * 60
          ) {
              console.log(`[Humble] Bundle Extended: ${halfBundle.endsAt}`);
              await updateBundleEndsAt("humble", halfBundle.externalId, halfBundle.endsAt);
              await notifyExtension(halfBundle, storedBundle.endsAt);
          }

          // backfill discord thread if missing (fetch full page so items/tiers/links are filled)
          const threadIds = await getBundleThreadId("humble", b.productKey);
          if (!threadIds || threadIds.length === 0) {
              const bundleHtml = await fetch(bundleUrl, { headers }).then((r) => r.text());
              const fullBundle = await parseHumbleBundle(bundleHtml, bundleUrl, b.productKey);
              if (fullBundle) {
              await Promise.all(
                  fullBundle.items.map(async (item) => {
                  const steamUrl = await getSteamLink(item.name);
                  if (steamUrl) item.url = steamUrl;
                  })
              );

              let impactLink = await getImpactLink("humble", fullBundle.externalId);
              if (!impactLink && !isTestMode) {
                  impactLink = await generateImpactLink("humble", fullBundle.url, fullBundle.externalId);
                  if (impactLink && impactLink.length > 0) {
                  await insertImpactLink(fullBundle.externalId, impactLink, "humble", false);
                  }
              }
              if (impactLink) fullBundle.url = impactLink;

              await notifyNewBundle(fullBundle);
              console.log(`[Humble] Backfilling thread_id for ${fullBundle.name}`)
              }
          }
          
          console.log(`[Humble] ${halfBundle.name} is already in the database`)

          continue;
        }


        const html = await fetch(bundleUrl, { headers }).then(r => r.text());
        const parsed = await parseHumbleBundle(html, bundleUrl, b.productKey);

        if (parsed) {
            // steam gen
            await Promise.all(parsed.items.map(async (item) => {
                const steamUrl = await getSteamLink(item.name);
                if (steamUrl) item.url = steamUrl;
            }));
            
            await insertBundle(parsed);

            console.log(`[Humble] New Bundle: ${parsed.name}`);

            // impact gen
            let impactLink = await getImpactLink("humble", parsed.externalId);
            if (!impactLink && !isTestMode) { 
            impactLink = await generateImpactLink("humble", parsed.url, parsed.externalId); 
            if (impactLink && impactLink.length > 0) await insertImpactLink(parsed.externalId, impactLink, "humble", false);
            }
            if (impactLink) parsed.url = impactLink;

            // Notify Discord
            await notifyNewBundle(parsed);
        } else {console.error("uhh something fucked up in the parsed thingy")}
    }
  } catch (error) {
    console.error("[Humble] Error scraping:", error);
  }
}

export async function checkHumbleBooks() {
  try {
    const headers = {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    };
    const res = await fetch("https://www.humblebundle.com/books", { headers });
    const html = await res.text();
    const $ = cheerio.load(html);
    
    var scriptContent = "";
    var bundleFeed: any[] | undefined;

    // find and get the script containing info
    $("script").each((_, element) => {
        const text = $(element).html() || "";
        if (text.includes("self.__next_f.push([1,")) {
            const match = text.match(/self\.__next_f\.push\(\[\s*1\s*,\s*("(?:[^"\\]|\\.)*")\s*\]\)/);
            if (match) {
            scriptContent += JSON.parse(match[1]);
            }
        }
    });

    // strip stupid chars from thingy
    for (const line of scriptContent.split("\n")) {
        if (!line.includes('"feedItems"')) continue;

        const colonIndex = line.indexOf(":");
        if (colonIndex === -1) continue;

        const jsonPart = line.slice(colonIndex + 1); // strips "3f:"
        const parsedLine = JSON.parse(jsonPart);     // -> ["$", "$L7d", "...", { feedItems: [...] }]

        // find the object inside the array that holds feedItems
        const propsObj = parsedLine.find((el: any) => el && typeof el === "object" && "feedItems" in el);
        if (propsObj) {
            bundleFeed = propsObj.feedItems;
            break;
        }
    }

    if (!bundleFeed) return;

    for (const bBase of bundleFeed) {
        const b = bBase.value;
        console.log(`[Ingest] Processing: ${b.title} | ID: ${b.productKey}`);
        if (!b || b.productType !== "humble-bundle") continue;

        const bundleUrl = `https://www.humblebundle.com${b.url}`;
        const storedBundle = await getBundle("humble", b.productKey);

        const halfBundle: ParsedBundle = {
            store: "humble",
            isChoice: false,
            externalId: b.productKey,
            slug: b.slug,
            type: "book",
            platform: "humble",
            name: b.title,
            url: bundleUrl,
            imageUrl: b.thumbnail,
            endsAt: b.endDate ? new Date(b.endDate) : undefined,
            tiersAreCumulative: true,
            rawData: b,
            items: [],
            tiers: [],
        };

        if (storedBundle) {
          // Check for extension
          if (
              halfBundle.endsAt &&
              storedBundle.endsAt &&
              storedBundle.endsAt.getTime() < Date.now() &&
              halfBundle.endsAt.getTime() > storedBundle.endsAt.getTime() + 1000 * 60 * 60
          ) {
              console.log(`[Humble Books] Bundle Extended: ${halfBundle.endsAt}`);
              await updateBundleEndsAt("humble", halfBundle.externalId, halfBundle.endsAt);
              await notifyExtension(halfBundle, storedBundle.endsAt);
          }

          // backfill discord thread if missing (fetch full page so items/tiers/links are filled)
          const threadIds = await getBundleThreadId("humble", b.productKey);
          if (!threadIds || threadIds.length === 0) {
              const bundleHtml = await fetch(bundleUrl, { headers }).then((r) => r.text());
              const fullBundle = await parseHumbleBooks(bundleHtml, bundleUrl, b.productKey);
              if (fullBundle) {
              let impactLink = await getImpactLink("humble", fullBundle.externalId);
              if (!impactLink && !isTestMode) {
                  impactLink = await generateImpactLink("humble", fullBundle.url, fullBundle.externalId);
                  if (impactLink && impactLink.length > 0) {
                  await insertImpactLink(fullBundle.externalId, impactLink, "humble", false);
                  }
              }
              if (impactLink) fullBundle.url = impactLink;

              await notifyNewBundle(fullBundle);
              console.log(`[Humble] Backfilling thread_id for ${fullBundle.name}`)
              }
          }
          
          console.log(`[Humble] ${halfBundle.name} is already in the database`)

          continue;
        }


        const html = await fetch(bundleUrl, { headers }).then(r => r.text());
        const parsed = await parseHumbleBooks(html, bundleUrl, b.productKey);

        if (parsed) {
            await insertBundle(parsed);

            console.log(`[Humble Books] New Bundle: ${parsed.name}`);

            // impact gen
            let impactLink = await getImpactLink("humble", parsed.externalId);
            if (!impactLink && !isTestMode) { 
            impactLink = await generateImpactLink("humble", parsed.url, parsed.externalId); 
            if (impactLink && impactLink.length > 0) await insertImpactLink(parsed.externalId, impactLink, "humble", false);
            }
            if (impactLink) parsed.url = impactLink;

            // Notify Discord
            await notifyNewBundle(parsed);
        } else {console.error("uhh something fucked up in the parsed thingy")}
    }
  } catch (error) {
    console.error("[Humble Books] Error scraping:", error);
  }
}