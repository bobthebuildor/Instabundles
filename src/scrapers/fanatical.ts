import { parseFanaticalBundle, parseFanaticalBooks, parseCharityBundle } from "../parsers/fanatical.parser";
import { getBundle, getBundleThreadId, insertBundle } from "../db/bundles.repo";
import { getSteamLink } from "../utils/steam";
import { notifyNewBundle } from "../discord/notifier";
import { ParsedBundle } from "../types/bundle";
import fs from 'node:fs';
import path from 'node:path';

const configPath = path.join(__dirname, '..', '..', 'config.json');
const config = JSON.parse(fs.readFileSync(configPath, 'utf8')).stores.fanatical;

interface FanaticalResponse {
  pickandmix: Array<{
      type: string;
      _id: string;
      slug: string;
      name: string;
      cover_image: string;
      sku: string;
      tiers: Array<{
        quantity: number;
        price: Record<string, number>;
      }>;
      products: Array<{
        _id: string;
        name: string;
        slug: string;
        cover_image: string;
      }>;
      valid_until: string;
  }>;
}

export interface AlgoliaBundle {
  product_id: string;
  slug: string;
  name: string;
  cover: string;
  type: string;
  display_type: string;
  collections: string[];
  sku: string;
  mystery: boolean;
  available_valid_from: number;
  available_valid_until: number;
  bundle_tiers: Array<{
    _id: string;
    displayTotal: number;
    downloadTotal: number;
    deliveredProducts: number;
    price: Record<string, number>;
    products: Array<{
      product_id: string;
      name: string;
      slug: string;
      cover: string;
      type: string;
    }> | null;
  }>;
}


export async function checkFanaticalBundles() {
  try {
    const res = await fetch("https://fanatical.com/api/all");
    const json = await res.json() as FanaticalResponse;

    for (const b of json.pickandmix) {
      if (b.type !== "bundle") continue;
      
      const parsed = parseFanaticalBundle(
        b._id, b.slug, b.name, b.cover_image, b.type, b.sku, b.tiers, b.products, b.valid_until
      );

      await Promise.all(parsed.items.map(async (item) => {
        const steamUrl = await getSteamLink(item.name);
        if (steamUrl) item.url = steamUrl;
      }));

      await processParsedBundle(parsed);
    }
  } catch (error) {
    console.error("[Fanatical] Error scraping:", error);
  }
}

export async function checkFanaticalBooks() {
  try {
    const res = await fetch("https://www.fanatical.com/api/algolia/bundles");
    if (!res.ok) {throw new Error(`HTTP ${res.status}: ${res.statusText}`)};

    const json = (await res.json()) as AlgoliaBundle[];

    for (const b of json) {
      if (b.mystery == true) {
        // console.log(`[Fanatical] Bundle ${b.slug} skipped as it's a mystery bundle`);
        continue;
      };

      if (b.available_valid_until == 32535216000) {
        // console.log(`[Fanatical] Bundle ${b.slug} skipped as it's expiry date is in 3001`);
        continue;
      }

      if (b.display_type == "bundle" && b.type == "bundle") {
        await checkCharityBundle(b);
        continue;
      }

      if (b.display_type !== "book-bundle" && b.display_type !== "comic-bundle" && b.display_type !== "bundle") {
        // console.log(`[Fanatical] Bundle ${b.slug} skipped as it's not a comic, book or game bundle`);
        continue;
      };

      if (b.type == "pick-and-mix") {
        // console.log(`[Fanatical] Bundle ${b.slug} skipped as it's a pick & mix bundle`);
        continue;
      };

      if (config.skipFanaticalTechBooks == true) {
        const ignoredCollections = ["Technology & Programming", "eLearning"];
        if (b.collections?.some((c) => ignoredCollections.includes(c))) {
          //console.log(`[Fanatical] Bundle ${b.slug} skipped due to ignored collection`);
          continue;
        }
      }

      const parsed = parseFanaticalBooks(b);
      await processParsedBundle(parsed);
    }
  } catch (error) {
    console.error("[Fanatical] Error scraping:", error);
  }
}

export async function checkCharityBundle(b: AlgoliaBundle) {
  try {
    const parsed = parseCharityBundle(b);
    
    await Promise.all(parsed.items.map(async (item) => {
        const steamUrl = await getSteamLink(item.name);
        if (steamUrl) item.url = steamUrl;
    }));

    await processParsedBundle(parsed);
  } catch (error) {
    console.error("[Fanatical] Error scraping:", error);
  }
}

async function processParsedBundle(parsed: ParsedBundle) {
  const storedBundle = await getBundle("fanatical", parsed.externalId);
  if (storedBundle) {
    const threadIds = await getBundleThreadId("fanatical", parsed.externalId);
    if (!threadIds || threadIds.length === 0) {
      console.log(`[Fanatical] Backfilling thread_id for ${parsed.name}`);
      await notifyNewBundle(parsed);
    }
    return;
  }

  await insertBundle(parsed);
  console.log(`[Fanatical] New Bundle: ${parsed.name}`);
  await notifyNewBundle(parsed);
}