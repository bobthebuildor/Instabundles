export type SubscriptionPlatform = "humble" | "humblebooks" | "choice" | "fanatical" | "fanaticalbooks" | "gmg" | "digiphile";

export interface ParsedBundle {
  // Correct
  store: "humble" | "fanatical" | "digiphile" | "gmg";
  isChoice: boolean;
  externalId: string;
  slug: string;
  type: "game" | "book" | "elearning" | "unidentified";
  platform: SubscriptionPlatform;
  threadId?: string[];

  name: string;
  headline?: string;
  url: string;
  imageUrl?: string;

  startsAt?: Date;
  endsAt?: Date;
  keyExpiryDate?: Date;

  items: ParsedBundleItem[];
  tiers: Tier[];
  tiersAreCumulative: boolean;
  charityInfo?: CharityInfo;

  rawData: unknown; // full payload
}

export interface ParsedBundleItem {
  externalId?: string;
  name: string;
  url?: string;
  imageUrl?: string;
  storeUrl?: string;
}

export interface Tier {
  price: TierPrice[];       // always an array, never a raw number
  items: ParsedBundleItem[];      // always an array, empty if store doesn't tier items
  quantity?: number;   
  type?: 'base' | 'charity';     // for pick-and-mix quantity thresholds (Fanatical)
  bonusItems?: TierBonusItem[];
}

export interface TierPrice {
  currency: string;
  amount: number;
}

export interface TierBonusItem {
  type: string;       // "Image", etc.
  title: string;
  description?: string;
  thumbnailUrl?: string;
  contentUrl?: string;
}

export interface CharityInfo {
  id?: number;
  name: string;
  url: string;
  text: string;
  imageUrl: string;
}