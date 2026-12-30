/**
 * Smart cross-source channel classification, quality ranking, and per-channel capping.
 * Zero external dependencies.
 */

import { normalizeChannelKey } from "./parsers.mjs";

const DEFAULT_GROUP_ORDER = [
  "Malaysia",
  "Singapore",
  "Hong Kong & Macau",
  "Taiwan",
  "China 4K & CCTV",
  "China Satellite",
  "China Local",
  "Japan & Korea",
  "Sports",
  "Movies & Drama",
  "News",
  "Documentary",
  "Kids & Anime",
  "Livestream",
  "Custom",
  "International",
];

/**
 * Determine resolution quality tier from video height in pixels.
 */
export function resolutionTier(height) {
  const h = Number(height) || 0;
  if (h >= 2160) return { tier: 4, label: "4K" };
  if (h >= 1080) return { tier: 3, label: "1080p" };
  if (h >= 720) return { tier: 2, label: "720p" };
  if (h > 0) return { tier: 1, label: "SD" };
  return { tier: 0, label: "Unknown" };
}

/**
 * Classify a channel into a canonical group so Malaysia, Singapore, HK/MO,
 * Taiwan, and China 4K/CCTV channels from mixed aggregators rise to the top.
 */
export function classifyGroup(entry) {
  const name = String(entry.name || "").toLowerCase();
  const rawGroup = String(entry.rawGroup || "").toLowerCase();
  const combined = `${name} ${rawGroup}`;
  const defaultGroup = entry.defaultGroup || "International";
  const sourceId = String(entry.sourceId || "").toLowerCase();
  const isCustom = sourceId === "custom" || defaultGroup === "Custom";

  const tvgCountryMatch = String(entry.tvgId || "").match(/\.([a-z]{2})(?:@|$)/i);
  const tvgCountry = tvgCountryMatch ? tvgCountryMatch[1].toLowerCase() : "";

  // Check Livestream sources first so gamer names (e.g. Huya) don't collide with regions
  if (
    /^ottiptv-/i.test(sourceId) ||
    /虎牙|斗鱼|yy轮播|哔哩|bilibili|轮播|点歌/.test(rawGroup)
  ) {
    return "Livestream";
  }

  // Malaysia detection (strict against foreign country codes & names)
  const isForeignForMalaysia =
    (tvgCountry && tvgCountry !== "my") ||
    /netherlands|manduria|india|bangla|bharatvarsh|gujarati|kannada|marathi|telugu|telemaremma|iran|irib|ukraine|kurdish/.test(
      name
    );
  if (!isForeignForMalaysia) {
    const isMalaysiaUnambiguous =
      tvgCountry === "my" ||
      /malaysia|马来|大马(?:电视|频道|台)|\bastro(?!nomy)|八度空间|\b8tv\b|bernama|didiktv|alhijrah|awesome\s*tv|suara\s*malaysia|sukan\s*rtm|berita\s*rtm|tvikim|tvsplus|myfreeview|siaranmy|dewan\s*rakyat|dewan\s*negara|\bntv7\b|\brtm\s*(?:tv)?[126]?\b|\btv\s*okey\b/.test(
        combined
      );
    const isMalaysiaContextual =
      /\btv\s*[12369]\b|\btvs\b|\bokey\b/.test(name) &&
      (defaultGroup === "Malaysia" ||
        /malaysia|马来|大马|\brtm\b|\bastro|myfreeview|siaranmy/.test(rawGroup));
    if (isMalaysiaUnambiguous || isMalaysiaContextual) {
      return "Malaysia";
    }
  }

  // Singapore detection (strict against foreign country codes & names)
  const isForeignForSingapore =
    (tvgCountry && tvgCountry !== "sg") ||
    /ukraine|kurdish|albania|india|iran|italy|netherlands|china|chaozhou|taiwan|hong\s*kong|cctv/.test(
      combined
    );
  if (!isForeignForSingapore) {
    const isSingaporeUnambiguous =
      tvgCountry === "sg" ||
      /singapore|新加坡|mediacorp|新传媒|channel\s*newsasia|mewatch|\bsuria\b|\bvasantham\b/.test(
        combined
      );
    const isSingaporeContextual =
      /\bchannel\s*[58u]\b|\bch[58u]\b|\bcna\b/.test(name) &&
      (defaultGroup === "Singapore" ||
        /singapore|新加坡|mediacorp|新传媒/.test(rawGroup) ||
        /^cna(?:\s|$)/.test(name.trim()));
    if (isSingaporeUnambiguous || isSingaporeContextual) {
      return "Singapore";
    }
  }

  // Keep user's custom channels inside "Custom" unless they explicitly belong to MY/SG
  if (isCustom) {
    return "Custom";
  }

  // Taiwan (checked before HK so TVBS doesn't match TVB)
  if (
    tvgCountry === "tw" ||
    /台湾|台灣|taiwan|\btvbs|中天|民视|民視|台视|台視|华视|華視|中视|中視|公视|公視|三立|东森|東森|纬来|緯來|龙华|龍華|年代新闻|非凡新闻|非凡商业|爱尔达|愛爾達|靖天|八大|大爱|大愛/.test(
      combined
    )
  ) {
    return "Taiwan";
  }

  // Hong Kong & Macau
  if (
    tvgCountry === "hk" ||
    tvgCountry === "mo" ||
    /香港|澳门|港澳|hong\s*kong|macau|\btvb(?!s)|翡翠|明珠|\brthk|viutv|\bhoy(?:\s*\d+)?\b|凤凰(?:中文|资讯|香港|美洲|电影|卫视)|phoenix|now\s*新闻|now\s*爆谷|now\s*财经|now\s*华剧|天映|澳视|澳门莲花|\btdm\b/.test(
      combined
    )
  ) {
    return "Hong Kong & Macau";
  }

  // China 4K & CCTV
  if (
    /\bcctv|\bcgtn|央视频|央视|4k频道|超高清/.test(combined) ||
    (/\b4k\b/.test(name) && /[\u4e00-\u9fa5]/.test(name))
  ) {
    return "China 4K & CCTV";
  }

  // Livestream / 轮播
  if (/轮播|专场|虎牙|斗鱼|\byy\b|哔哩|bilibili|点歌/.test(combined)) {
    return "Livestream";
  }

  // China Satellite
  if (/卫视|衛視/.test(combined)) {
    return "China Satellite";
  }

  // Japan & Korea
  if (
    /japan|korea|日本|韩国|韓國|\bnhk\b|\bkbs\b|\bsbs\b|\bmbc\b|\bjtbc\b|\btvn\b|\bytn\b|\bebs\b|tokyo\s*mx|富士|朝日/.test(
      combined
    )
  ) {
    return "Japan & Korea";
  }

  // Sports
  if (
    /\bsports?\b|体育|體育|足球|篮球|espn|bein|dazn|\bnba\b|\bfifa\b|\bufc\b|tennis|golf|\bf1\b|racing/.test(
      combined
    )
  ) {
    return "Sports";
  }

  // Movies & Drama
  if (
    /\bmovies?\b|cinema|\bfilm\b|\bhbo\b|cinemax|\baxn\b|\bamc\b|电影|電影|影院|剧场|劇場|影视|影視|\bdrama\b/.test(
      combined
    )
  ) {
    return "Movies & Drama";
  }

  // Kids & Anime
  if (/\bkids\b|cartoon|anime|少儿|少兒|卡通|动漫|動漫|\bnick\b|disney|\blego\b/.test(combined)) {
    return "Kids & Anime";
  }

  // News
  if (
    /\bnews\b|新闻|新聞|资讯|資訊|\bbbc\b|\bcnn\b|al\s*jazeera|bloomberg|reuters|france\s*24|\bdw\b|euronews/.test(
      combined
    )
  ) {
    return "News";
  }

  // Documentary
  if (
    /documentary|discovery|nat\s*geo|national\s*geographic|history|纪实|紀實|纪录|紀錄|地理/.test(
      combined
    )
  ) {
    return "Documentary";
  }

  if (defaultGroup === "Malaysia" && isForeignForMalaysia) {
    return "International";
  }

  return defaultGroup;
}

