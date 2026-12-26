# LIPB VFR hangar board

A hangar board for **Bolzano / Bozen (LIPB)** so VFR pilots can see when the ATZ and the Valle Adige sector are free between IFR movements.

It merges the airport day-by-day programmazione (SkyAlps scheduled + ferries/charters) with the live FlightAware arrivals/departures board, draws the gaps on a timeline, overlays decoded METAR/TAF, and publishes subscribeable calendars. Shared club use — no accounts, no database.

Planning aid only. Confirm with Bolzano AFIU **120.600**, AIP and NOTAM. Night VFR is not allowed at LIPB.

## Why this exists

At LIPB, VFR is not allowed in the ATZ while an IFR arrival or departure is in progress. Inbound IFR also occupies the Valle Adige VFR sector for the last stretch of the approach. The public SkyAlps PDF is a start, but the working airport programmazione (and today’s FlightAware board) also cover ferries, charters, bizjets and state flights. This app is the hangar answer: one screen for “when can we go?”, with clocks in **Bolzano local time (Europe/Rome)**, not UTC.

## What you get

| Page | What it shows |
| --- | --- |
| **Today** (`/`) | Decision card ("No known traffic until 11:26"), timeline from now to dusk, weather in three lines (full METAR, TAF and turbulence on demand), and one list of flights and gaps. Click a gap for a model Skew-T sounding |
| **Tomorrow** (`/tomorrow`) | The same layout for all of tomorrow's daylight, with midday mountain-wave / shear forecast and TAF/model weather per gap |
| **Week** (`/week`) | Timeline and gaps for the next seven days. TAF while it is still valid; Open-Meteo (labelled as a model) after that |
| **Sky** (`/sky`) | METAR, regional mountain-wave / shear map, alpine Föhn wind + Brenner ΔQNH gradient, MeteoAM SWLL + Italy GAFOR, SIGMET/AIRMET, AT GAFOR route geometry, animated RainViewer radar + EUMETView satellite, webcams |
| **History** (`/history`) | Calendar of as-flown FlightAware arrivals and departures (no timetable merge, no gap timeline) |
| **Season** (`/season`) | Weekday × hour heatmap of traffic-free daylight from the imported day-by-day programmazione, plus historical unscheduled (“extra”) IFR telemetry from the history archive |
| **Timetable** (`/timetable`) | Official published SkyAlps monthly PDF schedule (commercial legs only; downloadable PDF) |

Also:

- **Min gap** (header): 20 / 30 / 45 / 60 / 90 minutes. Default **45**. Saved in the browser (`lipb-vfr-hole-min`) and overridable with `?min=`.
- **Calendars**: [`/api/calendar/vfr-windows.ics`](./src/app/api/calendar/vfr-windows.ics/route.ts) and [`/api/calendar/ifr.ics`](./src/app/api/calendar/ifr.ics/route.ts). The VFR feed respects `?min=`.
- **Live ATZ strip & movement telemetry**: ADS-B around the valley (adsb.lol, OpenSky fallback), filtered to the ATZ / Valle Adige box and ≤ FL160, with live altitude/groundspeed badges cross-linked onto matching IFR rows. The home page shows a realistic SVG map of the Valle Adige corridor (OSM-derived roads, Adige, urban footprints, LIPB runway/apron, ATZ ring) with airborne and on-ground tracks plotted; a compact list remains underneath. Geometry is sourced from [`data/lipb-valley-map.json`](./data/lipb-valley-map.json) and served at runtime from [`public/lipb-valley-map.json`](./public/lipb-valley-map.json) so it is not bundled into client JS (© OpenStreetMap contributors — simplified extract, not for navigation).
- **Gap sounding & interval weather**: click a gap (timeline or list) for a model Skew-T, wind strip, and level table. Weather category and sounding hazards are evaluated across the entire `[start, end)` gap (showing `trend X→Y` if category changes across a long window). Gusts are 10 m only; shear / mountain-wave flags are inferred and capped at **≤ 3500 m MSL**.
- **Mountain-wave / shear & Brenner ΔQNH**: Dense Open-Meteo Tyrol grid (~80–100 km around LIPB) plus a coarse Alps-wide map grid, alpine crest winds (SIAG / GeoSphere / Meteotrentino / MeteoSwiss), and the LOWI−LIPB `ΔQNH` gradient. Hangar strip uses the local grid only; Sky shows the Alps map with geographic underlay. High-terrain thin columns are marked insufficient (not “quiet”). Inferred proxies only — not observed turbulence and not a CAT product.
- **Architectural & operational improvements**: see [`docs/IMPROVEMENTS.md`](docs/IMPROVEMENTS.md) for details on interval-aware weather evaluation, Brenner Föhn ΔQNH, LCL cloud-base estimation, shared single-flight TTL caching, stale-fallback resilience, and unattended hangar display auto-refresh.

