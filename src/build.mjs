#!/usr/bin/env node
/**
 * CLI entrypoint for building auto-updating IPTV playlists (M3U + TXT + report).
 * Zero external dependencies.
 *
 * Flags:
 *   --config-dir <dir>   Directory with settings.json, sources.json, custom_channels.* (default: config)
 *   --offline-dir <dir>  Read local .m3u/.txt files instead of fetching remote URLs
 *   --out-dir <dir>      Output directory (default: dist)
 *   --skip-probe         Skip ffprobe resolution inspection
 *   --skip-check         Skip live HTTP/HLS checking (offline dry-run)
 */

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parsePlaylist } from "./parsers.mjs";
import { filterAndDeduplicate } from "./filters.mjs";
import { runPool, verifyStreams } from "./checker.mjs";
import { rankAndCapChannels } from "./ranker.mjs";
import { writeOutputs } from "./exporters.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

function parseArgs(argv) {
  const opts = {
    configDir: path.join(ROOT_DIR, "config"),
    offlineDir: null,
    outDir: path.join(ROOT_DIR, "dist"),
    skipProbe: false,
    skipCheck: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--config-dir" && argv[i + 1]) {
      opts.configDir = path.resolve(argv[++i]);
    } else if (arg === "--offline-dir" && argv[i + 1]) {
      opts.offlineDir = path.resolve(argv[++i]);
    } else if (arg === "--out-dir" && argv[i + 1]) {
      opts.outDir = path.resolve(argv[++i]);
    } else if (arg === "--skip-probe") {
      opts.skipProbe = true;
    } else if (arg === "--skip-check") {
      opts.skipCheck = true;
    }
  }

  return opts;
}

async function readJson(filePath) {
  const raw = await readFile(filePath, "utf8");
  return JSON.parse(raw);
}

async function readOptionalFile(filePath) {
  try {
    return await readFile(filePath, "utf8");
  } catch (err) {
    if (err && err.code === "ENOENT") return null;
    throw err;
  }
}

async function loadCustomChannels(configDir) {
  const entries = [];
  const results = [];

  for (const [filename, format] of [
    ["custom_channels.m3u", "m3u"],
    ["custom_channels.txt", "txt"],
  ]) {
    const fullPath = path.join(configDir, filename);
    const content = await readOptionalFile(fullPath);
    if (!content) continue;
    const parsed = parsePlaylist(content, {
      sourceId: "custom",
      sourcePriority: 0,
      defaultGroup: "Custom",
      format,
    });
    if (parsed.length > 0) {
      entries.push(...parsed);
      results.push({ id: filename, name: `Local ${filename}`, ok: true, count: parsed.length });
    }
  }

  return { entries, results };
}

async function loadOfflineSources(offlineDir) {
  const names = (await readdir(offlineDir)).sort();
  const entries = [];
  const sourceResults = [];

  for (const filename of names) {
    const ext = path.extname(filename).toLowerCase();
    if (ext !== ".m3u" && ext !== ".m3u8" && ext !== ".txt") continue;

    const fullPath = path.join(offlineDir, filename);
    const content = await readFile(fullPath, "utf8");
    const parsed = parsePlaylist(content, {
      sourceId: `offline:${filename}`,
      sourcePriority: 1,
      defaultGroup: "International",
      format: ext === ".txt" ? "txt" : "m3u",
    });

    entries.push(...parsed);
    sourceResults.push({
      id: filename,
      name: `Offline ${filename}`,
      ok: true,
      count: parsed.length,
    });
  }

  return { entries, sourceResults };
}

