import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, TextChannel, ForumChannel, ChannelType, ThreadChannel, ContainerBuilder, TextDisplayBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, SeparatorBuilder, MessageFlags } from "discord.js";
import { client } from "./index";
import { ParsedBundle, ParsedBundleItem, Tier, TierPrice } from "../types/bundle";
import { getSubscribedChannels, getImpactLink, updateBundleThreadId, getExpiringBundles, markBundleReminded, getReminderConfig, getBundleThreadId, getBundle } from "../db/bundles.repo"; 
import { getSteamLink } from "../utils/steam";
//import { sendBundleToTelegram } from '../utils/telegram';
import fs from 'node:fs';
import path from 'node:path';

const configPath = path.join(__dirname, '..', '..', 'config.json');
const rawStores = JSON.parse(fs.readFileSync(configPath, 'utf8')).stores;

const STORE_CONFIG = Object.fromEntries(
  Object.entries(rawStores).map(([key, store]: [string, any]) => [
    key,
    {
      ...store,
      color: typeof store.color === 'string'
        ? parseInt(store.color.replace(/^#|^0x/i, ''), 16)
        : store.color,
    },
  ])
);

const CURRENCY_SYMBOLS: Record<string, string> = {
  GBP: "£",
  EUR: "€",
  USD: "$",
};

const ICONS = {
  humble: `<:humble:${rawStores.humble.emoji}>`, 
  fanatical: `<:fanatical:${rawStores.fanatical.emoji}>`,
  digiphile: `<:digiphile:${rawStores.digiphile.emoji}>`,
  gmg: `<:gmg:${rawStores.gmg.emoji}>`
};

const BUNDLE_CONFIG = {
  'humble': { tags: ['Game Bundle', 'Humble', 'Humble Bundle', 'HumbleBundle'] },
  'humblebooks': { tags: ['Book Bundle', 'Humble Books', 'HumbleBooks', 'Humble', 'Humble Bundle', 'HumbleBundle'] },
  'choice': { tags: ['Game Bundle', 'Humble Choice'] },
  'fanatical': { tags: ['Game Bundle', 'Fanatical'] },
  'fanaticalbooks': { tags: ['Book Bundle', 'Fanatical', 'FanaticalBooks', 'Fanatical Books', 'Fanatical Comics'] },
  'digiphile': { tags: ['Game Bundle', 'Digiphile'] },
  'gmg': { tags: ['Game Bundle', 'Green Man Gaming'] }
};

async function checkForumThreadExists(forum: ForumChannel, bundleName: string): Promise<ThreadChannel | null> {
  try {
    // Fetch active threads
    const activeThreads = await forum.threads.fetchActive();
    
    // Check active threads
    for (const [, thread] of activeThreads.threads) {
      if (thread.name === bundleName) {
        return thread;
      }
    }
    
    // Fetch archived threads
    const archivedThreads = await forum.threads.fetchArchived();
    
    // Check archived threads
    for (const [, thread] of archivedThreads.threads) {
      if (thread.name === bundleName) {
        return thread;
      }
    }
    
    return null;
  } catch (error) {
    console.error(`Error checking forum threads:`, error);
    return null; // If error, allow posting to avoid missing bundles
  }
}

export async function notifyNewBundle(bundle: ParsedBundle) {
  // shorten title if its above 100 char
  if (bundle.name.length >= 100) {
    bundle.name = bundle.name.substring(0, 96) + "...";
  }

  const config = STORE_CONFIG[bundle.store as keyof typeof STORE_CONFIG];
  
  // countdown and date
  let endDateText = "";
  if (bundle.endsAt) {
    const unixTime = Math.floor(bundle.endsAt.getTime() / 1000);
    // r = relative (in xx days) || f = full (Wednesday, February 4, 2027, 8:00pm)
    endDateText = `Offer ends <t:${unixTime}:R> • <t:${unixTime}:f>`;
  }

  const detailsEmbed = new ContainerBuilder()
    .setAccentColor(config.color)

  const tiers = bundle.tiers as Tier[];
  const hasTieredItems = tiers && tiers.some((t: Tier) => t.items && t.items.length > 0);
  
  
  // resolve steam Links for all items
  if (bundle.type !== 'book' && bundle.type !== 'elearning' && bundle.store !== 'digiphile') {
    await resolveSteamLinks(bundle.items);
  }

  if (hasTieredItems) {
    let cumulativeCount = 0;
    let baseTierIndex = 0;

    tiers.forEach((t, index) => {
      const isCharity = t.type === "charity";

      if (!isCharity) {
        cumulativeCount += t.items ? t.items.length : 0;
        baseTierIndex++;
      }

      let label = "";
      if (isCharity) {
        label = "Charity Add-on"
      } else {
         if (baseTierIndex == 1) label = "1st Tier";
         else if (baseTierIndex == 2) label = "2nd Tier";
         else if (baseTierIndex == 3) label = "3rd Tier";
        else label = `${baseTierIndex}th Tier`;
      }

      const prices = t.price
        .filter((p: TierPrice) => ["GBP", "EUR", "USD"].includes(p.currency))
        .map((p: TierPrice) => {
           const symbol = CURRENCY_SYMBOLS[p.currency] || p.currency;
            return `${symbol}${p.amount.toFixed(2)}`;
        })
        .join(" / ");


      const priceString = prices ? ` for ~${prices}` : "";

      const tierTitle = isCharity
      ? `**${label}${priceString}**`
      : `**${label}${priceString} (${cumulativeCount} Items)**`

      let fieldBody = "";

      if (!isCharity && bundle.tiersAreCumulative && index > 0) {
          fieldBody += `-# _Includes items from previous tiers_`;
      }

      const tierItems = t.items || [];
      let itemLines: string[];

      if (bundle.type === 'book') {
          itemLines = formatBookItems(tierItems);
      } else {
          itemLines = tierItems.map((item: ParsedBundleItem) => {
              if (item.url) {
                  return `• [${item.name}](${item.url})`;
              } else {
                  return `• ${item.name}`;
               }
           });
       }
        
        const MAX_FIELD_LENGTH = 1024;
        let displayedCount = 0;

        for (const line of itemLines) {
            const ellipsis = `\n... and ${itemLines.length - displayedCount} more items.`;
            const lineToAdd = (fieldBody.length > 0 ? "\n" : "") + line;

            if (fieldBody.length + lineToAdd.length + ellipsis.length > MAX_FIELD_LENGTH) {
                break;
            }
            
            fieldBody += lineToAdd;
            displayedCount++;
        }

        if (displayedCount < itemLines.length) {
            fieldBody += `\n... and ${itemLines.length - displayedCount} more items.`;
        }
        
        if (t.bonusItems && t.bonusItems.length > 0) {
          fieldBody += `\n\n**Bonus:**`;
          for (const bonus of t.bonusItems) {
            fieldBody += bonus.contentUrl
              ? `\n• [${bonus.title}](${bonus.contentUrl || bonus.thumbnailUrl})`
              : `\n• ${bonus.title}`
          }
        }

        detailsEmbed.addTextDisplayComponents(
          new TextDisplayBuilder().setContent(`${tierTitle}\n${fieldBody || "No items"}`)
        );
    });
  } else if (bundle.tiers && bundle.tiers.length > 0) {
    // OLD DISPLAY (Fanatical, GMG, etc)
    let priceSection = "";
    
    bundle.tiers.forEach((t, index) => {
      const prices = t.price
        .filter(p => ["GBP", "EUR", "USD"].includes(p.currency))
        .map(p => {
            const symbol = CURRENCY_SYMBOLS[p.currency] || p.currency;
            return `${symbol}${p.amount.toFixed(2)}`;
        })
        .join(" / ");
      
      let label = "";
      if (t.quantity) {
          label = `• **${t.quantity}+ items**`;
      } else if (!t.quantity && index == 0) {
          label = `• **1st Tier**`; 
      } else if (!t.quantity && index == 1) {
          label = `• **2nd Tier**`; 
      } else if (!t.quantity && index == 2) {
          label = `• **3rd Tier**`; 
      } else if (!t.quantity && index >= 3) {
          label = `• **${index + 1}th Tier**`; 
      }

      if (prices) { // Only add line if prices exist
          priceSection += `${label} for ${prices}\n`;
      }
    });
    
    if (priceSection) {
        detailsEmbed.addTextDisplayComponents(
          new TextDisplayBuilder().setContent(`Price Tiers:\n${priceSection || "No items"}`)
        );
    }
  }

  // 3. Items List String
  // only show the generic items list if we haven't already shown them in tiers
  if (!hasTieredItems) {
      const itemsList: string[] = [];
      for (const item of bundle.items) {
          const url = item.url;
          itemsList.push(url ? `• [${item.name}](${url})` : `• ${item.name}`);
      }

      let itemsBody = "";
      let displayedCount = 0;
      const MAX_CHARS = 1000;

      for (const line of itemsList) {
          if (itemsBody.length + line.length + 25 > MAX_CHARS) {
              break;
          }
          if (itemsBody.length > 0) itemsBody += "\n";
          itemsBody += line;
          displayedCount++;
          
          if (displayedCount >= 20) break;
      }

      if (displayedCount < itemsList.length) {
          itemsBody += `\n... and ${itemsList.length - displayedCount} others!`;
      } else if (itemsList.length === 0) {
          itemsBody = "No items listed.";
      }
      
      detailsEmbed.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(`Items (${bundle.items.length}):\n${itemsBody || "No items"}`)
      );
  }

  // key expiry banner
  if (bundle.keyExpiryDate) {
    detailsEmbed.addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(1)
    )

    const unixTime = Math.floor(bundle.keyExpiryDate.getTime() / 1000);
    detailsEmbed.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`## Keys expire. Please redeem keys before <t:${unixTime}:D>.`)
    )
  }

  // charity
  if (bundle.charityInfo) {
    // separator 2
    detailsEmbed.addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(1)
    )

    
    detailsEmbed.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`## [${bundle.charityInfo.name}](${bundle.charityInfo.url})\n${bundle.charityInfo.text}`)
    )
  }

  // Footer
  const nowUnix = Math.floor(Date.now() / 1000);
  detailsEmbed.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(`${ICONS[bundle.store as keyof typeof ICONS]}  ${config.name} • <t:${nowUnix}:f>`)
  )

  // embed 1
  const { url: firstEmbedUrl, isAffiliate } = await resolveAffiliateUrl(bundle);

  const headerEmbed = new ContainerBuilder().setAccentColor(config.color)

  // main text
  let firstEmbedText: string = `## **[${bundle.name}](${firstEmbedUrl})**\n${endDateText}`
  if (bundle.headline) {firstEmbedText = `## **[${bundle.name}](${firstEmbedUrl})**\n*${bundle.headline}*\n${endDateText}`}

  headerEmbed.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(firstEmbedText))

  if (bundle.imageUrl) {
    headerEmbed.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder().setURL(bundle.imageUrl)))
  }

  // buttons
  const row = new ActionRowBuilder<ButtonBuilder>();
  
  // 1. View Bundle
  row.addComponents(
    new ButtonBuilder()
    .setLabel("View Bundle")
    .setStyle(ButtonStyle.Link)
    .setURL(firstEmbedUrl)
  );

  let btnAllBundlesUrl: string = config.allBundlesUrl;
  if (bundle.type === "book" && config.bookBundlesUrl) { btnAllBundlesUrl = config.bookBundlesUrl; }

  // 2. All Bundles
  if (btnAllBundlesUrl) {
    row.addComponents(
      new ButtonBuilder()
          .setLabel("All Bundles")
          .setStyle(ButtonStyle.Link)
          .setURL(btnAllBundlesUrl)
    );
  }

  headerEmbed.addActionRowComponents(row)

  if (isAffiliate) {
    headerEmbed.addTextDisplayComponents(
        new TextDisplayBuilder().setContent("-# By using these links, you support the server at no extra cost. Thank you!"))
  }

  // send to channels
  const platform = bundle.platform;

  const channels = await getSubscribedChannels(platform); 
  const isTestMode = process.argv.includes('--test');
  
  for (const { id: channelId} of channels) {
    try {
      const channel = await client.channels.fetch(channelId);
      if (!channel) continue;

      const payload = { 
        flags: MessageFlags.IsComponentsV2 as const,
        components: [headerEmbed, detailsEmbed] 
      };

      if (channel.type === ChannelType.GuildForum) { // send to forums as thread
        const forum = channel as ForumChannel;
        
        const platformConfig = BUNDLE_CONFIG[platform as keyof typeof BUNDLE_CONFIG];
        const tagIds = forum.availableTags
          .filter(tag => platformConfig.tags.includes(tag.name))
          .map(tag => tag.id);
        
        const existingThread = await checkForumThreadExists(forum, bundle.name); // does thread exist?
        
        if (existingThread) {
          // ensure db is linked to this thread
          await updateBundleThreadId(bundle.store, bundle.externalId, existingThread.id);
        }

        if (existingThread && !isTestMode) {
          console.log(`Skipping duplicate bundle "${bundle.name}" in forum ${channelId}`);
          continue; // is test?
        } else if (existingThread && isTestMode) {
          console.log(`[TEST MODE] Posting duplicate bundle "${bundle.name}" in forum ${channelId}`);
        } // is test?

        const thread = await forum.threads.create({
          name: bundle.name,
          message: payload,
          appliedTags: tagIds
        });

        await updateBundleThreadId(bundle.store, bundle.externalId, thread.id);
      } else if (channel.isTextBased()) {
        const message = await (channel as TextChannel).send(payload);
        await updateBundleThreadId(bundle.store, bundle.externalId, message.id);
      }

      //if (bundle.store == "humble" && !bundle.isChoice) { await sendBundleToTelegram(bundle); } // send to telegarm if humble

    } catch (error) {
      console.error(`Failed to send to channel ${channelId}`, error);
    }
  }
}

