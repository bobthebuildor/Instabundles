import { ParsedBundle, ParsedBundleItem, Tier, TierPrice } from "../types/bundle";
import { AlgoliaBundle } from "../scrapers/fanatical";

const FANATICAL_CDN = "https://fanatical.imgix.net/product/original/";

export function parseFanaticalBundle(
    _id: string,
    slug: string,
    name: string,
    cover_image: string,
    type: string,
    sku: string,
    tiers: Array<{ quantity: number; price: any }> = [], 
    products: Array<{ _id: string; name: string; slug: string; cover?: string }> = [],
    valid_until: string
): ParsedBundle {

  const formattedTiers: Tier[] = (tiers || []).map(tier => {
    const prices = [];
    if (tier.price && typeof tier.price === 'object') {
        for (const [currency, amount] of Object.entries(tier.price)) {
            prices.push({ currency, amount: Number(amount) / 100 });
        }
    }
    return {
        quantity: tier.quantity,
        price: prices,
        items: [],
        type: "base"
    };
  });

  // dedupe items by slug
  const seenSlugs = new Set<string>();
  const uniqueProducts = (products || []).filter(p => {
    if (seenSlugs.has(p.slug)) {
      return false; // skip duplicate
    }
    seenSlugs.add(p.slug);
    return true;
  });

  const safeProducts = uniqueProducts.map(p => ({
        externalId: p._id,
        name: p.name,
        url: `https://www.fanatical.com/en/game/${p.slug}`,
        imageUrl: p.cover ? `https://fanatical.imgix.net/product/original/${p.cover}` : undefined,
        storeUrl: `https://www.fanatical.com/en/game/${p.slug}`
  }));

  const endsAt = valid_until ? new Date(valid_until) : undefined;

  return {
    store: "fanatical",
    isChoice: false,
    externalId: _id,
    slug: slug,
    type: "game",
    platform: "fanatical",
    name: name || slug,
    imageUrl: cover_image ? `https://fanatical.imgix.net/product/original/${cover_image}` : undefined,
    url: `https://www.fanatical.com/en/pick-and-mix/${slug}`,
    items: safeProducts, 
    tiers: formattedTiers,
    tiersAreCumulative: false,
    endsAt: endsAt,
    rawData: { _id, sku, type }
  };
}

export function parseFanaticalBooks(b: AlgoliaBundle): ParsedBundle {
  const rawTiers = Array.isArray(b.bundle_tiers) ? [...b.bundle_tiers] : [];
  rawTiers.sort((a, bTier) => (a?.price?.USD ?? 0) - (bTier?.price?.USD ?? 0)); // sort by price asc

  const seenItemKeys = new Set<string>();
  const allItems: ParsedBundleItem[] = [];
  const tiers: Tier[] = [];

  for (const rawTier of rawTiers) {
    const price: TierPrice[] = [];
    if (rawTier.price) {
      for (const currency of ["USD", "EUR", "GBP"]) {
        if (typeof rawTier.price[currency] === "number") {
          price.push({ currency, amount: rawTier.price[currency] });
        }
      }
    }

    const tierItems: ParsedBundleItem[] = [];
    const rawProducts = Array.isArray(rawTier.products) ? rawTier.products : [];

    for (const p of rawProducts) {
      if (!p || !p.name) continue;

      // Skip Fanatical's dummy "Tier X Keys" entries
      if (p.slug?.endsWith("-keys") || /tier \d+ keys/i.test(p.name)) continue;

      const dedupeKey = p.product_id || p.slug || p.name.toLowerCase();
      if (seenItemKeys.has(dedupeKey)) continue;
      seenItemKeys.add(dedupeKey);

      const mappedItem: ParsedBundleItem = {
        externalId: p.product_id,
        name: p.name.trim(),
        imageUrl: p.cover ? `${FANATICAL_CDN}${p.cover}` : undefined,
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

  return {
    store: "fanatical",
    isChoice: false,
    externalId: b.product_id,
    slug: b.slug,
    type: "book",
    platform: "fanaticalbooks",
    name: b.name || b.slug,
    imageUrl: b.cover ? `${FANATICAL_CDN}${b.cover}` : undefined,
    url: `https://www.fanatical.com/en/bundle/${b.slug}`,
    startsAt: b.available_valid_from ? new Date(b.available_valid_from * 1000) : undefined,
    endsAt: b.available_valid_until ? new Date(b.available_valid_until * 1000) : undefined,
    keyExpiryDate: undefined,
    items: allItems, 
    tiers,
    tiersAreCumulative: true,
    charityInfo: undefined,
    rawData: b
  };
}

export function parseCharityBundle(b: AlgoliaBundle): ParsedBundle {
  const rawTiers = Array.isArray(b.bundle_tiers) ? [...b.bundle_tiers] : [];
  rawTiers.sort((a, bTier) => (a?.price?.USD ?? 0) - (bTier?.price?.USD ?? 0)); // sort by price asc

  const seenItemKeys = new Set<string>();
  const allItems: ParsedBundleItem[] = [];
  const tiers: Tier[] = [];

  for (const rawTier of rawTiers) {
    const price: TierPrice[] = [];
    if (rawTier.price) {
      for (const currency of ["USD", "EUR", "GBP"]) {
        if (typeof rawTier.price[currency] === "number") {
          price.push({ currency, amount: rawTier.price[currency] });
        }
      }
    }

    const tierItems: ParsedBundleItem[] = [];
    const rawProducts = Array.isArray(rawTier.products) ? rawTier.products : [];

    for (const p of rawProducts) {
      if (!p || !p.name) continue;

      // Skip Fanatical's dummy "Tier X Keys" entries
      if (p.slug?.endsWith("-keys") || /tier \d+ keys/i.test(p.name)) continue;

      const dedupeKey = p.product_id || p.slug || p.name.toLowerCase();
      if (seenItemKeys.has(dedupeKey)) continue;
      seenItemKeys.add(dedupeKey);

      const mappedItem: ParsedBundleItem = {
        externalId: p.product_id,
        name: p.name.trim(),
        imageUrl: p.cover ? `${FANATICAL_CDN}${p.cover}` : undefined,
        url: p.slug ? `https://www.fanatical.com/en/game/${p.slug}` : undefined,
        storeUrl: p.slug ? `https://www.fanatical.com/en/game/${p.slug}` : undefined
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

  return {
    store: "fanatical",
    isChoice: false,
    externalId: b.product_id,
    slug: b.slug,
    type: "game",
    platform: "fanatical",
    name: b.name || b.slug,
    imageUrl: b.cover ? `${FANATICAL_CDN}${b.cover}` : undefined,
    url: `https://www.fanatical.com/en/bundle/${b.slug}`,
    startsAt: b.available_valid_from ? new Date(b.available_valid_from * 1000) : undefined,
    endsAt: b.available_valid_until ? new Date(b.available_valid_until * 1000) : undefined,
    keyExpiryDate: undefined,
    items: allItems, 
    tiers,
    tiersAreCumulative: true,
    charityInfo: undefined,
    rawData: b
  };
}