async function fetchRemoteSources(sourcesConfig, settings) {
  const enabled = (sourcesConfig.sources || []).filter((s) => s.enabled !== false);
  const timeoutMs = Number(settings.sourceFetchTimeoutMs) || 15000;
  const userAgent = settings.userAgent || "VLC/3.0.20 LibVLC/3.0.20";

  const results = await runPool(enabled, 8, async (src) => {
    try {
      const res = await fetch(src.url, {
        method: "GET",
        redirect: "follow",
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "User-Agent": userAgent },
      });
      if (!res.ok) {
        return {
          meta: { id: src.id, name: src.name, url: src.url, ok: false, count: 0, error: `HTTP ${res.status}` },
          entries: [],
        };
      }
      const text = await res.text();
      const parsed = parsePlaylist(text, {
        sourceId: src.id,
        sourcePriority: src.priority,
        defaultGroup: src.defaultGroup,
        format: src.format || "auto",
      });
      return {
        meta: { id: src.id, name: src.name, url: src.url, ok: true, count: parsed.length, error: "" },
        entries: parsed,
      };
    } catch (err) {
      return {
        meta: {
          id: src.id,
          name: src.name,
          url: src.url,
          ok: false,
          count: 0,
          error: err?.message || "Fetch failed",
        },
        entries: [],
      };
    }
  });

  const entries = [];
  const sourceResults = [];
  for (const r of results) {
    sourceResults.push(r.meta);
    entries.push(...r.entries);
  }
  return { entries, sourceResults };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const settings = await readJson(path.join(opts.configDir, "settings.json"));
  const sourcesConfig = await readJson(path.join(opts.configDir, "sources.json"));

  const startTime = Date.now();
  const mode = opts.offlineDir
    ? opts.skipCheck
      ? "offline-dry-run"
      : "offline-check"
    : opts.skipCheck
      ? "live-no-check"
      : "live";

  console.log(`[build] Starting IPTV playlist build (mode=${mode})`);

  let rawEntries = [];
  let sourceResults = [];

  if (opts.offlineDir) {
    const off = await loadOfflineSources(opts.offlineDir);
    rawEntries.push(...off.entries);
    sourceResults.push(...off.sourceResults);
  } else {
    const remote = await fetchRemoteSources(sourcesConfig, settings);
    rawEntries.push(...remote.entries);
    sourceResults.push(...remote.sourceResults);
  }

  const custom = await loadCustomChannels(opts.configDir);
  rawEntries.push(...custom.entries);
  sourceResults.push(...custom.results);

  const { entries: filteredEntries, stats: filterStats } = filterAndDeduplicate(
    rawEntries,
    settings
  );

  let aliveEntries;
  let verifyStats = {
    checkedCount: 0,
    skippedOverBudget: 0,
    deadCount: 0,
    probedCount: 0,
    ffprobeAvailable: false,
  };

  if (opts.skipCheck) {
    aliveEntries = filteredEntries.map((e) => ({
      ...e,
      latencyMs: null,
      width: 0,
      height: 0,
      bitrate: 0,
      codec: "",
    }));
  } else {
    const verified = await verifyStreams(filteredEntries, settings, {
      skipProbe: opts.skipProbe,
    });
    aliveEntries = verified.alive;
    verifyStats = verified;
  }

  const groupedChannels = rankAndCapChannels(aliveEntries, settings);
  const totalChannels = groupedChannels.reduce((s, g) => s + g.channels.length, 0);
  const totalLinks = groupedChannels.reduce(
    (s, g) => s + g.channels.reduce((cs, c) => cs + c.streams.length, 0),
    0
  );

  const stats = {
    timestamp: new Date().toISOString(),
    mode,
    totalInput: filterStats.totalInput,
    ipv6Dropped: filterStats.ipv6Dropped,
    invalidUrl: filterStats.invalidUrl,
    blocked: filterStats.blocked,
    duplicateUrl: filterStats.duplicateUrl,
    afterFilter: filterStats.kept,
    checkedCount: opts.skipCheck ? 0 : verifyStats.checkedCount,
    aliveCount: aliveEntries.length,
    deadCount: verifyStats.deadCount,
    probedCount: verifyStats.probedCount,
    ffprobeAvailable: verifyStats.ffprobeAvailable,
  };

  const written = await writeOutputs(
    groupedChannels,
    stats,
    sourceResults,
    opts.outDir,
    settings
  );

  const elapsedSec = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(
    `[build] Done in ${elapsedSec}s: fetched=${stats.totalInput}, ipv4Unique=${stats.afterFilter}, alive=${stats.aliveCount}, channels=${totalChannels}, links=${totalLinks}`
  );
  console.log(`[build] Wrote ${written.length} files to ${opts.outDir}`);
}

main().catch((err) => {
  console.error("[build] Fatal error:", err);
  process.exit(1);
});