/**
 * Comparator for ranking stream links inside the same channel:
 * 1. Resolution tier descending (4K > 1080p > 720p > SD > Unknown)
 * 2. Video height descending
 * 3. Bitrate/bandwidth descending
 * 4. Latency ascending (faster wins)
 */
export function compareStreams(a, b) {
  const tierA = resolutionTier(a.height).tier;
  const tierB = resolutionTier(b.height).tier;
  if (tierB !== tierA) return tierB - tierA;

  const heightA = Number(a.height) || 0;
  const heightB = Number(b.height) || 0;
  if (heightB !== heightA) return heightB - heightA;

  const brA = Number(a.bitrate || a.bandwidth) || 0;
  const brB = Number(b.bitrate || b.bandwidth) || 0;
  if (brB !== brA) return brB - brA;

  const latA = Number.isFinite(a.latencyMs) ? a.latencyMs : Number.MAX_SAFE_INTEGER;
  const latB = Number.isFinite(b.latencyMs) ? b.latencyMs : Number.MAX_SAFE_INTEGER;
  if (latA !== latB) return latA - latB;

  const priA = Number.isFinite(a.sourcePriority) ? a.sourcePriority : 99;
  const priB = Number.isFinite(b.sourcePriority) ? b.sourcePriority : 99;
  return priA - priB;
}

