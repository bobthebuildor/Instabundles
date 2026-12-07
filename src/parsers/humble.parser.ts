import { ParsedBundle, ParsedBundleItem, Tier, TierPrice, CharityInfo } from "../types/bundle";
import { getStoredCookie, saveCookie } from "../utils/cookie";
import * as cheerio from "cheerio";

const vatRates: Record<string, number> = {
  EUR: 0.21,
  GBP: 0.20,
  USD: 0
}

function extractFlightStream(html: string): string {
  const $ = cheerio.load(html);
  let stream = "";

  $("script").each((_, element) => {
    const text = $(element).html() || "";
    if (!text.includes("self.__next_f.push([1,")) return;

    const regex = /self\.__next_f\.push\(\[\s*1\s*,\s*("(?:[^"\\]|\\.)*")\s*\]\)/g;
    let match;
    while ((match = regex.exec(text)) !== null) {
      try {
        stream += JSON.parse(match[1]);
      } catch {
        // Ignore malformed flight chunk
      }
    }
  });

  return stream;
}

function cleanAndParseJson(payload: string): any {
  try {
    return JSON.parse(payload);
  } catch {
    try {
      // Escape unescaped control characters (0x00 to 0x1F) that break JSON.parse
      const sanitized = payload.replace(/[\u0000-\u001F]/g, (ch) => {
        if (ch === "\n") return "\\n";
        if (ch === "\r") return "\\r";
        if (ch === "\t") return "\\t";
        return "";
      });
      return JSON.parse(sanitized);
    } catch {
      return undefined;
    }
  }
}

function parseFlightChunks(stream: string): Map<string, any> {
  const chunks = new Map<string, any>();
  const rawLines = stream.split("\n");
  const reassembled: { id: string; payload: string }[] = [];

  for (const line of rawLines) {
    // Flight chunks start with `<hexId>:` e.g. "0:", "e:", "7d:", "21:"
    const match = line.match(/^([0-9a-fA-F]+):(.*)$/);
    if (match) {
      reassembled.push({ id: match[1], payload: match[2] });
    } else if (line.startsWith(":")) {
      // Next.js directive lines like :HL[...] or :D[...]
      continue;
    } else if (reassembled.length > 0) {
      // Continuation of previous chunk that was split across lines by \n
      reassembled[reassembled.length - 1].payload += "\n" + line;
    }
  }

  for (const { id, payload } of reassembled) {
    if (!id || !payload) continue;

    // Handle Flight text chunks e.g. "71:T8a7,<p>..."
    if (payload.startsWith("T") && payload.includes(",")) {
      const commaIdx = payload.indexOf(",");
      chunks.set(id, payload.slice(commaIdx + 1));
      continue;
    }

    const jsonStart =
      payload.startsWith("I[") || payload.startsWith("HL[") ? payload.indexOf("[") : 0;
    const jsonStr = payload.slice(jsonStart);

    const parsed = cleanAndParseJson(jsonStr);
    if (parsed !== undefined) {
      chunks.set(id, parsed);
    }
  }

  return chunks;
}

function extractJsonBlock(source: string, key: string): any {
  const searchPattern = `"${key}":{`;
  const idx = source.indexOf(searchPattern);
  if (idx === -1) return undefined;

  const startIdx = idx + searchPattern.length - 1;
  let braceCount = 0;
  let inString = false;
  let escape = false;
  let endIdx = -1;

  for (let i = startIdx; i < source.length; i++) {
    const char = source[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (char === "\\") {
      escape = true;
      continue;
    }
    if (char === '"') {
      inString = !inString;
      continue;
    }
    if (!inString) {
      if (char === "{") braceCount++;
      else if (char === "}") {
        braceCount--;
        if (braceCount === 0) {
          endIdx = i + 1;
          break;
        }
      }
    }
  }

  if (endIdx !== -1) {
    return cleanAndParseJson(source.slice(startIdx, endIdx));
  }
  return undefined;
}

function findKeyInObject(obj: any, targetKey: string, allowAnyType = false): any {
  if (!obj || typeof obj !== "object") return undefined;

  if (!Array.isArray(obj) && targetKey in obj) {
    const candidate = obj[targetKey];
    if (allowAnyType && candidate !== undefined) {
      return candidate;
    }
    if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
      return candidate;
    }
  }

  const values = Array.isArray(obj) ? obj : Object.values(obj);
  for (const val of values) {
    const found = findKeyInObject(val, targetKey, allowAnyType);
    if (found !== undefined) return found;
  }

  return undefined;
}

export async function parseHumbleBundle(html: string, bundleUrl: string, machineName: string): Promise<ParsedBundle | null> {
  try {
    const stream = extractFlightStream(html);
    const chunks = parseFlightChunks(stream);

    let rawBundlePage: any;
    let rawExchangeRates: any;

    // 1. Try finding in parsed chunks
    for (const parsedLine of chunks.values()) {
      if (!rawBundlePage) {
        rawBundlePage = findKeyInObject(parsedLine, "bundlePage");
      }
      if (!rawExchangeRates) {
        rawExchangeRates = findKeyInObject(parsedLine, "exchangeRates");
      }
      if (rawBundlePage) break;
    }

    // 2. Direct-stream fallback if chunk mapping missed it
    if (!rawBundlePage && stream) {
      rawBundlePage = extractJsonBlock(stream, "bundlePage");
    }

    if (!rawBundlePage) {
      console.log(`[Humble Parser] no rawbundlepage for bundle ${machineName}`);
      return null;
    }

    try {
      const b = resolveRscValue(rawBundlePage, chunks, rawBundlePage);
      const exchangeRates = rawExchangeRates
        ? resolveRscValue(rawExchangeRates, chunks, rawBundlePage)
        : undefined;

      const name = b.title || machineName;
      const headline = b.headline;
      const imageUrl = b.thumbnailImageUrl || b.logoImageUrl;
      const endsAt = b.endDate ? new Date(b.endDate) : undefined;
      const keyExpiryDate = b.keyExpirationDate ? new Date(b.keyExpirationDate) : undefined;

      // charity
      let charityInfo: CharityInfo | undefined = undefined;
      const charity = Array.isArray(b.supportingCharities) ? b.supportingCharities[0] : undefined;

      if (charity) {
        if (!charity.url) {charity.url = `https://www.paypal.com/us/fundraiser/charity/${charity.payeeSecondaryId}`}

        charityInfo = {
          id: charity.payeeSecondaryId,
          name: charity.name,
          text: charity.description,
          url: charity.url,
          imageUrl: charity.logo
        };
      }

      const sortedTiers = await mapTiers(b, exchangeRates);

      return {
        store: "humble",
        externalId: machineName,
        slug: machineName,
        type: "game",
        platform: "humble",
        name,
        headline,
        url: bundleUrl,
        imageUrl,
        endsAt,
        keyExpiryDate,
        items: sortedTiers.items,
        tiers: sortedTiers.tiers,
        tiersAreCumulative: true,
        charityInfo,
        rawData: b,
        isChoice: false,
      };
    } catch (e: any) {
      console.error(`[Humble Parser] Error parsing bundle ${machineName}:`, e.message || e);
      console.error(e.stack);
      return null;
    }
  } catch (error: any) {
    console.error(`[Humble Parser] Failed on "${machineName} | ${bundleUrl}":`);
    console.error(error.stack || error);
    return null;
  }
}

function parseChoiceFlightChunks(stream: string): Map<string, any> {
  const chunks = new Map<string, any>();
  let i = 0;

  while (i < stream.length) {
    while (i < stream.length && (stream[i] === "\n" || stream[i] === "\r")) {
      i++;
    }
    if (i >= stream.length) break;

    if (stream[i] === ":") {
      const nextNl = stream.indexOf("\n", i);
      i = nextNl === -1 ? stream.length : nextNl + 1;
      continue;
    }

    const colonIdx = stream.indexOf(":", i);
    if (colonIdx === -1) break;

    const id = stream.slice(i, colonIdx);
    if (!/^[0-9a-fA-F]+$/.test(id)) {
      const nextNl = stream.indexOf("\n", i);
      i = nextNl === -1 ? stream.length : nextNl + 1;
      continue;
    }

    i = colonIdx + 1;

    if (stream[i] === "T") {
      const commaIdx = stream.indexOf(",", i + 1);
      const hexLen = stream.slice(i + 1, commaIdx);
      if (commaIdx !== -1 && /^[0-9a-fA-F]+$/.test(hexLen)) {
        const targetByteLen = parseInt(hexLen, 16);
        let cursor = commaIdx + 1;
        let bytesRead = 0;

        while (cursor < stream.length && bytesRead < targetByteLen) {
          const code = stream.codePointAt(cursor)!;
          bytesRead += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
          cursor += code > 0xffff ? 2 : 1;
        }

        chunks.set(id, stream.slice(commaIdx + 1, cursor));
        i = cursor;
        continue;
      }
    }

    const nextNl = stream.indexOf("\n", i);
    const rawPayload = nextNl === -1 ? stream.slice(i) : stream.slice(i, nextNl);
    i = nextNl === -1 ? stream.length : nextNl + 1;

    if (!rawPayload) continue;

    const jsonStart =
      rawPayload.startsWith("I[") || rawPayload.startsWith("HL[")
        ? rawPayload.indexOf("[")
        : 0;
    const parsed = cleanAndParseJson(rawPayload.slice(jsonStart));
    if (parsed !== undefined) {
      chunks.set(id, parsed);
    }
  }

  return chunks;
}

function findChoiceKeyInObject(obj: any, targetKey: string): any {
  if (!obj || typeof obj !== "object") return undefined;

  if (!Array.isArray(obj) && targetKey in obj) {
    const candidate = obj[targetKey];
    if (candidate !== undefined && candidate !== null) {
      return candidate;
    }
  }

  const values = Array.isArray(obj) ? obj : Object.values(obj);
  for (const val of values) {
    const found = findChoiceKeyInObject(val, targetKey);
    if (found !== undefined) return found;
  }

  return undefined;
}

function resolveChoiceRscValue(
  value: any,
  chunks: Map<string, any>,
  seenRefs = new Set<string>()
): any {
  if (typeof value === "string") {
    if (value === "$undefined") return undefined;

    if (value.startsWith("$") && value.length > 1 && !value.startsWith("$$")) {
      if (seenRefs.has(value)) return undefined;

      const refBody = value.slice(1).replace(/^[@L]/, "");
      const [chunkId, ...pathSegments] = refBody.split(":");

      if (chunks.has(chunkId)) {
        let target: any = chunks.get(chunkId);
        for (const segment of pathSegments) {
          if (target == null || typeof target !== "object") {
            target = undefined;
            break;
          }
          target = Array.isArray(target) ? target[Number(segment)] : target[segment];
        }

        if (target !== undefined) {
          const nextSeen = new Set(seenRefs);
          nextSeen.add(value);
          return resolveChoiceRscValue(target, chunks, nextSeen);
        }
      }
    }
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => resolveChoiceRscValue(item, chunks, seenRefs));
  }

  if (value && typeof value === "object") {
    const resolvedObj: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      resolvedObj[k] = resolveChoiceRscValue(v, chunks, seenRefs);
    }
    return resolvedObj;
  }

  return value;
}