### Timeline

Today starts 20 minutes before now; other days show all their daylight.

| Track | Meaning |
| --- | --- |
| **Gap**, solid | No known traffic, even if scheduled flights run as early or late as they usually do |
| **Gap**, hatched | No known traffic only if flights keep to the forecast |
| **Gap**, dashed | Clear, but shorter than the chosen minimum |
| **ARR** / **DEP** | Predicted time (mark) and usual range (bar). An amber bar marks flights that are late or unconfirmed |
| **Sec** | Passenger security queue **STD−40 to STD−20**, only when **two or more** departures overlap that window |
| **Valley** | Traffic in the Valle Adige sector |

"No known traffic" never means free: about 11 charter and private flights a day are on no timetable. Each gap shows on how many archived days that time had none.

### Movement pills

- **LIVE** — the aircraft is enroute or taxiing **today** (Bolzano date). Next-day rows from FlightAware’s “En Route / Scheduled” table do not get this badge.
- **extra** — IFR that is not a scheduled commercial leg (ferry, charter, bizjet, state). Hover: *Not on the SkyAlps timetable — added from the airport board.*
- **ARR** / **DEP** — rose for arrivals, sky blue for departures.
- **late** — past its usual delay and not seen on the live board. It may move at any moment, so it blocks gaps from now on, until 3 hours after its predicted time.
- **due** — its time has passed but the live board is down, so nobody can tell.
- **no record** — given up after those 3 hours; possibly cancelled.

## Occupancy model

All times are Bolzano local. Night VFR is out: gaps are clipped to civil daylight **and** airport hours **04:30–22:00**.

| Buffer | Window |
| --- | --- |
| Arrival, Valle Adige sector | STA − 12 min → STA |
| Arrival, ATZ | STA − 8 min → STA + 5 min |
| Departure, ATZ | STD − 5 min → STD + 8 min |
| Departure, Valle Adige sector | STD → STD + 10 min |

The buffers apply across each flight's usual range, so a gap only counts if it survives normal delays. It must be at least as long as the chosen minimum (server computes from a 20-minute floor; the client filters). Constants live in [`src/lib/constants.ts`](src/lib/constants.ts); the invert logic is in [`src/lib/occupancy.ts`](src/lib/occupancy.ts).

## Predicted times

[`src/lib/forecast.ts`](src/lib/forecast.ts) uses the best evidence available: actual time, live-board estimate, outbound departure plus the usual round trip, then schedule plus the usual delay. Delays are learned from the last 60 archived days and fall back to fixed defaults when there are too few. The range covers the 10th to 80th percentile, which held about two thirds of flights in a replay of 82 days. Live-board ranges are provisional until the forecast log has enough data.

Replay an archive folder with [`scripts/backtest-forecast.ts`](scripts/backtest-forecast.ts).

## Data sources and APIs