export async function checkForExpiry() {
  const hours = parseInt(process.env.REMINDER_HOURS || "24");
  const bundles = await getExpiringBundles(hours);
  console.log(`[Notifier] Found ${bundles.length} expiring bundles.`);

  for (const bundle of bundles) {
    if (!bundle.threadId || bundle.threadId.length === 0) continue;

    const threadIds = Array.isArray(bundle.threadId) ? bundle.threadId : [bundle.threadId];

    for (const tid of threadIds) {
        try {
          const thread = await client.channels.fetch(tid) as ThreadChannel;
          if (!thread) continue;

          const reminderConfig = await getReminderConfig(thread.guildId);

          const bundleInfo = await getBundle(bundle.store, bundle.externalId);
          if (!bundleInfo || !bundleInfo.endsAt) continue;

          const unixTime = Math.floor(bundleInfo.endsAt.getTime() / 1000);

          const embed = new EmbedBuilder()
                    .setTitle(`Expiring: ${bundle.name}`)
                    .setDescription(`This bundle is ending <t:${unixTime}:R>!`)
                    .setColor(STORE_CONFIG[bundle.store as keyof typeof STORE_CONFIG].color);

          await thread.send({ content: reminderConfig.roleId ? `||<@&${reminderConfig.roleId}>||` : undefined, embeds: [embed] });

          if (reminderConfig && reminderConfig.channelId) {
            const extraChannel = await client.channels.fetch(reminderConfig.channelId) as TextChannel;
            if (extraChannel) {
                 const embed = new EmbedBuilder()
                    .setTitle(`Expiring: ${bundle.name}`)
                    .setDescription(`This bundle is ending soon!`)
                    .setColor(STORE_CONFIG[bundle.store as keyof typeof STORE_CONFIG].color);
                 await extraChannel.send({ content: reminderConfig.roleId ? `<@&${reminderConfig.roleId}>` : undefined, embeds: [embed] });
            }
          }
        } catch (error) {
          console.error(`Failed to send reminder for ${bundle.name} in thread ${tid}`, error);
        }
    }
    await markBundleReminded(bundle.store, bundle.externalId);
  }
}