export async function parseHumbleChoice(html: string): Promise<ParsedBundle | null> {
  const now = new Date();
  const month = now.toLocaleString("en-US", { month: "long" }).toLowerCase();
  const year = now.getFullYear();
  const machineName = `${month}_${year}_choice`;
  const slug = `${month}-${year}`;
  const url = "https://humblebundleinc.sjv.io/dscChoice"; // CHANGE TO DO TODO

  try {
    const stream = extractFlightStream(html);
    const chunks = parseChoiceFlightChunks(stream);

    let rawProducts: any[] | undefined;
    for (const parsedChunk of chunks.values()) {
      const found = findChoiceKeyInObject(parsedChunk, "subscriptionProducts");
      if (Array.isArray(found) && found.length > 0) {
        rawProducts = found;
        break;
      }
    }

    if (!rawProducts) {
      console.log(`[Humble Choice Parser] no subscription products for choice ${machineName}`);
      return null;
    }

    const products = resolveChoiceRscValue(rawProducts, chunks) as any[];

    const items: ParsedBundleItem[] = [];
    let earliestEndDate: Date | undefined;

    for (const p of products) {
      if (!p || typeof p !== "object") continue;

      const title = String(p.title || "").trim();
      const externalId = p.id;

      if (!title || title.toLowerCase().includes("coupon")) continue;

      if (p.endDate) {
        const d = new Date(p.endDate);
        if (!isNaN(d.getTime()) && (!earliestEndDate || d < earliestEndDate)) {
          earliestEndDate = d;
        }
      }

      items.push({
        externalId,
        name: title,
        imageUrl: p.thumbnail || undefined,
        url: p.url || undefined,
        storeUrl: undefined,
      });
    }

    const tiers: Tier[] = [
      {
        price: [{ currency: "USD", amount: 14.99 }, { currency: "EUR", amount: 12.99 }, { currency: "GBP", amount: 11.49 }],
        items,
        quantity: items.length,
        type: "base",
      },
    ];

    const prettyMonth = now.toLocaleString("en-US", { month: "long" });
    const name = `${prettyMonth} ${year} Humble Choice`;
    const imageUrl = products[0]?.thumbnail;

    return {
      store: "humble",
      externalId: machineName,
      slug,
      type: "game",
      platform: "choice",
      name,
      headline: undefined,
      url,
      imageUrl,
      endsAt: earliestEndDate,
      keyExpiryDate: undefined,
      items,
      tiers,
      tiersAreCumulative: true,
      charityInfo: undefined,
      rawData: products,
      isChoice: true,
    };
  } catch (error: any) {
    console.error(`[Humble Choice Parser] Failed on choice "${machineName}":`, error);
    return null;
  }
}

