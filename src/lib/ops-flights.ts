import { TtlCache } from "@/lib/cache";
import type {
  Movement,
  MovementDirection,
  MovementStatus,
} from "@/lib/occupancy";
import {
  addLocalDays,
  formatLocalDate,
  fromZonedLocal,
  isoWeekday,
} from "@/lib/time";

export { isLiveMovement } from "@/lib/occupancy";

const CACHE_MS = 3 * 60_000;
const FETCH_MS = 12_000;
/** Same flight number, same day: archived delays run past six hours. */
const MATCH_MS = 8 * 60 * 60_000;
const AIRPORT_MATCH_MS = 90 * 60_000;

/** Direct airport board HTML (jina markdown proxy is frequently 403'd). */
const FA_PAGE =
  process.env.FLIGHTAWARE_LIPB_URL ??
  "https://www.flightaware.com/live/airport/LIPB";

const FA_ORIGIN = "https://www.flightaware.com";

const BOARD_TITLE: Record<string, string> = {
  arrivals: "Arrivals",
  departures: "Departures",
  enroute: "En Route/Scheduled to BZO",
  scheduled: "Scheduled Departures",
};

const IFR_TYPES = new Set([
  "A319",
  "A320",
  "A321",
  "AT72",
  "AT75",
  "B738",
  "BE20",
  "BE40",
  "C25A",
  "C25B",
  "C25C",
  "C56X",
  "C68A",
  "C700",
  "CL30",
  "CL35",
  "CL60",
  "CRJ2",
  "DH4",
  "DH8B",
  "DH8D",
  "E55P",
  "E55L",
  "FA7X",
  "GALX",
  "GLEX",
  "GL5T",
  "GLF4",
  "GLF5",
  "GLF6",
  "H25B",
  "LJ45",
  "LJ60",
  "PC12",
  "PC24",
  "TBM7",
  "TBM8",
  "TBM9",
]);

const OPERATORS: [string, string][] = [
  ["SWU", "SkyAlps"],
  ["NJE", "NetJets"],
  ["GDK", "Goldeck-Flug"],
  ["TJD", "Aliserio"],
  ["JFA", "Jetfly"],
  ["IAM", "Aeronautica Militare"],
  ["TGZ", "Georgian Airways"],
  ["BQ", "SkyAlps"],
  ["BN", "Luxwing"],
  ["A9", "Georgian Airways"],
];

const CITY_ALIAS: Record<string, string> = {
  BDS: "Brindisi",
  OLB: "Olbia",
  PVK: "Preveza",
  CAG: "Cagliari",
  SUF: "Lamezia Terme",
  BER: "Berlin",
  NAP: "Naples",
  LGW: "London Gatwick",
  DUS: "Düsseldorf",
  HAM: "Hamburg",
  CTA: "Catania",
  LIN: "Milan",
  CIA: "Rome Ciampino",
  FRA: "Frankfurt",
  TBS: "Tbilisi",
  LOAN: "Wiener Neustadt",
  QEW: "Wiener Neustadt",
  ANR: "Antwerp",
  IBZ: "Ibiza",
  CFU: "Corfu",
  MAH: "Menorca",
};

const SKIP_CALLSIGN = /^(FIAMM|VOLP)/i;
const AIRLINE_IDENT = /^[A-Z]{2,3}\d{2,4}[A-Z]?$/;
const REGISTRATION = /^[A-Z]{1,2}-[A-Z0-9]{3,5}$|^T7-[A-Z0-9]+$/i;

export type OpsBundle = {
  movements: Movement[];
  source: "flightaware" | "none";
  fetchedAt: string;
  stale?: boolean;
  error?: string;
};

const opsCache = new TtlCache<OpsBundle>();

export function resetOpsCacheForTests(): void {
  opsCache.clear();
}

type ParsedClock = {
  hm: string;
  estimated: boolean;
  weekday: string | null;
};

type AirportCell = {
  city: string;
  icao: string;
  iata: string;
};

type RawOps = {
  ident: string;
  display: string;
  direction: MovementDirection;
  other: AirportCell;
  hm: string;
  dateLocal: string;
  estimated: boolean;
  aircraft: string;
  section: string;
  airborne: boolean;
};

