/**
 * Parsers and normalizers for M3U (#EXTINF) and TVBox (#genre#) TXT playlists.
 * Zero external dependencies.
 */

const ATTR_REGEX = /([a-zA-Z0-9_-]+)="([^"]*)"/g;

/**
 * Strip UTF-8 BOM and normalize line endings.
 */
function cleanText(text) {
  return String(text ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
}

/**
 * Strip TVBox-style trailing "$label" suffix from a stream URL.
 */
export function stripUrlLabel(rawUrl) {
  const trimmed = String(rawUrl ?? "").trim();
  const dollarIdx = trimmed.indexOf("$");
  if (dollarIdx > 0 && /^https?:\/\//i.test(trimmed)) {
    return trimmed.slice(0, dollarIdx).trim();
  }
  return trimmed;
}

/**
 * Parse an #EXTINF metadata line into attributes and display name.
 */
function parseExtInfLine(line) {
  const body = line.slice("#EXTINF:".length);

  // Locate the comma that separates attributes from the channel name,
  // ignoring any commas that appear inside quoted attribute values.
  let inQuotes = false;
  let commaIdx = -1;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === "," && !inQuotes) {
      commaIdx = i;
      break;
    }
  }

  const attrPart = commaIdx >= 0 ? body.slice(0, commaIdx) : body;
  const namePart = commaIdx >= 0 ? body.slice(commaIdx + 1) : "";

  const attrs = {};
  ATTR_REGEX.lastIndex = 0;
  let match;
  while ((match = ATTR_REGEX.exec(attrPart)) !== null) {
    attrs[match[1].toLowerCase()] = match[2].trim();
  }

  return {
    tvgId: attrs["tvg-id"] || "",
    tvgName: attrs["tvg-name"] || "",
    tvgLogo: attrs["tvg-logo"] || "",
    rawGroup: attrs["group-title"] || attrs["tvg-group"] || "",
    name: namePart.trim() || attrs["tvg-name"] || attrs["tvg-id"] || "",
  };
}

/**
 * Parse standard M3U / #EXTM3U content into normalized channel entries.
 */
export function parseM3U(text, meta = {}) {
  const lines = cleanText(text).split("\n");
  const entries = [];
  let pending = null;

  const sourceId = meta.sourceId || "unknown";
  const sourcePriority = Number.isFinite(meta.sourcePriority) ? meta.sourcePriority : 99;
  const defaultGroup = meta.defaultGroup || "International";

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith("#EXTINF:")) {
      pending = parseExtInfLine(line);
      continue;
    }

    if (line.startsWith("#")) {
      // Ignore #EXTM3U, #EXTVLCOPT, #KODIPROP, #EXTGRP, comments, etc.
      if (line.startsWith("#EXTGRP:") && pending && !pending.rawGroup) {
        pending.rawGroup = line.slice("#EXTGRP:".length).trim();
      }
      continue;
    }

    // Stream URL line
    const url = stripUrlLabel(line);
    if (!url) continue;

    const info = pending || {
      tvgId: "",
      tvgName: "",
      tvgLogo: "",
      rawGroup: "",
      name: "",
    };
    pending = null;

    const name = info.name || info.tvgName || info.tvgId || "Unnamed Channel";
    entries.push({
      name: name.trim(),
      url,
      tvgId: info.tvgId,
      tvgName: info.tvgName || name.trim(),
      tvgLogo: info.tvgLogo,
      rawGroup: info.rawGroup,
      sourceId,
      sourcePriority,
      defaultGroup,
    });
  }

  return entries;
}

/**
 * Parse TVBox / DIYP #genre# TXT playlists into normalized channel entries.
 * Supports multiple '#'-delimited backup URLs on a single line.
 */