export async function parseHumbleBooks(html: string, bundleUrl: string, machineName: string): Promise<ParsedBundle | null> {
  try {
    const stream = extractFlightStream(html);
    const chunks = parseFlightChunks(stream);

    let rawBundlePage: any;
    let rawExchangeRates: any;

    // 1. Try finding in parsed chunks
    for (const parsedLine of chunks.values()) {
      if (!rawBundlePage) {
        rawBundlePage = findKeyInObject(parsedLine, "bundlePage");
      }
      if (!rawExchangeRates) {
        rawExchangeRates = findKeyInObject(parsedLine, "exchangeRates");
      }
      if (rawBundlePage) break;
    }

    // 2. Direct-stream fallback if chunk mapping missed it
    if (!rawBundlePage && stream) {
      rawBundlePage = extractJsonBlock(stream, "bundlePage");
    }

    if (!rawBundlePage) {
      console.log(`[Humble Books Parser] no rawbundlepage for bundle ${machineName}`);
      return null;
    }

    try {
      const b = resolveRscValue(rawBundlePage, chunks, rawBundlePage);
      const exchangeRates = rawExchangeRates
        ? resolveRscValue(rawExchangeRates, chunks, rawBundlePage)
        : undefined;

      const name = b.title || machineName;
      const headline = b.headline;
      const imageUrl = b.thumbnailImageUrl || b.logoImageUrl;
      const endsAt = b.endDate ? new Date(b.endDate) : undefined;
      const keyExpiryDate = b.keyExpirationDate ? new Date(b.keyExpirationDate) : undefined;

      // charity
      let charityInfo: CharityInfo | undefined = undefined;
      const charity = Array.isArray(b.supportingCharities) ? b.supportingCharities[0] : undefined;

      if (charity) {
        if (!charity.url) {charity.url = `https://www.paypal.com/us/fundraiser/charity/${charity.payeeSecondaryId}`}

        charityInfo = {
          id: charity.payeeSecondaryId,
          name: charity.name,
          text: charity.description,
          url: charity.url,
          imageUrl: charity.logo
        };
      }

      const sortedTiers = await mapTiers(b, exchangeRates);

      return {
        store: "humble",
        externalId: machineName,
        slug: machineName,
        type: "book",
        platform: "humblebooks",
        name,
        headline,
        url: bundleUrl,
        imageUrl,
        endsAt,
        keyExpiryDate,
        items: sortedTiers.items,
        tiers: sortedTiers.tiers,
        tiersAreCumulative: true,
        charityInfo,
        rawData: b,
        isChoice: false,
      };
    } catch (e: any) {
      console.error(`[Humble Books Parser] Error parsing bundle ${machineName}:`, e.message || e);
      console.error(e.stack);
      return null;
    }
  } catch (error: any) {
    console.error(`[Humble Books Parser] Failed on "${machineName} | ${bundleUrl}":`);
    console.error(error.stack || error);
    return null;
  }
}