export function canonicalIdent(raw: string): string {
  const ident = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (ident.startsWith("SWU") && /^\d/.test(ident.slice(3))) {
    return `BQ${ident.slice(3)}`;
  }
  if (ident.startsWith("TGZ") && /^\d/.test(ident.slice(3))) {
    return `A9${ident.slice(3)}`;
  }
  return ident;
}

/** How far from scheduled/actual time a live ATZ callsign may still match a movement. */
export const ATZ_MATCH_MS = 2 * 60 * 60_000;

/**
 * Return the matching ADS-B track when a track's callsign matches this movement
 * (SWU↔BQ etc.) and the movement time is within ±2 h of now.
 */
export function matchMovementTrack<T extends { callsign: string }>(
  movement: { flightNumber: string; atIso?: string; at?: Date },
  tracks: T[],
  now: Date = new Date(),
  windowMs: number = ATZ_MATCH_MS,
): T | null {
  const ident = canonicalIdent(movement.flightNumber);
  if (!ident || tracks.length === 0) return null;
  const matched = tracks.find((t) => canonicalIdent(t.callsign) === ident);
  if (!matched) return null;
  const atMs =
    movement.at?.getTime() ??
    (movement.atIso != null ? Date.parse(movement.atIso) : NaN);
  if (!Number.isFinite(atMs)) return matched;
  return Math.abs(now.getTime() - atMs) <= windowMs ? matched : null;
}

/**
 * True when an ADS-B track's callsign matches this movement (SWU↔BQ etc.)
 * and the movement time is within ±2 h of now — so morning ARR does not light
 * up an evening DEP with the same commercial number.
 */
export function isMovementInAtz(
  movement: { flightNumber: string; atIso?: string; at?: Date },
  tracks: { callsign: string }[],
  now: Date = new Date(),
  windowMs: number = ATZ_MATCH_MS,
): boolean {
  return matchMovementTrack(movement, tracks, now, windowMs) !== null;
}

export function displayIdent(raw: string): string {
  return canonicalIdent(raw);
}

export function operatorFor(ident: string): string | undefined {
  const up = ident.toUpperCase();
  for (const [prefix, name] of OPERATORS) {
    if (up.startsWith(prefix) && /[0-9]/.test(up.slice(prefix.length, prefix.length + 1))) {
      return name;
    }
  }
  return undefined;
}

function splitRow(line: string): string[] {
  const parts = line.split("|").map((cell) => cell.trim());
  if (parts[0] === "") parts.shift();
  if (parts.at(-1) === "") parts.pop();
  return parts;
}

function stripMd(value: string): string {
  return value
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[_*`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function absFaUrl(href: string): string {
  if (/^https?:\/\//i.test(href)) return href;
  if (href.startsWith("//")) return `https:${href}`;
  if (href.startsWith("/")) return `${FA_ORIGIN}${href}`;
  return `${FA_ORIGIN}/${href}`;
}

function stripHtmlTags(value: string): string {
  return value.replace(/<[^>]+>/g, "");
}

/** Convert one table-cell's inner HTML into a markdown cell the pipe parser understands. */
function tdInnerToMarkdown(inner: string): string {
  let s = inner;
  s = s.replace(/<i>([\s\S]*?)<\/i>/gi, (_, body: string) => {
    const converted = tdInnerToMarkdown(body);
    return `_${converted}_`;
  });
  s = s.replace(
    /<a\s+[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi,
    (_, href: string, text: string) => {
      const label = decodeHtmlEntities(stripHtmlTags(text)).replace(/\s+/g, " ").trim();
      return `[${label}](${absFaUrl(href)})`;
    },
  );
  s = stripHtmlTags(s);
  return decodeHtmlEntities(s).replace(/\s+/g, " ").trim();
}

/**
 * FlightAware airport boards are server-rendered HTML tables.
 * Convert them to the markdown pipe tables parseFlightAwareMarkdown already handles.
 */
export function flightAwareHtmlToMarkdown(html: string): string {
  const blocks: string[] = [];
  const tableRe =
    /<table\b[^>]*\bdata-type="(arrivals|departures|enroute|scheduled)"[^>]*>([\s\S]*?)<\/table>/gi;
  for (const match of html.matchAll(tableRe)) {
    const kind = match[1]?.toLowerCase() ?? "";
    const title = BOARD_TITLE[kind];
    if (!title) continue;
    const body = match[2] ?? "";
    const rows: string[] = [`| ## ${title} |`, `| --- |`];
    for (const tr of body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
      const rowHtml = tr[1] ?? "";
      if (/secondaryHeader|mainHeader/i.test(tr[0])) continue;
      const cells = [...rowHtml.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(
        (c) => tdInnerToMarkdown(c[1] ?? ""),
      );
      if (cells.length < 4) continue;
      if (/^ident$/i.test(cells[0] ?? "")) continue;
      rows.push(`| ${cells.join(" | ")} |`);
    }
    if (rows.length > 2) blocks.push(rows.join("\n"));
  }
  return blocks.join("\n\n");
}

/** Accept either jina-style markdown or raw FlightAware HTML. */
export function parseFlightAwarePage(body: string, now = new Date()): Movement[] {
  const looksHtml =
    /<table\b[^>]*\bdata-type="(arrivals|departures|enroute|scheduled)"/i.test(body) ||
    /class="[^"]*airportBoard/i.test(body);
  const markdown = looksHtml ? flightAwareHtmlToMarkdown(body) : body;
  return parseFlightAwareMarkdown(markdown, now);
}

