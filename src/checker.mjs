/**
 * Two-stage stream verifier:
 *  - Stage 1: Fast async HTTP/HLS liveness check + TTFB latency + master playlist resolution parsing.
 *  - Stage 2: Optional ffprobe video stream inspection for exact resolution/codec/bitrate.
 * Zero external dependencies.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { normalizeChannelKey } from "./parsers.mjs";
import { classifyGroup } from "./ranker.mjs";

const execFileAsync = promisify(execFile);
const MAX_READ_BYTES = 64 * 1024;

let cachedFfprobeAvailable = null;

/**
 * Bounded async concurrency pool.
 */
export async function runPool(items, concurrency, workerFn) {
  const results = new Array(items.length);
  const limit = Math.max(1, Math.min(concurrency || 1, items.length || 1));
  let cursor = 0;

  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) break;
      results[idx] = await workerFn(items[idx], idx);
    }
  }

  const workers = Array.from({ length: limit }, () => worker());
  await Promise.all(workers);
  return results;
}

/**
 * Parse an HLS master playlist (#EXT-X-STREAM-INF) and extract the highest
 * advertised RESOLUTION and BANDWIDTH along with the corresponding variant URL.
 */
export function parseHlsMasterInfo(manifestText, baseUrl) {
  const lines = String(manifestText ?? "").replace(/\r\n?/g, "\n").split("\n");
  let best = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith("#EXT-X-STREAM-INF:")) continue;

    const info = line.slice("#EXT-X-STREAM-INF:".length);
    const resMatch = info.match(/RESOLUTION=(\d+)x(\d+)/i);
    const bwMatch = info.match(/BANDWIDTH=(\d+)/i);

    const width = resMatch ? Number(resMatch[1]) : 0;
    const height = resMatch ? Number(resMatch[2]) : 0;
    const bandwidth = bwMatch ? Number(bwMatch[1]) : 0;

    // Next non-empty, non-comment line is the variant playlist URI
    let variantUri = "";
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j].trim();
      if (!next) continue;
      if (next.startsWith("#")) continue;
      variantUri = next;
      i = j;
      break;
    }

    let resolvedUrl = "";
    if (variantUri) {
      try {
        resolvedUrl = new URL(variantUri, baseUrl).toString();
      } catch {
        resolvedUrl = "";
      }
    }

    const candidate = { width, height, bandwidth, variantUrl: resolvedUrl };
    if (
      !best ||
      candidate.height > best.height ||
      (candidate.height === best.height && candidate.bandwidth > best.bandwidth)
    ) {
      best = candidate;
    }
  }

  return best;
}

/**
 * Read up to maxBytes from a Fetch Response body and immediately cancel
 * the stream so infinite live MPEG-TS feeds never hang.
 */