async function mapTiers(
  bundlePage: any,
  exchangeRates?: Record<string, number>
): Promise<{ items: ParsedBundleItem[]; tiers: Tier[]; }> {
  const rawTiers = Array.isArray(bundlePage?.tiers) ? [...bundlePage.tiers] : [];

  // Safe to sort ascending now because all "$e:..." pointers are already resolved
  rawTiers.sort((a, b) => (a?.price?.amount ?? 0) - (b?.price?.amount ?? 0));

  const seenItemKeys = new Set<string>();
  const allItems: ParsedBundleItem[] = [];
  const tiers: Tier[] = [];

  for (const rawTier of rawTiers) {
    const price: TierPrice[] = [];
    if (
      rawTier?.price &&
      typeof rawTier.price.amount === "number" &&
      rawTier.price.currencyCode
    ) {
      const baseCurrency = rawTier.price.currencyCode;
      const baseAmount = rawTier.price.amount;
      const usdAmount = parseFloat(await convert("eur", "usd", baseAmount));
      const gbpAmount = parseFloat(await convert("eur", "gbp", baseAmount));;

      price.push({ currency: baseCurrency, amount: baseAmount }, { currency: "USD", amount: usdAmount }, { currency: "GBP", amount: gbpAmount});
    }

    const tierItems: ParsedBundleItem[] = [];
    const rawItems = Array.isArray(rawTier?.bundleItems) ? rawTier.bundleItems : [];

    for (const entry of rawItems) {
      if (!entry || typeof entry !== "object") continue;

      const title = String(entry.title || "").trim();
      const externalId = entry.key || entry.id;

      if (!title || title.toLowerCase().includes("coupon")) continue;
      if (entry.ppgf_info && Object.keys(entry.ppgf_info).length > 0) continue;

      // Deduplicate across tiers: lowest price tier claims the item first
      const dedupeKey = externalId || title.toLowerCase();
      if (seenItemKeys.has(dedupeKey)) continue;
      seenItemKeys.add(dedupeKey);

      const mappedItem: ParsedBundleItem = {
        externalId,
        name: title,
        imageUrl: entry.thumbnailImageUrl || undefined,
        url: undefined,
        storeUrl: undefined,
      };

      tierItems.push(mappedItem);
      allItems.push(mappedItem);
    }

    tiers.push({
      price,
      items: tierItems,
      quantity: tierItems.length,
      type: "base",
    });
  }

  return { items: allItems, tiers };
}