function parseIdent(cell: string): { ident: string; href: string } | null {
  const link = cell.match(/\[([^\]]+)\]\(([^)]+)\)/);
  const raw = (link?.[1] ?? stripMd(cell)).split("/")[0]?.trim() ?? "";
  const ident = raw.replace(/\s+/g, "").toUpperCase();
  if (!ident || ident === "IDENT" || ident.length < 3) return null;
  return { ident, href: link?.[2] ?? "" };
}

function parseType(cell: string): string {
  const link = cell.match(/\/aircrafttype\/([A-Z0-9]+)/i);
  if (link) return link[1].toUpperCase();
  const text = stripMd(cell).split(/\s+/)[0] ?? "";
  return /^[A-Z0-9]{2,4}$/.test(text) ? text : "";
}

function parseAirportCell(cell: string): AirportCell {
  const icaoFromUrl = cell.match(/\/airport\/([A-Z]{4})/i)?.[1]?.toUpperCase() ?? "";
  const codes = cell.match(
    /\(\[([A-Z]{3,4})(?:\s*\/\s*([A-Z]{4}))?\]/i,
  );
  let iata = "";
  let icao = icaoFromUrl;
  if (codes) {
    const first = codes[1].toUpperCase();
    const second = codes[2]?.toUpperCase();
    if (first.length === 4) icao = icao || first;
    if (first.length === 3) iata = first;
    if (second) icao = icao || second;
  }
  const city = stripMd(cell)
    .replace(/\(([A-Z]{3,4})(?:\s*\/\s*[A-Z]{4})?\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return { city, icao, iata };
}

function historyDate(href: string): string | null {
  const m = href.match(/\/history\/(\d{8})\//);
  if (!m) return null;
  const raw = m[1];
  return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
}

/** Filed departure instant from a FlightAware history URL (…/20260905/1235Z/…). */
function filedDeparture(href: string): number | null {
  const m = href.match(/\/history\/(\d{4})(\d{2})(\d{2})\/(\d{2})(\d{2})Z/);
  if (!m) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
}

export function parseFaClock(raw: string): ParsedClock | null {
  const estimated = /_/.test(raw) || raw.includes("([?]");
  const cleaned = stripMd(raw).replace(/\(\[.*?\]\([^)]*\)\)/g, "").trim();
  if (!cleaned) return null;
  const m = cleaned.match(
    /(?:(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+)?(\d{1,2}):(\d{2})\s*([ap]m?)?(?:\s+([A-Z]{2,4}|[+\-]\d{2}))?/i,
  );
  if (!m) return null;
  let hour = Number(m[2]);
  const minute = Number(m[3]);
  const ampm = m[4]?.toLowerCase();
  if (ampm) {
    const pm = ampm.startsWith("p");
    if (hour === 12) hour = pm ? 12 : 0;
    else if (pm) hour += 12;
  }
  if (hour > 23 || minute > 59) return null;
  return {
    hm: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
    estimated,
    weekday: m[1] ? m[1].slice(0, 3) : null,
  };
}

function alignToWeekday(dateLocal: string, weekday: string): string {
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const want = names.findIndex(
    (n) => n.toLowerCase() === weekday.slice(0, 3).toLowerCase(),
  );
  if (want < 0) return dateLocal;
  const currentIso = isoWeekday(dateLocal);
  const currentJs = currentIso === 7 ? 0 : currentIso;
  let delta = want - currentJs;
  if (delta < -3) delta += 7;
  if (delta > 3) delta -= 7;
  return delta === 0 ? dateLocal : addLocalDays(dateLocal, delta);
}

function lipbDate(
  hist: string | null,
  clock: ParsedClock,
  direction: MovementDirection,
): string {
  const dateLocal = hist ?? formatLocalDate(new Date());
  if (clock.weekday) {
    return alignToWeekday(dateLocal, clock.weekday);
  }
  const hour = Number(clock.hm.slice(0, 2));
  if (direction === "arrival" && hour < 5) {
    return addLocalDays(dateLocal, 1);
  }
  return dateLocal;
}

function otherCode(other: AirportCell): string {
  if (other.iata) return other.iata;
  if (other.icao && other.icao !== "LIPB") return other.icao;
  return other.icao || "ZZZZ";
}

function isLocalCircuit(other: AirportCell): boolean {
  return other.icao === "LIPB" || other.iata === "BZO" || /bolzano dolomiti/i.test(other.city);
}

function isNearBolzano(other: AirportCell): boolean {
  return /near bolzano/i.test(other.city);
}

function keepRaw(row: RawOps): boolean {
  if (SKIP_CALLSIGN.test(row.ident)) return false;
  if (isLocalCircuit(row.other)) return false;
  if (isNearBolzano(row.other)) return false;
  const hasAirport = Boolean(row.other.icao || row.other.iata);
  const nearSomewhere = /^near /i.test(row.other.city);
  if (!hasAirport && !row.other.city) return false;
  if (REGISTRATION.test(row.ident) && !IFR_TYPES.has(row.aircraft) && !hasAirport) {
    return false;
  }
  if (nearSomewhere && !IFR_TYPES.has(row.aircraft) && !AIRLINE_IDENT.test(row.ident)) {
    return false;
  }
  if (hasAirport || IFR_TYPES.has(row.aircraft) || AIRLINE_IDENT.test(row.ident)) {
    return true;
  }
  return false;
}

function statusFor(
  section: string,
  estimated: boolean,
  dateLocal: string,
  now = new Date(),
): MovementStatus {
  const today = formatLocalDate(now);
  if (dateLocal > today) return estimated ? "estimated" : "scheduled";
  if (section === "scheduled") return "scheduled";
  if (section === "enroute") return estimated ? "estimated" : "enroute";
  if (estimated) return "estimated";
  return section === "arrival" ? "arrived" : "departed";
}

function sectionOf(title: string): { direction: MovementDirection; kind: string } | null {
  const t = title.toLowerCase();
  if (t.includes("scheduled departure")) return { direction: "departure", kind: "scheduled" };
  if (t.includes("en route") || t.includes("scheduled to")) {
    return { direction: "arrival", kind: "enroute" };
  }
  if (t.includes("arrival")) return { direction: "arrival", kind: "arrival" };
  if (t.includes("departure")) return { direction: "departure", kind: "departure" };
  return null;
}

function pickClock(
  direction: MovementDirection,
  depart: ParsedClock | null,
  arrive: ParsedClock | null,
): ParsedClock | null {
  if (direction === "arrival") return arrive ?? depart;
  return depart ?? arrive;
}

function parseTableSection(block: string, title: string, now: Date): RawOps[] {
  const section = sectionOf(title);
  if (!section) return [];
  const out: RawOps[] = [];
  for (const line of block.split("\n")) {
    if (!line.includes("|")) continue;
    const cells = splitRow(line);
    if (cells.length < 4) continue;
    const identCell = parseIdent(cells[0] ?? "");
    if (!identCell) continue;
    const aircraft = parseType(cells[1] ?? "");
    const other = parseAirportCell(cells[2] ?? "");
    const parsedTimes = cells
      .slice(3)
      .map(parseFaClock)
      .filter((c): c is ParsedClock => c != null);
    const depart = cells[3] ? parseFaClock(cells[3]) : null;
    const arrive =
      cells.length >= 6
        ? parseFaClock(cells[5] ?? "")
        : (parsedTimes.at(-1) ?? null);
    const clock = pickClock(section.direction, depart, arrive);
    if (!clock) continue;
    const dateLocal = lipbDate(historyDate(identCell.href), clock, section.direction);
    // A firm (non-italic) origin time on an inbound row means it has taken off.
    const filed = filedDeparture(identCell.href);
    const airborne =
      section.kind === "enroute" &&
      depart != null &&
      !depart.estimated &&
      !depart.weekday &&
      filed != null &&
      filed <= now.getTime();
    out.push({
      ident: identCell.ident,
      display: displayIdent(identCell.ident),
      direction: section.direction,
      other,
      hm: clock.hm,
      dateLocal,
      estimated: clock.estimated,
      aircraft,
      section: section.kind,
      airborne,
    });
  }
  return out;
}

export function parseFlightAwareMarkdown(
  markdown: string,
  now = new Date(),
): Movement[] {
  const markers = [
    ...markdown.matchAll(
      /##\s+(Arrivals|Departures|En Route\/Scheduled to BZO|En Route[^|\n]*|Scheduled Departures)/gi,
    ),
  ];
  const raw: RawOps[] = [];
  for (let i = 0; i < markers.length; i++) {
    const title = markers[i][1] ?? "";
    const start = markers[i].index ?? 0;
    const end = markers[i + 1]?.index ?? markdown.length;
    raw.push(...parseTableSection(markdown.slice(start, end), title, now));
  }
  const seen = new Map<string, RawOps>();
  const rank = (row: RawOps) => {
    if (row.section === "arrival" || row.section === "departure") {
      return row.estimated ? 2 : 3;
    }
    return row.estimated ? 0 : 1;
  };
  for (const row of raw) {
    if (!keepRaw(row)) continue;
    const key = `${row.dateLocal}|${row.direction}|${canonicalIdent(row.ident)}`;
    const prev = seen.get(key);
    if (!prev || rank(row) > rank(prev)) seen.set(key, row);
  }
  return [...seen.values()]
    .map((row) => {
      const at = fromZonedLocal(row.dateLocal, row.hm);
      return {
        id: `ops-${canonicalIdent(row.ident)}-${row.direction}-${row.dateLocal}`,
        flightNumber: row.display,
        direction: row.direction,
        otherAirport: otherCode(row.other),
        otherCity:
          CITY_ALIAS[otherCode(row.other)] ??
          (row.other.city || otherCode(row.other)),
        at,
        dateLocal: row.dateLocal,
        operator: operatorFor(row.ident),
        aircraft: row.aircraft || undefined,
        source: "ops" as const,
        status: statusFor(row.section, row.estimated, row.dateLocal, now),
        ...(row.section === "arrival" || row.section === "departure"
          ? { completed: true }
          : {}),
        ...(row.airborne ? { airborne: true } : {}),
      } satisfies Movement;
    })
    .sort((a, b) => a.at.getTime() - b.at.getTime());
}

export function sameAirport(a: string, b: string): boolean {
  const x = a.toUpperCase();
  const y = b.toUpperCase();
  if (x === y) return true;
  if (x.slice(-3) === y || y.slice(-3) === x) return true;
  return false;
}

export function mergeMovements(
  timetable: Movement[],
  ops: Movement[],
): Movement[] {
  const used = new Set<string>();
  const merged: Movement[] = timetable.map((m) => ({
    ...m,
    source: m.source ?? (m.id.startsWith("extra-") ? "extra" : "timetable"),
    scheduledAt: m.scheduledAt ?? m.at,
  }));

  const take = (opsM: Movement, sched: Movement | undefined) => {
    if (!sched) {
      merged.push(opsM);
      return;
    }
    used.add(sched.id);
    const idx = merged.findIndex((m) => m.id === sched.id);
    const next: Movement = {
      ...sched,
      ...opsM,
      id: sched.id,
      flightNumber: opsM.flightNumber || sched.flightNumber,
      otherAirport: opsM.otherAirport || sched.otherAirport,
      // FlightAware names the airport ("Kastrup"); keep the timetable's city
      // unless the flight really goes somewhere else.
      otherCity: sameAirport(opsM.otherAirport, sched.otherAirport)
        ? sched.otherCity || opsM.otherCity
        : opsM.otherCity || sched.otherCity,
      at: opsM.at,
      scheduledAt: sched.scheduledAt ?? sched.at,
      source: "ops",
      note: sched.note,
    };
    if (idx >= 0) merged[idx] = next;
    else merged.push(next);
  };

  const nearest = (
    opsM: Movement,
    limitMs: number,
    same: (t: Movement) => boolean,
  ): Movement | undefined => {
    let best: Movement | undefined;
    let bestGap = limitMs;
    for (const t of merged) {
      if (used.has(t.id) || t.source === "ops") continue;
      if (t.dateLocal !== opsM.dateLocal || t.direction !== opsM.direction) continue;
      const gap = Math.abs(t.at.getTime() - opsM.at.getTime());
      if (gap < bestGap && same(t)) {
        best = t;
        bestGap = gap;
      }
    }
    return best;
  };

  // Flight numbers first for every row, so a looser airport match can never
  // claim a slot that belongs to a delayed flight with the right number.
  const unmatched: Movement[] = [];
  for (const opsM of ops) {
    const ident = canonicalIdent(opsM.flightNumber);
    const match = nearest(
      opsM,
      MATCH_MS,
      (t) => canonicalIdent(t.flightNumber) === ident,
    );
    if (match) take(opsM, match);
    else unmatched.push(opsM);
  }
  for (const opsM of unmatched) {
    take(
      opsM,
      nearest(opsM, AIRPORT_MATCH_MS, (t) =>
        sameAirport(t.otherAirport, opsM.otherAirport),
      ),
    );
  }

  return merged.sort((a, b) => a.at.getTime() - b.at.getTime());
}

export async function fetchLiveOps(now = new Date()): Promise<OpsBundle> {
  return opsCache.getOrFetch("ops", CACHE_MS, async () => {
    const prior = opsCache.peek("ops")?.value;
    try {
      const res = await fetch(FA_PAGE, {
        headers: {
          Accept: "text/html, text/plain, text/markdown, */*",
          "User-Agent":
            "lipb-vfr-windows/0.1 (hangar board; +https://flightaware.com)",
        },
        cache: "no-store",
        signal: AbortSignal.timeout(FETCH_MS),
      });
      if (!res.ok) {
        const hasPrior = Boolean(prior && prior.movements.length > 0);
        return {
          movements: prior?.movements ?? [],
          source: prior?.source ?? "none",
          fetchedAt: hasPrior ? prior!.fetchedAt : now.toISOString(),
          stale: hasPrior || undefined,
          error: `FlightAware HTTP ${res.status}`,
        };
      }
      const body = await res.text();
      const movements = parseFlightAwarePage(body, now);
      if (movements.length === 0) {
        const hasPrior = Boolean(prior && prior.movements.length > 0);
        return {
          movements: prior?.movements ?? [],
          source: hasPrior ? prior!.source : "none",
          fetchedAt: hasPrior ? prior!.fetchedAt : now.toISOString(),
          stale: hasPrior || undefined,
          error: "FlightAware page had no usable LIPB rows",
        };
      }
      return {
        movements,
        source: "flightaware",
        fetchedAt: now.toISOString(),
      };
    } catch (e) {
      const hasPrior = Boolean(prior && prior.movements.length > 0);
      return {
        movements: prior?.movements ?? [],
        source: prior?.source ?? "none",
        fetchedAt: hasPrior ? prior!.fetchedAt : now.toISOString(),
        stale: hasPrior || undefined,
        error: e instanceof Error ? e.message : "FlightAware unavailable",
      };
    }
  });
}