async function readFirstChunk(response, maxBytes = MAX_READ_BYTES) {
  if (!response.body) return new Uint8Array(0);

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;

  try {
    while (total < maxBytes) {
      const { value, done } = await reader.read();
      if (done || !value) break;
      const remaining = maxBytes - total;
      if (value.byteLength <= remaining) {
        chunks.push(value);
        total += value.byteLength;
      } else {
        chunks.push(value.subarray(0, remaining));
        total += remaining;
        break;
      }
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // Ignore cancel errors on already-closed streams
    }
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/**
 * Check a single stream URL over HTTP/HLS.
 */
export async function checkStreamHttp(url, settings = {}) {
  const timeoutMs = Number(settings.httpTimeoutMs) || 6000;
  const userAgent = settings.userAgent || "VLC/3.0.20 LibVLC/3.0.20";
  const start = performance.now();

  try {
    const res = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        "User-Agent": userAgent,
        Accept: "*/*",
      },
    });

    const latencyMs = Math.max(0, Math.round(performance.now() - start));

    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return { alive: false, latencyMs, reason: `http_${res.status}` };
    }

    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    if (contentType.startsWith("text/html")) {
      await res.body?.cancel().catch(() => {});
      return { alive: false, latencyMs, reason: "html_response" };
    }

    const bytes = await readFirstChunk(res, MAX_READ_BYTES);
    if (bytes.byteLength === 0) {
      return { alive: false, latencyMs, reason: "empty_body" };
    }

    const textSample = new TextDecoder("utf-8", { fatal: false }).decode(
      bytes.subarray(0, Math.min(bytes.byteLength, MAX_READ_BYTES))
    );
    const trimmed = textSample.replace(/^\uFEFF/, "").trimStart();

    if (trimmed.startsWith("#EXTM3U")) {
      if (trimmed.includes("#EXT-X-STREAM-INF:")) {
        const master = parseHlsMasterInfo(trimmed, res.url || url);
        if (!master || !master.variantUrl) {
          return { alive: false, latencyMs, reason: "invalid_hls_master" };
        }

        // Verify the selected variant playlist responds with HTTP 2xx
        const variantRes = await fetch(master.variantUrl, {
          method: "GET",
          redirect: "follow",
          signal: AbortSignal.timeout(timeoutMs),
          headers: { "User-Agent": userAgent, Accept: "*/*" },
        });
        if (!variantRes.ok) {
          await variantRes.body?.cancel().catch(() => {});
          return { alive: false, latencyMs, reason: `variant_http_${variantRes.status}` };
        }
        const variantCt = (variantRes.headers.get("content-type") || "").toLowerCase();
        if (variantCt.startsWith("text/html")) {
          await variantRes.body?.cancel().catch(() => {});
          return { alive: false, latencyMs, reason: "variant_html" };
        }
        await readFirstChunk(variantRes, 16 * 1024);

        return {
          alive: true,
          latencyMs,
          width: master.width,
          height: master.height,
          bandwidth: master.bandwidth,
          bitrate: master.bandwidth,
          codec: "",
          reason: "hls_master",
        };
      }

      if (trimmed.includes("#EXTINF:") || trimmed.includes("#EXT-X-TARGETDURATION:")) {
        return {
          alive: true,
          latencyMs,
          width: 0,
          height: 0,
          bandwidth: 0,
          bitrate: 0,
          codec: "",
          reason: "hls_media",
        };
      }

      return { alive: false, latencyMs, reason: "invalid_m3u8" };
    }

    // Reject disguised HTML error pages missing proper Content-Type
    if (/^<!doctype\s+html|^<html\b/i.test(trimmed)) {
      return { alive: false, latencyMs, reason: "html_body" };
    }

    // Binary MPEG-TS / FLV / MP4 direct stream responded with bytes
    return {
      alive: true,
      latencyMs,
      width: 0,
      height: 0,
      bandwidth: 0,
      bitrate: 0,
      codec: "",
      reason: "direct_stream",
    };
  } catch (err) {
    const latencyMs = Math.max(0, Math.round(performance.now() - start));
    const reason = err?.name === "TimeoutError" ? "timeout" : "fetch_error";
    return { alive: false, latencyMs, reason };
  }
}

/**
 * Check once whether ffprobe is installed on PATH.
 */
export async function hasFfprobe() {
  if (cachedFfprobeAvailable !== null) return cachedFfprobeAvailable;
  try {
    await execFileAsync("ffprobe", ["-version"], { timeout: 3000 });
    cachedFfprobeAvailable = true;
  } catch {
    cachedFfprobeAvailable = false;
  }
  return cachedFfprobeAvailable;
}

/**
 * Inspect a live stream URL with ffprobe to extract exact resolution, codec, and bitrate.
 */
export async function probeWithFfprobe(url, settings = {}) {
  const timeoutMs = Number(settings.ffprobeTimeoutMs) || 8000;
  const userAgent = settings.userAgent || "VLC/3.0.20 LibVLC/3.0.20";

  try {
    const { stdout } = await execFileAsync(
      "ffprobe",
      [
        "-v",
        "error",
        "-user_agent",
        userAgent,
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=width,height,codec_name,bit_rate",
        "-of",
        "json",
        url,
      ],
      { timeout: timeoutMs, maxBuffer: 512 * 1024 }
    );

    const parsed = JSON.parse(stdout || "{}");
    const stream = Array.isArray(parsed.streams) ? parsed.streams[0] : null;
    if (!stream) return null;

    return {
      width: Number(stream.width) || 0,
      height: Number(stream.height) || 0,
      codec: typeof stream.codec_name === "string" ? stream.codec_name : "",
      bitrate: Number(stream.bit_rate) || 0,
    };
  } catch {
    return null;
  }
}

/**
 * Prioritize entries by configured group order and cap per-channel candidates
 * so priority regions (Malaysia, Singapore, HK/MO, TW, China 4K/CCTV) are always
 * tested first within runtime budgets.
 */