Local/static inputs plus the **external HTTP APIs this board actually calls** (server-side only; no client API keys for weather). Endpoint detail for contributors is in [CONTRIBUTING.md](CONTRIBUTING.md#external-apis).

### Local / static

| Source | Role | Refresh |
| --- | --- | --- |
| [`data/lipb-day-movements.json`](data/lipb-day-movements.json) | Day-by-day LIPB programmazione (scheduled + ferry + charter) from the airport Excel | Re-import when the working workbook updates |
| [`data/official-schedules/YYYY-MM.json`](data/official-schedules/) | Official SkyAlps monthly published schedule (commercial only) | Re-import each new monthly PDF |
| [`public/schedules/YYYY-MM.pdf`](public/schedules/) | Original monthly PDF for download on Timetable | Copied by the official importer |
| [`data/extra-movements.json`](data/extra-movements.json) | Hand one-offs not in the Excel (still `[]` by default) | Commit |
| History JSON (`HISTORY_DIR`) | As-flown ARR/DEP log from cron ingest (forward-only from deploy) | Cron every 10 min |
| [`data/lipb-valley-map.json`](data/lipb-valley-map.json) → [`public/lipb-valley-map.json`](public/lipb-valley-map.json) | Simplified OSM valley/airport geometry for the live SVG map (static asset, not JS-bundled) | Rebuild when geography needs refresh |
| OpenTopoMap tiles (runtime) | Alps topographic underlay for the Sky wave/shear map (Web Mercator) | Zoom/bbox via `buildWaveBasemap()` in [`wave-map.ts`](src/lib/wave-map.ts) |

### External APIs (in use)

| API | Endpoint / product | Used for | Module | Cache |
| --- | --- | --- | --- | --- |
| **FlightAware** (direct HTML board) | `…/live/airport/LIPB` | Live ARR/DEP overlay (today / tomorrow / week) and history ingest | [`ops-flights.ts`](src/lib/ops-flights.ts) | ~3 min |
| **aviationweather.gov** | `/api/data/metar` (`ids=LIPB,LOWI`), `/api/data/taf` (`ids=LIPB`) | Official METAR (plus LOWI−LIPB Brenner ΔQNH) + TAF | [`weather.ts`](src/lib/weather.ts) | ~1–5 min |
| **aviationweather.gov** | `/api/data/isigmet` | International SIGMETs filtered to Alpine FIRs (LIMM, LOVV, …) | [`sigmet.ts`](src/lib/sigmet.ts) | ~5 min |
| **[MeteoAM](https://www.meteoam.it/)** CMS | `cm.meteoam.it/…/items` (SWLL / GAFOR / SIGMET / AIRMET channel tokens) | Italy SWLL charts, zone GAFOR (FBIY61), SIGMET/AIRMET text + area images | [`swll.ts`](src/lib/swll.ts), [`italy-gafor.ts`](src/lib/italy-gafor.ts), [`sigmet.ts`](src/lib/sigmet.ts) | ~5–20 min |
| **Austro Control** SDI (free) | WFS `GAFOR_ROUTE` (`id_no=50 OR 51`) | Alpine GAFOR route geometry to LIPB (not O/D/M/X colours) | [`gafor-routes.ts`](src/lib/gafor-routes.ts) | ~6 h |
| **[Open-Meteo](https://open-meteo.com/)** Forecast | `/v1/forecast` at LIPB | Hourly surface wx beyond TAF; pressure-level sounding (T, Td, wind, CAPE) on VFR gaps | [`weather.ts`](src/lib/weather.ts), [`sounding.ts`](src/lib/sounding.ts) | ~30 min |
| **Open-Meteo** (multi-point) | `/v1/forecast` with comma-separated lat/lon grids | Dual wave grid: dense Tyrol 5×4 (~30 min) + coarse Alps (overlap skipped, ~60 min); ≤ 3500 m MSL | [`wave-risk.ts`](src/lib/wave-risk.ts) | 30–60 min |
| **SIAG** (Südtirol) | `geoservices.buergernetz.bz.it/services/meteo/v1` | Alpine crest wind / gusts (Föhn check) | [`alpine-wind.ts`](src/lib/alpine-wind.ts) | ~3 min |
| **GeoSphere Austria** | `dataset.api.hub.geosphere.at/v1/station` | Alpine crest wind (AT stations) | [`alpine-wind.ts`](src/lib/alpine-wind.ts) | ~3 min |
| **Meteotrentino** | `dati.meteotrentino.it/…/ultimiDatiStazione` | Alpine crest wind (TN) | [`alpine-wind.ts`](src/lib/alpine-wind.ts) | ~3 min |
| **Open Data Hub** | `tourism.api.opendatahub.com/v1/WebcamInfo/{id}` | Valley / alpine webcam stills (+ static fallbacks) | [`webcams.ts`](src/lib/webcams.ts) | ~8 min |
| **[RainViewer](https://www.rainviewer.com/)** | `api.rainviewer.com/public/weather-maps.json` + tiles | Animated precip radar on Sky | [`radar.ts`](src/lib/radar.ts) | ~4 min |
| **CARTO** basemaps (optional) | `basemaps.cartocdn.com/dark_all/…` | Radar underlay when `CARTO_API_KEY` is set | [`radar.ts`](src/lib/radar.ts) | with radar |
| **[EUMETView](https://view.eumetsat.int/)** WMS | `view.eumetsat.int/geoserver/wms` (MTG Geo Colour / IR) | Animated satellite loop over the Alps on Sky | [`satellite.ts`](src/lib/satellite.ts) | ~5 min |
| **[adsb.lol](https://api.adsb.lol)** | `/v2/lat/{lat}/lon/{lon}/dist/{nm}` | Live ADS-B in the valley (primary) | [`opensky.ts`](src/lib/opensky.ts) | ~30 s |
| **OpenSky Network** | `/api/states/all` bbox | Live ADS-B fallback | [`opensky.ts`](src/lib/opensky.ts) | ~30 s |

**Not used:** PIREPs, dedicated CAT products, live AT/CH GAFOR O/D/M/X colours or Low-Level SWC Alps charts (pilot-login briefing only), or model levels above ~3500 m for wave/shear scoring.

### How live IFR is merged

Ops time wins when the same ident + direction + date is within 8 hours; the nearest one is taken. Otherwise a same-airport + same-direction match within 90 minutes is accepted (this is how programmazione `BQ1938` vs FlightAware `SWU1938` Preveza still lines up). Unmatched IFR (NetJets, Goldeck, Aliserio, Jetfly, Luxwing, Georgian, state, …) is added as **extra**.

Local circuits are dropped: LIPB–LIPB, “Near Bolzano”, `FIAMM*`, `VOLP*`.

Display codes: `SWU1906` → `BQ1906`, `TGZ1777` → `A91777`.

The **season** heatmap uses the imported day-by-day programmazione only (no live FlightAware overlay), so far-ahead planning stays stable.

## Run locally

Needs Node 22+ (the Docker image is `node:22-alpine`).

```bash
npm install
npm test
npm run dev
```

Open [http://127.0.0.1:43147](http://127.0.0.1:43147).

| Script | Purpose |
| --- | --- |
| `npm run dev` | Next.js on `0.0.0.0:43147` |
| `npm test` | Vitest (occupancy, ops parser, gaps, forecast, weather, wave-risk, time, ADS-B, history, daylight, ICS, schedule) |
| `npm run test:e2e` | Playwright Chromium smokes (`/`, `/sky`, `/week`, `/history`, `/season`, `/api/health`) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run build` / `npm start` | Production standalone server, same port |
| `npm run import:official` | Import a monthly SkyAlps “Voli schedulati” PDF → JSON + `public/schedules/` |
| `npm run validate:schedule` | Sanity-check programmazione + official months (diff warnings vs Excel) |
| `npm run lint` | ESLint |

No `.env` is required for the hangar board itself. Optional:

| Variable | Default | Purpose |
| --- | --- | --- |
| `FLIGHTAWARE_LIPB_URL` | `https://www.flightaware.com/live/airport/LIPB` | Override the FlightAware airport-board URL (HTML or jina markdown) |
| `CARTO_API_KEY` | unset (radar draws without a basemap) | CARTO basemaps key for the Sky radar underlay (`dark_all`) |
| `HISTORY_DIR` | `data/history` locally; `/data/history` on Railway | Directory for one JSON file per Bolzano-local day |
| `CRON_SECRET` | unset (history ingest disabled) | Bearer token for `POST /api/history/snapshot` |
| `TZ` | `Europe/Rome` in Docker / Railway | Process timezone (display math uses `Europe/Rome` regardless) |
| `PORT` | `3000` in Docker, `43147` in npm scripts | Listen port |
| `RAILWAY_PUBLIC_DOMAIN` | request `Host` | Absolute URLs inside the `.ics` feeds |

If FlightAware or ADS-B is down, the board still renders the SkyAlps timetable and says so.

### History archive

Live pages never write history. Production uses the Railway **`history-cron`** service (every 10 minutes) to call the protected ingest endpoint. You can also trigger it manually:

```bash
curl -X POST "$PUBLIC_URL/api/history/snapshot" \
  -H "Authorization: Bearer $CRON_SECRET"
```

- Persists only **arrived / departed** flights for **today** and **yesterday** (Rome). Scheduled and estimated rows are dropped.
- Each day is one compact JSON list under `HISTORY_DIR` (`YYYY-MM-DD.json`). Unchanged lists are not rewritten. Retention **730 days**. Predictions are logged beside it in `forecast-log/` so their accuracy can be measured.
- Browse at [`/history`](./src/app/history/page.tsx) with a month calendar (`?date=` / `?month=`). Invalid values are rejected (no path traversal).
- Forward-only from deploy — there is no FlightAware backfill in v1.
- `CRON_SECRET` must be set on `web` (referenced by `history-cron`). Without it, the snapshot route returns **401**.

Weekday/hour “extra traffic” prediction can be built later from these files; it is out of scope for v1.

## Deploy

Single service plus a **volume** for history JSON (still no database / accounts). The image is a Next.js **standalone** build ([`Dockerfile`](Dockerfile)): `npm ci` → `next build` → `node server.js` as user `nextjs` (uid 1001), `HOSTNAME=0.0.0.0`, `TZ=Europe/Rome`. The volume mounts at `/data`; `HISTORY_DIR=/data/history`. Set `RAILWAY_RUN_UID=0` on `web` so the process can write to the root-owned volume (Dockerfile still runs as `nextjs` otherwise).

Healthcheck: [`GET /api/health`](src/app/api/health/route.ts) (does **not** scrape FlightAware).

Railway IaC is in [`.railway/railway.ts`](.railway/railway.ts) (project `lipb-vfr-windows`, service `web`, volume `history-data`, cron service `history-cron`). After this repo is attached to the service, a git push deploys.

**History cron:** `history-cron` runs every **10 minutes** (UTC, `*/10 * * * *`) with image `alpine:3.21`, POSTs to `https://${{web.RAILWAY_PUBLIC_DOMAIN}}/api/history/snapshot` with Bearer `CRON_SECRET`, then exits (`restartPolicy: NEVER`). Set `CRON_SECRET` on `web`; `history-cron` references `${{web.CRON_SECRET}}`.

From a machine logged into the Railway CLI:

```bash
railway login
railway link
railway up
```

The process must listen on `PORT` / `0.0.0.0`.

## Updating the season

1. Get the latest airport workbook (`Programmazione Voli … .xlsx`). Do not commit the binary; `data/*.xlsx` is gitignored.
2. Import day movements:

   ```bash
   npm run import:schedule -- "C:\Users\interski\Desktop\Programmazione Voli IN LAVORAZIONE.xlsx"
   ```

   For a separate winter workbook (e.g. Ottobre–Febbraio), merge into the existing season instead of replacing it:

   ```bash
   npm run import:schedule -- "C:\Users\interski\Downloads\Programmazione Voli_INVERNO.xlsx" --merge
   ```

   3. Check it:

   ```bash
   npm run validate:schedule
   ```

4. For a one-off that is not in the Excel and should appear even without FlightAware, append to [`data/extra-movements.json`](data/extra-movements.json):

   ```json
   [
     {
       "id": "nje-saturday-ibiza",
       "flightNumber": "NJE123A",
       "direction": "departure",
       "otherAirport": "IBZ",
       "otherCity": "Ibiza",
       "dateLocal": "2026-09-12",
       "timeLocal": "14:30",
       "note": "NetJets, from the handling desk"
     }
   ]
   ```

## Updating the official monthly timetable

Do this when SkyAlps publishes a new “Voli schedulati …” PDF (typically each month). This feeds the **Timetable** page only — it does **not** replace the Excel programmazione used for VFR holes.

1. Save the PDF somewhere local (do not rely on Downloads long-term).
2. Import:

   ```bash
   npm run import:official -- "C:\Users\interski\Downloads\Voli schedulati ottobre.pdf" --month 2026-10
   ```

   Omitting `--month` usually works when the filename contains the Italian month (e.g. `ottobre`) or `YYYY-MM`.

3. Validate (official months are checked structurally and diffed against programmazione; mismatches are warnings):

   ```bash
   npm run validate:schedule
   ```

4. Commit [`data/official-schedules/YYYY-MM.json`](data/official-schedules/) and [`public/schedules/YYYY-MM.pdf`](public/schedules/).

## Project layout

```
data/                  Day-movements JSON, official monthly schedules, extras, fixtures
data/history/          Local as-flown JSON (gitignored; volume on Railway)
public/schedules/      Official monthly PDFs for Timetable download
scripts/               programmazione + official PDF importers, validator
src/app/               Today, tomorrow, week, sky, history, season, timetable + API routes
src/components/        Hangar UI (timeline, weather, wave-risk, live strip, history)
src/lib/               Occupancy, merge, history, weather, sounding, wave-risk, ADS-B, ICS
```

Stack: Next.js 16, TypeScript, Tailwind, shadcn/ui. Tests: Vitest + Playwright.

## Contributing

GitHub `main` only accepts pull requests. A pre-push hook runs unit tests and lint; GitHub Actions must pass before merge. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). You may use, copy, modify, merge, publish, distribute, sublicense, and sell this software, provided the copyright notice and permission notice stay with it. It is provided as-is, without warranty.

That license does not make the board operational advice. See the disclaimer below.

## Disclaimer

This is a hangar planning board, not ATC and not a substitute for AIP / NOTAM / briefing. Valle Adige / Cles can also be hot from Trento or Cles HEMS. TAF is official aviation weather; Open-Meteo hours, hole soundings, and the regional mountain-wave / shear grid are a model (gusts at 10 m only; wave and shear flags ≤ 3500 m MSL are inferred, not observed turbulence, and not a CAT product). Clock times on the board are Bolzano local (CET/CEST). Only the raw METAR/TAF string is UTC.