export async function notifyExtension(bundle: ParsedBundle, oldEndsAt: Date) {
  if (!bundle.endsAt) return;
  const threadIds = await getBundleThreadId(bundle.store, bundle.externalId);
  if (!threadIds || threadIds.length === 0) return;

  const unixTime = Math.floor(bundle.endsAt.getTime() / 1000);
  const oldUnixTime = Math.floor(oldEndsAt.getTime() / 1000);
  const embed = new EmbedBuilder()
    .setTitle(`Extension: ${bundle.name}`)
    .setDescription(`This bundle has been extended from <t:${oldUnixTime}:f> to <t:${unixTime}:f> (<t:${unixTime}:R>).`)
    .setColor(STORE_CONFIG[bundle.store as keyof typeof STORE_CONFIG].color);

  for (const tid of threadIds) {
    try {
        const thread = await client.channels.fetch(tid) as ThreadChannel;
        if (thread) {
          await thread.send({ embeds: [embed] });
        }
    } catch (error) {
        console.error(`Failed to send extension notification for ${bundle.name} in thread ${tid}`, error);
    }
  }
}

function formatBookItems(items: ParsedBundleItem[]): string[] {
    const lines: string[] = [];
    const seriesMap = new Map<string, { prefix: string, separator: string, volumes: number[] }>();
    
    const seriesRegex = /^(.*?)(\s+(?:Vol\.?|Volume|#|Book|Part)\s*)(\d+)$/i;

    items.forEach((item) => {
        const match = item.name.match(seriesRegex);
        if (match) {
            const key = match[1].toLowerCase().trim();
            if (!seriesMap.has(key)) {
                seriesMap.set(key, {
                    prefix: match[1].trim(),
                    separator: match[2],
                    volumes: []
                });
            }
            seriesMap.get(key)!.volumes.push(parseInt(match[3], 10));
        }
    });

    const printedSeries = new Set<string>();

    items.forEach((item) => {
        const match = item.name.match(seriesRegex);
        let isGrouped = false;

        if (match) {
            const key = match[1].toLowerCase().trim();
            const group = seriesMap.get(key);
            // Only group if there are at least 2 volumes
            if (group && group.volumes.length > 1) {
                isGrouped = true;
                if (!printedSeries.has(key)) {
                    group.volumes.sort((a, b) => a - b);
                    const vols = group.volumes.join(", ").replace(/, ([^,]*)$/, ' and $1');
                    lines.push(`• ${group.prefix}${group.separator}${vols}`);
                    printedSeries.add(key);
                }
            }
        }

        if (!isGrouped) { lines.push(`• ${item.name}`); }
    });

    return lines;
}

async function resolveSteamLinks(items: ParsedBundleItem[]): Promise<void> {
  await Promise.all(
    items.map(async (item) => {
      if (!item.url) {
        const steamUrl = await getSteamLink(item.name);
        if (steamUrl) {
          item.url = steamUrl;
        }
      }
    })
  );
}

async function resolveAffiliateUrl(bundle: ParsedBundle): Promise<{ url: string; isAffiliate: boolean }> {
  const isBooks = bundle.type === "book";
  const link = await getImpactLink(
    bundle.store,
    bundle.externalId,
    bundle.isChoice,
    isBooks
  );

  if (link) {
    return { url: link, isAffiliate: true };
  }

  if (bundle.store === "digiphile") {
    return { url: `${bundle.url}?sourceId=thebundles`, isAffiliate: false };
  }

  return { url: bundle.url, isAffiliate: false };
}