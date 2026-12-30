# IPTV Playlist Build Report

- **Last Updated (UTC):** 2026-12-30T17:23:04.366Z
- **IPv4-Only Filtering:** Enabled
- **Max Links per Channel:** 5
- **ffprobe Available:** No (used HTTP/HLS manifest checks)
- **Mode:** live

## Summary

| Metric | Count |
| :--- | ---: |
| Total fetched entries | 22540 |
| Dropped (IPv6) | 295 |
| Dropped (invalid/non-HTTP) | 122 |
| Dropped (duplicate URL) | 1896 |
| Unique IPv4 candidates | 20227 |
| Checked (HTTP/HLS) | 3747 |
| Alive | 1453 |
| Dead / timed out | 2294 |
| ffprobe inspected | 0 |
| **Final unique channels** | **1038** |
| **Final stream links** | **1416** |

## Picture Quality Breakdown (Final Links)

| Tier | Links |
| :--- | ---: |
| 4K (>=2160p) | 2 |
| 1080p (>=1080p) | 99 |
| 720p (>=720p) | 44 |
| SD (<720p) | 101 |
| Unknown (direct/media HLS) | 1170 |

## Channels by Group

| Group | Channels | Stream Links |
| :--- | ---: | ---: |
| Malaysia | 6 | 7 |
| Singapore | 15 | 21 |
| Hong Kong & Macau | 54 | 90 |
| Taiwan | 92 | 123 |
| China 4K & CCTV | 56 | 152 |
| China Satellite | 176 | 296 |
| Japan & Korea | 176 | 177 |
| Sports | 33 | 53 |
| Movies & Drama | 161 | 173 |
| News | 70 | 94 |
| Documentary | 41 | 54 |
| Kids & Anime | 14 | 29 |
| Livestream | 71 | 74 |
| International | 73 | 73 |

## Source Fetch Health

| Source | Status | Entries | Note |
| :--- | :---: | ---: | :--- |
| iptv-org Malaysia | OK | 6 |  |
| EPG.PW Malaysia | OK | 15 |  |
| iptv-org Singapore | OK | 11 |  |
| EPG.PW Singapore | OK | 14 |  |
| iptv-org Hong Kong | OK | 26 |  |
| iptv-org Macau | OK | 6 |  |
| EPG.PW Hong Kong | OK | 14 |  |
| EPG.PW Macau | OK | 19 |  |
| iptv-org Taiwan | OK | 36 |  |
| EPG.PW Taiwan | OK | 36 |  |
| ZBDS IPTV4 (M3U) | OK | 301 |  |
| Guovin iptv-api IPv4 | OK | 473 |  |
| suxuang myIPTV IPv4 | OK | 1226 |  |
| BurningC4 Chinese-IPTV IPv4 | OK | 58 |  |
| vamoschuck TV (M3U) | OK | 790 |  |
| Migu Video IPTV | OK | 0 |  |
| iyouhun Live | OK | 7452 |  |
| FreeTV Live | OK | 288 |  |
| EPG.PW China | OK | 924 |  |
| iptv-org China | OK | 167 |  |
| JackTV (Mixed) | FAILED | 0 | HTTP 530 |
| YanG-1989 Gather (Mixed) | OK | 123 |  |
| BigBigGrandG Gather (Mixed) | OK | 1955 |  |
| Kimentanm APTV (Mixed) | OK | 122 |  |
| iptv-org Japan | OK | 16 |  |
| iptv-org Korea | OK | 72 |  |
| Free-TV Global IPTV | OK | 2202 |  |
| iptv-org Sports | OK | 467 |  |
| iptv-org Movies | OK | 729 |  |
| iptv-org News | OK | 1076 |  |
| iptv-org Documentary | OK | 237 |  |
| iptv-org Kids | OK | 426 |  |
| Huya Together (虎牙一起看) | OK | 1011 |  |
| Douyu Together (斗鱼一起看) | OK | 927 |  |
| YY Lunbo (YY轮播) | OK | 541 |  |
| Bilibili Live (哔哩哔哩直播) | OK | 774 |  |
