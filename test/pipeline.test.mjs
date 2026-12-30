import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { verifyStreams } from "../src/checker.mjs";
import { filterAndDeduplicate, isValidStreamUrl } from "../src/filters.mjs";
import { normalizeChannelKey, parseM3U, parsePlaylist, parseTxt } from "../src/parsers.mjs";
import { classifyGroup, rankAndCapChannels } from "../src/ranker.mjs";

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

async function withMockServer(routes, fn) {
  const server = http.createServer((req, res) => {
    const handler = routes[req.url];
    if (!handler) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not found");
      return;
    }
    handler(req, res);
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

describe("parsers", () => {
  it("parses M3U with tvg attributes and handles CRLF + BOM", () => {
    const raw =
      '\uFEFF#EXTM3U\r\n' +
      '#EXTINF:-1 tvg-id="TV1.my" tvg-name="RTM TV1" tvg-logo="https://logo/tv1.png" group-title="MY, News",RTM TV1\r\n' +
      "#EXTVLCOPT:http-user-agent=Test\r\n" +
      "http://example.com/tv1.m3u8\r\n";

    const entries = parseM3U(raw, { sourceId: "test", sourcePriority: 1, defaultGroup: "Malaysia" });
    assert.equal(entries.length, 1);
    assert.equal(entries[0].tvgId, "TV1.my");
    assert.equal(entries[0].tvgLogo, "https://logo/tv1.png");
    assert.equal(entries[0].rawGroup, "MY, News");
    assert.equal(entries[0].name, "RTM TV1");
    assert.equal(entries[0].url, "http://example.com/tv1.m3u8");

    const tvgGroupRaw = '#EXTM3U\n#EXTINF:-1 tvg-group="siaranMy" tvg-id="TV1.my",TV1\nhttp://example.com/tv1.m3u8\n';
    const tvgGroupEntries = parseM3U(tvgGroupRaw, { sourceId: "siaran-my", sourcePriority: 1 });
    assert.equal(tvgGroupEntries[0].rawGroup, "siaranMy");
  });

  it("parses #genre# TXT with multi-URL # split and strips $label suffix", () => {
    const raw = [
      "Malaysia,#genre#",
      "Bernama TV,http://example.com/b1.m3u8$主线路#http://example.com/b2.m3u8$备用",
      "",
      "Singapore,#genre#",
      "Channel 8,http://example.com/ch8.m3u8",
    ].join("\n");

    const entries = parseTxt(raw, { sourceId: "txt", sourcePriority: 2 });
    assert.equal(entries.length, 3);
    assert.equal(entries[0].url, "http://example.com/b1.m3u8");
    assert.equal(entries[1].url, "http://example.com/b2.m3u8");
    assert.equal(entries[0].rawGroup, "Malaysia");
    assert.equal(entries[2].rawGroup, "Singapore");
  });

  it("auto-detects format and normalizes keys while keeping 4K and + distinct", () => {
    assert.equal(normalizeChannelKey("CCTV-1 综合"), "cctv1");
    assert.equal(normalizeChannelKey("CCTV1"), "cctv1");
    assert.equal(normalizeChannelKey("CCTV4K 超高清"), "cctv4k");
    assert.equal(normalizeChannelKey("CCTV5+"), "cctv5+");
    assert.equal(normalizeChannelKey("CCTV5"), "cctv5");
    assert.equal(normalizeChannelKey("RTM TV2 [Geo-blocked]"), "rtm tv2");

    const m3uParsed = parsePlaylist("#EXTM3U\n#EXTINF:-1,Test\nhttp://example.com/a.m3u8\n");
    assert.equal(m3uParsed.length, 1);
  });
});

describe("filters", () => {
  it("drops IPv6 literals and non-HTTP schemes while preserving higher-priority duplicates", () => {
    assert.equal(isValidStreamUrl("http://[2409:8087::1]/live.m3u8", { ipv4Only: true }).valid, false);
    assert.equal(isValidStreamUrl("rtmp://example.com/live/s", { ipv4Only: true }).valid, false);
    assert.equal(isValidStreamUrl("http://1.2.3.4:8080/live.m3u8", { ipv4Only: true }).valid, true);
    assert.equal(
      isValidStreamUrl("http://antiserver.kuwo.cn/anti.s?rid=MUSIC_123&format=mp4", { ipv4Only: true }).valid,
      false
    );
    assert.equal(
      isValidStreamUrl("https://14033.live.streamtheworld.com/938NOW_PREM.aac", { ipv4Only: true }).valid,
      false
    );

    const { entries, stats } = filterAndDeduplicate(
      [
        {
          name: "Astro Awani",
          url: "http://example.com/awani.m3u8",
          tvgId: "",
          tvgLogo: "",
          rawGroup: "News",
          sourceId: "news",
          sourcePriority: 8,
          defaultGroup: "News",
        },
        {
          name: "Astro Awani",
          url: "http://example.com/awani.m3u8",
          tvgId: "Awani.my",
          tvgLogo: "https://example.com/awani.png",
          rawGroup: "Malaysia",
          sourceId: "my",
          sourcePriority: 1,
          defaultGroup: "Malaysia",
        },
        {
          name: "IPv6 Channel",
          url: "http://[2409:8087::1]/a.m3u8",
          sourceId: "cn",
          sourcePriority: 5,
          defaultGroup: "China Satellite",
        },
        {
          name: "RTMP Channel",
          url: "rtmp://example.com/live/x",
          sourceId: "cn",
          sourcePriority: 5,
          defaultGroup: "China Satellite",
        },
        {
          name: "Hot FM",
          url: "http://example.com/hotfm.m3u8",
          rawGroup: "myFreeview: Radio",
          sourceId: "weareblahs-freeview",
          sourcePriority: 1,
          defaultGroup: "Malaysia",
        },
      ],
      { ipv4Only: true }
    );

    assert.equal(entries.length, 1);
    assert.equal(entries[0].sourceId, "my");
    assert.equal(entries[0].tvgId, "Awani.my");
    assert.equal(entries[0].tvgLogo, "https://example.com/awani.png");
    assert.equal(stats.ipv6Dropped, 1);
    assert.equal(stats.invalidUrl, 2);
    assert.equal(stats.duplicateUrl, 1);
  });
});

describe("classification & ranking", () => {
  it("classifies mixed aggregator channels into priority groups", () => {
    assert.equal(
      classifyGroup({ name: "Astro Awani", rawGroup: "News", defaultGroup: "News" }),
      "Malaysia"
    );
    assert.equal(
      classifyGroup({ name: "八度空间 8TV", rawGroup: "Mixed", defaultGroup: "China Satellite" }),
      "Malaysia"
    );
    assert.equal(
      classifyGroup({ name: "CNA", rawGroup: "News", defaultGroup: "News" }),
      "Singapore"
    );
    assert.equal(
      classifyGroup({ name: "翡翠台", rawGroup: "港台", defaultGroup: "China Satellite" }),
      "Hong Kong & Macau"
    );
    assert.equal(
      classifyGroup({ name: "CCTV4K", rawGroup: "4K", defaultGroup: "International" }),
      "China 4K & CCTV"
    );
    assert.equal(
      classifyGroup({ name: "TVBS新闻", rawGroup: "Mixed", defaultGroup: "International" }),
      "Taiwan"
    );
    assert.equal(
      classifyGroup({ name: "TVBPLUS", rawGroup: "Mixed", defaultGroup: "International" }),
      "Hong Kong & Macau"
    );
    assert.equal(
      classifyGroup({ name: "RTHK31", rawGroup: "Mixed", defaultGroup: "International" }),
      "Hong Kong & Macau"
    );
    assert.equal(
      classifyGroup({ name: "HOY77", rawGroup: "Mixed", defaultGroup: "International" }),
      "Hong Kong & Macau"
    );
    assert.equal(
      classifyGroup({ name: "CCTV5+", rawGroup: "Mixed", defaultGroup: "International" }),
      "China 4K & CCTV"
    );
    assert.equal(
      classifyGroup({ name: "ASTROAEC", rawGroup: "Mixed", defaultGroup: "International" }),
      "Malaysia"
    );

    // Regression checks for false positives discovered during live run
    assert.notEqual(
      classifyGroup({ name: "TV9 Bangla (1080p)", tvgId: "TV9Bangla.in@SD", rawGroup: "News", defaultGroup: "News" }),
      "Malaysia"
    );
    assert.notEqual(
      classifyGroup({ name: "IRIB TV3", tvgId: "IRIB3.ir", rawGroup: "General", defaultGroup: "International" }),
      "Malaysia"
    );
    assert.notEqual(
      classifyGroup({ name: "BTL TV (Netherlands)", tvgId: "BTLTV.nl@SD", rawGroup: "General", defaultGroup: "Malaysia" }),
      "Malaysia"
    );
    assert.notEqual(
      classifyGroup({ name: "RTM Manduria", rawGroup: "Malaysia", defaultGroup: "Malaysia" }),
      "Malaysia"
    );
    assert.equal(
      classifyGroup({ name: "回忆大马甲", sourceId: "ottiptv-huya", rawGroup: "虎牙", defaultGroup: "Livestream" }),
      "Livestream"
    );
    assert.notEqual(
      classifyGroup({ name: "Channel 5 (Ukraine)", tvgId: "Channel5.ua@SD", rawGroup: "News", defaultGroup: "News" }),
      "Singapore"
    );
    assert.notEqual(
      classifyGroup({ name: "Channel8", tvgId: "Channel8.iq@SD", rawGroup: "News", defaultGroup: "News" }),
      "Singapore"
    );
    assert.notEqual(
      classifyGroup({ name: "「中」凤凰传奇-中国味道", rawGroup: "Music", defaultGroup: "International" }),
      "Hong Kong & Macau"
    );
  });

  it("orders groups with Malaysia first, ranks 4K > 1080p fast > 1080p slow > 720p, and caps at 5 links", () => {
    const streams = Array.from({ length: 8 }, (_, idx) => ({
      name: "Test Channel",
      url: `http://example.com/s${idx}.m3u8`,
      defaultGroup: "Malaysia",
      rawGroup: "Malaysia",
      sourceId: "my",
      sourcePriority: 1,
      height: idx === 7 ? 2160 : idx >= 4 ? 1080 : 720,
      bitrate: idx === 7 ? 15000000 : 4000000,
      latencyMs: (8 - idx) * 20,
    }));

    const grouped = rankAndCapChannels(streams, {
      maxLinksPerChannel: 5,
      groupOrder: ["Malaysia", "Singapore"],
    });

    assert.equal(grouped.length, 1);
    assert.equal(grouped[0].group, "Malaysia");
    const kept = grouped[0].channels[0].streams;
    assert.equal(kept.length, 5);
    assert.equal(kept[0].height, 2160);
    assert.equal(kept[1].height, 1080);
    assert.equal(kept[1].latencyMs <= kept[2].latencyMs, true);
    assert.equal(kept[4].height, 720);
  });
});

describe("HTTP/HLS live stream checker (mock server)", () => {
  it("extracts HLS master resolution, rejects 404/HTML, and ranks by quality then latency", async () => {
    const makeMaster = (res, bw, variantPath) =>
      `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=${bw},RESOLUTION=${res}\n${variantPath}\n`;
    const mediaPlaylist =
      "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXTINF:6.0,\nseg0.ts\n";

    await withMockServer(
      {
        "/4k.m3u8": (_req, res) => {
          res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
          res.end(makeMaster("3840x2160", 12000000, "/variant.m3u8"));
        },
        "/1080-fast.m3u8": (_req, res) => {
          res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
          res.end(makeMaster("1920x1080", 5000000, "/variant.m3u8"));
        },
        "/1080-slow.m3u8": (_req, res) => {
          setTimeout(() => {
            res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
            res.end(makeMaster("1920x1080", 5000000, "/variant.m3u8"));
          }, 120);
        },
        "/720.m3u8": (_req, res) => {
          res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
          res.end(makeMaster("1280x720", 2500000, "/variant.m3u8"));
        },
        "/variant.m3u8": (_req, res) => {
          res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
          res.end(mediaPlaylist);
        },
        "/html-error.m3u8": (_req, res) => {
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end("<!doctype html><html><body>Error</body></html>");
        },
      },
      async (baseUrl) => {
        const candidates = [
          { name: "RTM TV1", url: `${baseUrl}/720.m3u8`, defaultGroup: "Malaysia", sourcePriority: 1 },
          { name: "RTM TV1", url: `${baseUrl}/1080-slow.m3u8`, defaultGroup: "Malaysia", sourcePriority: 1 },
          { name: "RTM TV1", url: `${baseUrl}/1080-fast.m3u8`, defaultGroup: "Malaysia", sourcePriority: 1 },
          { name: "RTM TV1", url: `${baseUrl}/4k.m3u8`, defaultGroup: "Malaysia", sourcePriority: 1 },
          { name: "RTM TV1", url: `${baseUrl}/missing.m3u8`, defaultGroup: "Malaysia", sourcePriority: 1 },
          { name: "RTM TV1", url: `${baseUrl}/html-error.m3u8`, defaultGroup: "Malaysia", sourcePriority: 1 },
        ];

        const verified = await verifyStreams(
          candidates,
          { httpConcurrency: 6, httpTimeoutMs: 3000, ffprobeEnabled: false, groupOrder: ["Malaysia"] },
          { skipProbe: true }
        );

        assert.equal(verified.alive.length, 4);
        assert.equal(verified.deadCount, 2);

        const ranked = rankAndCapChannels(verified.alive, {
          maxLinksPerChannel: 5,
          groupOrder: ["Malaysia"],
        });
        const urls = ranked[0].channels[0].streams.map((s) => new URL(s.url).pathname);
        assert.deepEqual(urls, ["/4k.m3u8", "/1080-fast.m3u8", "/1080-slow.m3u8", "/720.m3u8"]);
      }
    );
  });
});

describe("end-to-end CLI and repo configuration", () => {
  it("runs offline build and outputs valid M3U, TXT, Malaysia subset, and report.md", async () => {
    const tmpOut = await mkdtemp(path.join(os.tmpdir(), "iptv-test-"));
    try {
      await execFileAsync(process.execPath, [
        path.join(ROOT_DIR, "src", "build.mjs"),
        "--offline-dir",
        path.join(ROOT_DIR, "test", "fixtures"),
        "--skip-check",
        "--out-dir",
        tmpOut,
      ]);

      const m3u = await readFile(path.join(tmpOut, "playlist.m3u"), "utf8");
      const txt = await readFile(path.join(tmpOut, "playlist.txt"), "utf8");
      const myM3u = await readFile(path.join(tmpOut, "malaysia.m3u"), "utf8");
      const myTxt = await readFile(path.join(tmpOut, "malaysia.txt"), "utf8");
      const report = await readFile(path.join(tmpOut, "report.md"), "utf8");

      assert.match(m3u, /^#EXTM3U x-tvg-url="/);
      assert.ok(m3u.includes('group-title="Malaysia"'));
      assert.ok(!m3u.includes("[2409:"), "IPv6 link must be excluded");
      assert.ok(!m3u.includes("rtmp://"), "RTMP link must be excluded");

      // Malaysia must appear as the very first genre in playlist.txt
      assert.match(txt, /^Malaysia,#genre#\n/);
      assert.ok(myM3u.includes('group-title="Malaysia"'));
      assert.ok(myM3u.includes('group-title="Singapore"'));
      assert.ok(!myM3u.includes('group-title="China 4K & CCTV"'));
      assert.match(myTxt, /^Malaysia,#genre#\n/);
      assert.match(report, /# IPTV Playlist Build Report/);
      assert.match(report, /Dropped \(IPv6\) \| 1/);
    } finally {
      await rm(tmpOut, { recursive: true, force: true });
    }
  });

  it("validates sources.json and GitHub Actions workflow", async () => {
    const sourcesRaw = await readFile(path.join(ROOT_DIR, "config", "sources.json"), "utf8");
    const sourcesJson = JSON.parse(sourcesRaw);
    assert.ok(Array.isArray(sourcesJson.sources) && sourcesJson.sources.length >= 30);
    assert.equal(/momo\.xx\.kg/i.test(sourcesRaw), false, "Must never include personal momo domain");

    for (const src of sourcesJson.sources) {
      assert.ok(src.id && src.name && src.url);
      assert.match(src.url, /^https?:\/\//);
    }

    const sportSource = sourcesJson.sources.find((s) => s.id === "iptv-org-sport");
    assert.equal(sportSource?.url, "https://iptv-org.github.io/iptv/categories/sports.m3u");

    for (const id of ["akiralereal-web", "freemedia-my", "weareblahs-freeview", "siaran-my"]) {
      assert.ok(
        sourcesJson.sources.some((s) => s.id === id && s.enabled === true),
        `Expected enabled Malaysia source: ${id}`
      );
    }

    const workflow = await readFile(
      path.join(ROOT_DIR, ".github", "workflows", "update-playlist.yml"),
      "utf8"
    );
    assert.match(workflow, /cron:\s*'0 \*\/6 \* \* \*'/);
    assert.match(workflow, /workflow_dispatch:/);
    assert.match(workflow, /contents:\s*write/);
    assert.match(workflow, /ffmpeg/);
    assert.match(workflow, /npm test/);
    assert.match(workflow, /node src\/build\.mjs/);
  });
});
