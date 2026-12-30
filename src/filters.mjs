/**
 * URL validation, IPv4-only filtering, and cross-source deduplication.
 * Zero external dependencies.
 */

import net from "node:net";
import { stripUrlLabel } from "./parsers.mjs";

function compileBlockedPatterns(patterns = []) {
  return patterns
    .filter((p) => typeof p === "string" && p.trim().length > 0)
    .map((p) => {
      const trimmed = p.trim();
      if (trimmed.startsWith("/") && trimmed.endsWith("/") && trimmed.length > 2) {
        try {
          return new RegExp(trimmed.slice(1, -1), "i");
        } catch {
          return trimmed.toLowerCase();
        }
      }
      return trimmed.toLowerCase();
    });
}

function isBlockedHost(hostname, compiled) {
  const lower = hostname.toLowerCase();
  for (const pat of compiled) {
    if (pat instanceof RegExp) {
      if (pat.test(lower)) return true;
    } else if (lower.includes(pat)) {
      return true;
    }
  }
  return false;
}

/**
 * Validate a stream URL against scheme, IPv4-only, and host blocklist rules.
 */
export function isValidStreamUrl(rawUrl, settings = {}, compiledBlocked = null) {
  const cleaned = stripUrlLabel(rawUrl);
  if (!cleaned) {
    return { valid: false, url: "", reason: "empty" };
  }

  let parsed;
  try {
    parsed = new URL(cleaned);
  } catch {
    return { valid: false, url: cleaned, reason: "invalid_url" };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { valid: false, url: cleaned, reason: "unsupported_scheme" };
  }

  const rawHost = parsed.hostname || "";
  if (!rawHost) {
    return { valid: false, url: cleaned, reason: "missing_host" };
  }

  // Strip square brackets from IPv6 literal hostnames like "[2409:8087::1]"
  const unbracketed =
    rawHost.startsWith("[") && rawHost.endsWith("]")
      ? rawHost.slice(1, -1)
      : rawHost;

  const ipv4Only = settings.ipv4Only !== false;
  if (ipv4Only && net.isIPv6(unbracketed)) {
    return { valid: false, url: cleaned, reason: "ipv6_dropped" };
  }

  const blocked =
    compiledBlocked ?? compileBlockedPatterns(settings.blockedHostPatterns);
  if (blocked.length > 0 && isBlockedHost(unbracketed, blocked)) {
    return { valid: false, url: cleaned, reason: "blocked_host" };
  }

  // Filter obvious audio-only radio/music links so TV playlists stay video-focused
  if (unbracketed.toLowerCase() === "antiserver.kuwo.cn") {
    return { valid: false, url: cleaned, reason: "audio_only" };
  }
  if (/\.(?:aac|mp3|ogg|flac|wav)$/i.test(parsed.pathname || "")) {
    return { valid: false, url: cleaned, reason: "audio_only" };
  }

  return { valid: true, url: parsed.toString(), reason: "ok" };
}

/**
 * Filter invalid/IPv6/blocked URLs and deduplicate by exact URL.
 * When a URL appears in multiple feeds, keeps the entry with the better
 * (lower) sourcePriority while merging any missing tvg* metadata.
 */
export function filterAndDeduplicate(entries, settings = {}) {
  const compiledBlocked = compileBlockedPatterns(settings.blockedHostPatterns);
  const byUrl = new Map();

  const stats = {
    totalInput: entries.length,
    invalidUrl: 0,
    ipv6Dropped: 0,
    blocked: 0,
    duplicateUrl: 0,
    kept: 0,
  };

  for (const entry of entries) {
    if (/\bradio\b/i.test(entry.rawGroup || "")) {
      stats.invalidUrl++;
      continue;
    }

    const check = isValidStreamUrl(entry.url, settings, compiledBlocked);
    if (!check.valid) {
      if (check.reason === "ipv6_dropped") {
        stats.ipv6Dropped++;
      } else if (check.reason === "blocked_host") {
        stats.blocked++;
      } else {
        stats.invalidUrl++;
      }
      continue;
    }

    const normalizedUrl = check.url;
    const existing = byUrl.get(normalizedUrl);
    if (!existing) {
      byUrl.set(normalizedUrl, { ...entry, url: normalizedUrl });
      continue;
    }

    stats.duplicateUrl++;
    const incomingPriority = Number.isFinite(entry.sourcePriority)
      ? entry.sourcePriority
      : 99;
    const existingPriority = Number.isFinite(existing.sourcePriority)
      ? existing.sourcePriority
      : 99;

    if (incomingPriority < existingPriority) {
      byUrl.set(normalizedUrl, {
        ...entry,
        url: normalizedUrl,
        tvgId: entry.tvgId || existing.tvgId,
        tvgName: entry.tvgName || existing.tvgName,
        tvgLogo: entry.tvgLogo || existing.tvgLogo,
        rawGroup: entry.rawGroup || existing.rawGroup,
      });
    } else {
      if (!existing.tvgId && entry.tvgId) existing.tvgId = entry.tvgId;
      if (!existing.tvgName && entry.tvgName) existing.tvgName = entry.tvgName;
      if (!existing.tvgLogo && entry.tvgLogo) existing.tvgLogo = entry.tvgLogo;
      if (!existing.rawGroup && entry.rawGroup) existing.rawGroup = entry.rawGroup;
    }
  }

  const deduped = Array.from(byUrl.values());
  stats.kept = deduped.length;
  return { entries: deduped, stats };
}
