import { ParsedBundle, ParsedBundleItem, Tier, TierPrice } from "../types/bundle";

export async function parseDigiphileBundle(bundleId: string): Promise<ParsedBundle> {
    const res = await fetch(`https://api.digiphile.co/api/customer/bundles/${bundleId}`); 
    const bundleInfo = await res.json() as any;
    
    const id = bundleInfo.id;
    const slug = bundleInfo.slug;
    const name = bundleInfo.title;
    
    const endDateString = bundleInfo.endsAt || bundleInfo.sellTo;
    const endsAt = endDateString ? new Date(endDateString) : undefined;


    let coverImage = undefined;
    if (bundleInfo.heroMedia && bundleInfo.heroMedia.type === "Image") {
        coverImage = bundleInfo.heroMedia.url;
    }
    else if (bundleInfo.seo.image) {
        coverImage = bundleInfo.seo.image.url
    }
    
    const products = (bundleInfo.products || []).map((p: any) => ({
        externalId: p.id,
        name: p.title || p.name || "Unknown Product",
        url: p.steamGameMetadata?.steamAppId ? `https://s.team/a/${p.steamGameMetadata.steamAppId}` : undefined,
        imageUrl: p.coverImage?.url || p.image || undefined,
    }));

    const tiers: Tier[] = (bundleInfo.tiers || []).map((tier: any) => {
    const rawCost = tier.price ?? tier.cost;
    const price: TierPrice[] = typeof rawCost === 'number' && rawCost > 0
        ? [{ currency: "USD", amount: rawCost }]
        : [];

    const tierItems: ParsedBundleItem[] = (bundleInfo.products || [])
        .filter((p: any) => p.bundleTierId === tier.id)
        .map((p: any) => ({
        externalId: p.id,
        name: p.title || p.name || "Unknown Product",
        url: p.steamGameMetadata?.steamAppId
            ? `https://s.team/a/${p.steamGameMetadata.steamAppId}`
            : undefined,
        imageUrl: p.coverImage?.url || undefined,
    }));

    const bonusItems = (tier.bonusItems || []).map((b: any) => ({
        type: b.type,
        name: b.title,
        description: b.description || undefined,
        thumbnailUrl: b.thumbnailUrl || undefined,
        contentUrl: b.contentUrl || undefined
    }));


  return {
    price,
    items: tierItems,
    type: tier.type?.toLowerCase() === 'charity' ? 'charity' : 'standard',
    bonusItems
  };
});

    return {
        store: "digiphile",
        isChoice: false,
        externalId: id,
        slug: slug,
        type: "game",
        platform: "digiphile",
        name: name || slug,
        imageUrl: coverImage,
        url: `https://www.digiphile.co/collections/${slug}`,
        items: products, 
        tiers,
        tiersAreCumulative: false,
        endsAt: endsAt,
        rawData: bundleInfo
    };
}