/**
 * Pick the cleanest display name among candidate entries for the same channel.
 */
function pickDisplayName(streams) {
  let best = streams[0].name;
  for (const s of streams) {
    // Prefer names without trailing [Geo-blocked] / (1080p) clutter
    const clean = String(s.name || "")
      .replace(/\s*\[(?:geo-blocked|not\s*24\/7)[^\]]*\]/gi, "")
      .replace(/\s*\(\d{3,4}p(?:@\d+fps)?\)/gi, "")
      .trim();
    if (clean && (!best || clean.length < best.length)) {
      best = clean;
    }
  }
  return best || streams[0].name;
}

/**
 * Group alive entries by (classifiedGroup, normalizedChannelKey),
 * sort links by resolution & latency, cap per channel, and order groups.
 */
export function rankAndCapChannels(aliveEntries, settings = {}) {
  const maxLinks = Number.isFinite(settings.maxLinksPerChannel)
    ? Math.max(1, settings.maxLinksPerChannel)
    : 5;
  const groupOrder =
    Array.isArray(settings.groupOrder) && settings.groupOrder.length > 0
      ? settings.groupOrder
      : DEFAULT_GROUP_ORDER;

  const groupIndexMap = new Map(groupOrder.map((g, idx) => [g, idx]));
  const buckets = new Map();

  for (const entry of aliveEntries) {
    const group = classifyGroup(entry);
    const key = normalizeChannelKey(entry.name);
    const bucketKey = `${group}:::${key}`;
    if (!buckets.has(bucketKey)) {
      buckets.set(bucketKey, { group, key, streams: [] });
    }
    buckets.get(bucketKey).streams.push({ ...entry, group });
  }

  const byGroup = new Map();
  for (const bucket of buckets.values()) {
    bucket.streams.sort(compareStreams);
    const capped = bucket.streams.slice(0, maxLinks);
    const bestMeta = capped.find((s) => s.tvgId) || capped[0];
    const logoMeta = capped.find((s) => s.tvgLogo) || capped[0];
    const displayName = pickDisplayName(capped);

    const channel = {
      group: bucket.group,
      key: bucket.key,
      name: displayName,
      tvgId: bestMeta.tvgId || "",
      tvgName: bestMeta.tvgName || displayName,
      tvgLogo: logoMeta.tvgLogo || "",
      bestHeight: Number(capped[0].height) || 0,
      bestTier: resolutionTier(capped[0].height).label,
      streams: capped,
    };

    if (!byGroup.has(bucket.group)) {
      byGroup.set(bucket.group, []);
    }
    byGroup.get(bucket.group).push(channel);
  }

  // Sort groups by configured priority order (unknown groups alphabetically last)
  const orderedGroups = Array.from(byGroup.entries()).sort(([gA], [gB]) => {
    const idxA = groupIndexMap.has(gA) ? groupIndexMap.get(gA) : Number.MAX_SAFE_INTEGER;
    const idxB = groupIndexMap.has(gB) ? groupIndexMap.get(gB) : Number.MAX_SAFE_INTEGER;
    if (idxA !== idxB) return idxA - idxB;
    return gA.localeCompare(gB, "en");
  });

  // Sort channels naturally inside each group (e.g., CCTV1, CCTV2, ..., CCTV10)
  return orderedGroups.map(([group, channels]) => {
    channels.sort((a, b) =>
      a.name.localeCompare(b.name, "en", { numeric: true, sensitivity: "base" })
    );
    return { group, channels };
  });
}
