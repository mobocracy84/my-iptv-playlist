/**
 * Exporters for standard #EXTM3U (with EPG/logos), TVBox #genre# TXT,
 * Malaysia subset playlists, and Markdown build reports.
 * Zero external dependencies.
 */

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { resolutionTier } from "./ranker.mjs";

function escapeAttr(value) {
  return String(value ?? "").replace(/"/g, "'").replace(/[\r\n]+/g, " ").trim();
}

/**
 * Format grouped channels as standard #EXTM3U playlist with XMLTV EPG header.
 */
export function formatM3U(groupedChannels, settings = {}) {
  const epgUrls = Array.isArray(settings.epgUrls) ? settings.epgUrls.filter(Boolean) : [];
  const header =
    epgUrls.length > 0
      ? `#EXTM3U x-tvg-url="${escapeAttr(epgUrls.join(","))}"`
      : "#EXTM3U";

  const lines = [header];

  for (const { group, channels } of groupedChannels) {
    for (const ch of channels) {
      const tvgId = escapeAttr(ch.tvgId);
      const tvgName = escapeAttr(ch.tvgName || ch.name);
      const tvgLogo = escapeAttr(ch.tvgLogo);
      const groupTitle = escapeAttr(group);
      const displayName = String(ch.name || "").replace(/[\r\n]+/g, " ").trim();

      for (const stream of ch.streams) {
        const attrs = [];
        if (tvgId) attrs.push(`tvg-id="${tvgId}"`);
        if (tvgName) attrs.push(`tvg-name="${tvgName}"`);
        if (tvgLogo) attrs.push(`tvg-logo="${tvgLogo}"`);
        attrs.push(`group-title="${groupTitle}"`);
        lines.push(`#EXTINF:-1 ${attrs.join(" ")},${displayName}`);
        lines.push(stream.url);
      }
    }
  }

  return `${lines.join("\n")}\n`;
}

/**
 * Format grouped channels as TVBox / DIYP #genre# TXT playlist.
 */
export function formatTxt(groupedChannels) {
  const sections = [];

  for (const { group, channels } of groupedChannels) {
    if (!channels || channels.length === 0) continue;
    const lines = [`${group},#genre#`];
    for (const ch of channels) {
      const displayName = String(ch.name || "").replace(/[,\r\n]+/g, " ").trim();
      for (const stream of ch.streams) {
        lines.push(`${displayName},${stream.url}`);
      }
    }
    sections.push(lines.join("\n"));
  }

  return sections.length > 0 ? `${sections.join("\n\n")}\n` : "";
}

/**
 * Format a human-readable Markdown summary report.
 */
export function formatReport(stats, groupedChannels, sourceResults = [], settings = {}) {
  const timestamp = stats.timestamp || new Date().toISOString();
  let totalChannels = 0;
  let totalLinks = 0;
  const tierCounts = { "4K": 0, "1080p": 0, "720p": 0, SD: 0, Unknown: 0 };

  for (const { channels } of groupedChannels) {
    totalChannels += channels.length;
    for (const ch of channels) {
      totalLinks += ch.streams.length;
      for (const s of ch.streams) {
        const label = resolutionTier(s.height).label;
        tierCounts[label] = (tierCounts[label] || 0) + 1;
      }
    }
  }

  const lines = [
    "# IPTV Playlist Build Report",
    "",
    `- **Last Updated (UTC):** ${timestamp}`,
    `- **IPv4-Only Filtering:** ${settings.ipv4Only !== false ? "Enabled" : "Disabled"}`,
    `- **Max Links per Channel:** ${settings.maxLinksPerChannel ?? 5}`,
    `- **ffprobe Available:** ${stats.ffprobeAvailable ? "Yes" : "No (used HTTP/HLS manifest checks)"}`,
    `- **Mode:** ${stats.mode || "live"}`,
    "",
    "## Summary",
    "",
    "| Metric | Count |",
    "| :--- | ---: |",
    `| Total fetched entries | ${stats.totalInput ?? 0} |`,
    `| Dropped (IPv6) | ${stats.ipv6Dropped ?? 0} |`,
    `| Dropped (invalid/non-HTTP) | ${stats.invalidUrl ?? 0} |`,
    `| Dropped (duplicate URL) | ${stats.duplicateUrl ?? 0} |`,
    `| Unique IPv4 candidates | ${stats.afterFilter ?? 0} |`,
    `| Checked (HTTP/HLS) | ${stats.checkedCount ?? 0} |`,
    `| Alive | ${stats.aliveCount ?? 0} |`,
    `| Dead / timed out | ${stats.deadCount ?? 0} |`,
    `| ffprobe inspected | ${stats.probedCount ?? 0} |`,
    `| **Final unique channels** | **${totalChannels}** |`,
    `| **Final stream links** | **${totalLinks}** |`,
    "",
    "## Picture Quality Breakdown (Final Links)",
    "",
    "| Tier | Links |",
    "| :--- | ---: |",
    `| 4K (>=2160p) | ${tierCounts["4K"]} |`,
    `| 1080p (>=1080p) | ${tierCounts["1080p"]} |`,
    `| 720p (>=720p) | ${tierCounts["720p"]} |`,
    `| SD (<720p) | ${tierCounts.SD} |`,
    `| Unknown (direct/media HLS) | ${tierCounts.Unknown} |`,
    "",
    "## Channels by Group",
    "",
    "| Group | Channels | Stream Links |",
    "| :--- | ---: | ---: |",
  ];

  for (const { group, channels } of groupedChannels) {
    const links = channels.reduce((sum, ch) => sum + ch.streams.length, 0);
    lines.push(`| ${group} | ${channels.length} | ${links} |`);
  }

  if (sourceResults.length > 0) {
    lines.push(
      "",
      "## Source Fetch Health",
      "",
      "| Source | Status | Entries | Note |",
      "| :--- | :---: | ---: | :--- |"
    );
    for (const src of sourceResults) {
      const status = src.ok ? "OK" : "FAILED";
      const note = src.error ? String(src.error).replace(/\|/g, "/") : "";
      lines.push(`| ${src.name || src.id} | ${status} | ${src.count ?? 0} | ${note} |`);
    }
  }

  lines.push("");
  return lines.join("\n");
}

/**
 * Write all output playlists and build report into outDir.
 */
export async function writeOutputs(
  groupedChannels,
  stats,
  sourceResults,
  outDir,
  settings = {}
) {
  await mkdir(outDir, { recursive: true });

  const subsetNames = new Set(
    Array.isArray(settings.malaysiaSubsetGroups) && settings.malaysiaSubsetGroups.length > 0
      ? settings.malaysiaSubsetGroups
      : ["Malaysia", "Singapore"]
  );
  const malaysiaSubset = groupedChannels.filter(({ group }) => subsetNames.has(group));

  const files = {
    "playlist.m3u": formatM3U(groupedChannels, settings),
    "playlist.txt": formatTxt(groupedChannels),
    "malaysia.m3u": formatM3U(malaysiaSubset, settings),
    "malaysia.txt": formatTxt(malaysiaSubset),
    "report.md": formatReport(stats, groupedChannels, sourceResults, settings),
  };

  for (const [filename, content] of Object.entries(files)) {
    await writeFile(path.join(outDir, filename), content, "utf8");
  }

  return Object.keys(files).map((f) => path.join(outDir, f));
}