function resolvePath(root: any, segments: string[]): any {
  let target = root;
  for (const segment of segments) {
    if (target == null || typeof target !== "object") return undefined;
    target = Array.isArray(target) ? target[Number(segment)] : target[segment];
  }
  return target;
}

function resolveRscValue(
  value: any,
  chunks: Map<string, any>,
  bundlePageRoot?: any,
  seenRefs = new Set<string>()
): any {
  if (typeof value === "string") {
    if (value === "$undefined") return undefined;

    // Matches Next.js RSC pointers like "$e:props:children:0:props:children:props:bundlePage:tiers:0:bundleItems:4"
    if (value.startsWith("$") && value.length > 1 && !value.startsWith("$$")) {
      if (seenRefs.has(value)) return undefined;

      const refBody = value.slice(1);
      const [chunkId, ...pathSegments] = refBody.split(":");

      let target: any = undefined;

      // 1. Direct self-resolution if pointing to bundlePage
      const bpIndex = pathSegments.indexOf("bundlePage");
      if (bpIndex !== -1 && bundlePageRoot) {
        target = resolvePath(bundlePageRoot, pathSegments.slice(bpIndex + 1));
      }

      // 2. Fallback to chunk map lookup
      if (target === undefined && chunks.has(chunkId)) {
        target = resolvePath(chunks.get(chunkId), pathSegments);
      }

      if (target === undefined) return value;

      const nextSeen = new Set(seenRefs);
      nextSeen.add(value);
      return resolveRscValue(target, chunks, bundlePageRoot, nextSeen);
    }

    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => resolveRscValue(item, chunks, bundlePageRoot, seenRefs));
  }

  if (value && typeof value === "object") {
    const resolvedObj: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      resolvedObj[k] = resolveRscValue(v, chunks, bundlePageRoot, seenRefs);
    }
    return resolvedObj;
  }

  return value;
}

function convert(base: string, quote: string, amount: number) {
  const api = "https://api.frankfurter.dev";
    return fetch(`${api}/v2/rate/${base}/${quote}`)
      .then((r) => r.json())
      .then((d) => (amount * d.rate).toFixed(2));
}