export function parseTxt(text, meta = {}) {
  const lines = cleanText(text).split("\n");
  const entries = [];

  const sourceId = meta.sourceId || "unknown";
  const sourcePriority = Number.isFinite(meta.sourcePriority) ? meta.sourcePriority : 99;
  const defaultGroup = meta.defaultGroup || "International";
  let currentGroup = "";

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    // Group header: GroupName,#genre#
    if (/,\s*#genre#\s*$/i.test(line)) {
      currentGroup = line.replace(/,\s*#genre#\s*$/i, "").trim();
      continue;
    }

    // Channel line: ChannelName,URL (split only on first comma)
    const commaIdx = line.indexOf(",");
    if (commaIdx <= 0) continue;

    const name = line.slice(0, commaIdx).trim();
    const urlField = line.slice(commaIdx + 1).trim();
    if (!name || !urlField) continue;

    // Split multi-URL lines separated by '#' while keeping http(s):// fragments intact
    const urlCandidates = urlField.split(/#(?=https?:\/\/)/i);
    for (const candidate of urlCandidates) {
      const url = stripUrlLabel(candidate);
      if (!url) continue;

      entries.push({
        name,
        url,
        tvgId: "",
        tvgName: name,
        tvgLogo: "",
        rawGroup: currentGroup,
        sourceId,
        sourcePriority,
        defaultGroup,
      });
    }
  }

  return entries;
}

/**
 * Auto-detect M3U vs TXT playlist format and parse accordingly.
 */
export function parsePlaylist(text, meta = {}) {
  const cleaned = cleanText(text);
  const format = (meta.format || "auto").toLowerCase();

  if (format === "m3u") return parseM3U(cleaned, meta);
  if (format === "txt") return parseTxt(cleaned, meta);

  // Auto-detect
  const sample = cleaned.slice(0, 4096);
  if (/^\s*#EXTM3U\b/im.test(sample) || /^\s*#EXTINF:/im.test(sample)) {
    return parseM3U(cleaned, meta);
  }
  if (/#genre#/i.test(sample) || /^[^,\n]+,https?:\/\//im.test(sample)) {
    return parseTxt(cleaned, meta);
  }

  // Fallback to M3U if ambiguous
  return parseM3U(cleaned, meta);
}

/**
 * Normalize a channel name into a grouping/deduplication key while preserving
 * meaningful distinctions (e.g. CCTV1 vs CCTV4K vs CCTV5 vs CCTV5+).
 */
export function normalizeChannelKey(name) {
  let s = String(name ?? "").trim();

  // Convert full-width ASCII variants to half-width
  s = s.replace(/[\uFF01-\uFF5E]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0xfee0)
  );
  s = s.replace(/\u3000/g, " ");

  // Remove bracketed metadata tags like (1080p), (720p), [Geo-blocked], [Not 24/7]
  s = s.replace(/\s*\[(?:geo-blocked|not\s*24\/7|hd|fhd|sd|uhd|4k|8k|backup|alt|live|\d{3,4}p)[^\]]*\]/gi, "");
  s = s.replace(/\s*\((?:geo-blocked|not\s*24\/7|\d{3,4}p(?:@\d+fps)?|hd|fhd|sd)\)/gi, "");

  s = s.toLowerCase();

  // Collapse CCTV-1 / CCTV 1 / CCTV1 综合 -> cctv1 (keeping 4k, 8k, 164k, 5+ intact)
  const cctv4kMatch = s.match(/^cctv[-\s]*(\d+)\s*[\u4e00-\u9fa5]*\s*4k(?:\s*超高清)?$/);
  if (cctv4kMatch) {
    return `cctv${cctv4kMatch[1]}4k`;
  }
  const cctvMatch = s.match(/^cctv[-\s]*(\d+\+?|4k|8k)(?:\s|$|[\u4e00-\u9fa5])/);
  if (cctvMatch && !/港澳|欧洲|美洲|俄语|法语|西语|阿语/.test(s)) {
    return `cctv${cctvMatch[1]}`;
  }

  // Strip trailing standalone resolution labels (keep 4k/8k distinct!)
  s = s.replace(/\s+(?:fhd|uhd|hd|sd|\d{3,4}p)$/i, "");

  // Normalize punctuation & whitespace (preserve '+' for channels like CCTV5+, TVB+, etc.)
  s = s.replace(/[\s\-_·•]+/g, " ").trim();

  return s || "unnamed";
}