function selectPriorityCandidates(entries, settings) {
  const groupOrder = Array.isArray(settings.groupOrder) ? settings.groupOrder : [];
  const orderMap = new Map(groupOrder.map((g, i) => [g, i]));
  const maxPerChannel = Number.isFinite(settings.maxCandidatesPerChannel)
    ? Math.max(1, settings.maxCandidatesPerChannel)
    : 20;
  const maxTotal = Number.isFinite(settings.httpMaxCandidates)
    ? Math.max(1, settings.httpMaxCandidates)
    : 4500;
  const perGroupCaps =
    settings.perGroupMaxCandidates && typeof settings.perGroupMaxCandidates === "object"
      ? settings.perGroupMaxCandidates
      : {};

  const annotated = entries.map((entry) => {
    const group = classifyGroup(entry);
    const key = normalizeChannelKey(entry.name);
    const groupIdx = orderMap.has(group) ? orderMap.get(group) : Number.MAX_SAFE_INTEGER;
    return { entry, group, key, groupIdx };
  });

  annotated.sort((a, b) => {
    if (a.groupIdx !== b.groupIdx) return a.groupIdx - b.groupIdx;
    const priA = Number.isFinite(a.entry.sourcePriority) ? a.entry.sourcePriority : 99;
    const priB = Number.isFinite(b.entry.sourcePriority) ? b.entry.sourcePriority : 99;
    return priA - priB;
  });

  const seenCount = new Map();
  const groupCount = new Map();
  const selected = [];
  for (const item of annotated) {
    const gCap = Number.isFinite(perGroupCaps[item.group]) ? perGroupCaps[item.group] : 250;
    const gUsed = groupCount.get(item.group) || 0;
    if (gUsed >= gCap) continue;

    const ck = `${item.group}:::${item.key}`;
    const count = seenCount.get(ck) || 0;
    if (count >= maxPerChannel) continue;

    seenCount.set(ck, count + 1);
    groupCount.set(item.group, gUsed + 1);
    selected.push(item.entry);
    if (selected.length >= maxTotal) break;
  }

  return selected;
}

/**
 * Run Stage 1 (HTTP/HLS) and Stage 2 (ffprobe) verification across entries.
 */
export async function verifyStreams(entries, settings = {}, options = {}) {
  const candidates = selectPriorityCandidates(entries, settings);
  const httpConcurrency = Number(settings.httpConcurrency) || 50;

  const httpResults = await runPool(candidates, httpConcurrency, async (entry) => {
    const check = await checkStreamHttp(entry.url, settings);
    return { entry, check };
  });

  const alive = [];
  let deadCount = 0;

  for (const { entry, check } of httpResults) {
    if (!check.alive) {
      deadCount++;
      continue;
    }
    alive.push({
      ...entry,
      latencyMs: check.latencyMs,
      width: check.width || 0,
      height: check.height || 0,
      bandwidth: check.bandwidth || 0,
      bitrate: check.bitrate || 0,
      codec: check.codec || "",
      probeMethod: check.reason,
    });
  }

  const ffprobeWanted = Boolean(settings.ffprobeEnabled) && !options.skipProbe;
  const ffprobeAvailable = ffprobeWanted ? await hasFfprobe() : false;
  let probedCount = 0;

  if (ffprobeAvailable) {
    const maxProbe = Number.isFinite(settings.ffprobeMaxCandidates)
      ? Math.max(0, settings.ffprobeMaxCandidates)
      : 1200;
    const probeConcurrency = Number(settings.ffprobeConcurrency) || 12;

    // Skip streams whose exact height was already confirmed from an HLS master playlist
    const needsProbe = alive.filter((item) => !item.height).slice(0, maxProbe);

    await runPool(needsProbe, probeConcurrency, async (item) => {
      const info = await probeWithFfprobe(item.url, settings);
      probedCount++;
      if (info && info.height > 0) {
        item.width = info.width;
        item.height = info.height;
        item.codec = info.codec || item.codec;
        item.bitrate = info.bitrate || item.bitrate;
        item.probeMethod = "ffprobe";
      }
    });
  }

  return {
    checkedCount: candidates.length,
    skippedOverBudget: Math.max(0, entries.length - candidates.length),
    alive,
    deadCount,
    probedCount,
    ffprobeAvailable,
  };
}
