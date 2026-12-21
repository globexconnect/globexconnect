// Festival themes for every page: the main site, the login pages and the
// three portals. From seven days before a festival until the day itself the
// page gets that festival's colours. The first page opened in a visit also
// puts on a 30-second show with a greeting: Santa's sleigh for Christmas,
// crackers for Diwali, a mango-leaf toran for Ugadi and so on
// (festival-effects.js).
//
// Where the dates come from:
//   * Christmas, New Year, Halloween, Republic Day and Independence Day fall
//     on the same date every year.
//   * Diwali, Holi, Eid and the other moving festivals come from Google's
//     "Holidays in India" calendar. The dates up to 2031 are kept in
//     festival-dates.js (tools/update-festival-dates.py refreshes them).
//   * If FESTIVAL_API_KEY below is filled in with a Google Calendar API key,
//     the page asks that calendar directly once a week instead, so nothing
//     ever needs refreshing by hand.
//
// To see a theme on any day, add ?festival=christmas (or diwali, newyear,
// halloween, ugadi, holi, pongal, eid, dussehra, ganesh, onam, independence,
// republic) to the address: the show then plays every time. ?festival=off shows the page without one.
import { FESTIVAL_DATES } from "./festival-dates.js";

/** A Google Calendar API key limited to this website's address, or "" to use the dates kept with the site. */
const FESTIVAL_API_KEY = "";
const CALENDAR = "en.indian#holiday@group.v.calendar.google.com";
const DAYS_BEFORE = 7;
const CACHE_KEY = "globeexpress-festival-dates";
const SHOW_MS = 30000; // how long the animation and greeting stay

// `date` is MM-DD for a fixed festival. `match` finds a moving one in the calendar.
// `colors` are the two theme colours. The animation is in festival-effects.js.
const FESTIVALS = {
  newyear: { name: "New Year", greeting: (year) => `Happy New Year ${year}`, date: "01-01", colors: ["#f5c542", "#7c5cff"] },
  pongal: { name: "Pongal", greeting: () => "Happy Pongal", match: /^Pongal/, colors: ["#f2a900", "#3f9b4b"] },
  republic: { name: "Republic Day", greeting: () => "Happy Republic Day", date: "01-26", colors: ["#ff9933", "#138808"] },
  holi: { name: "Holi", greeting: () => "Happy Holi", match: /^Holi$/, colors: ["#ff3d8b", "#19b5fe"] },
  eid: { name: "Eid", greeting: () => "Eid Mubarak", match: /^Ramzan Id/, colors: ["#1f9d6b", "#e8c66a"] },
  ugadi: { name: "Ugadi", greeting: () => "Happy Ugadi", match: /^Ugadi/, colors: ["#3f9b4b", "#f2b705"] },
  independence: { name: "Independence Day", greeting: () => "Happy Independence Day", date: "08-15", colors: ["#ff9933", "#138808"] },
  onam: { name: "Onam", greeting: () => "Happy Onam", match: /^Onam/, colors: ["#f2b705", "#d9480f"] },
  ganesh: { name: "Ganesh Chaturthi", greeting: () => "Happy Ganesh Chaturthi", match: /^Ganesh Chaturthi/, colors: ["#e8590c", "#f2b705"] },
  dussehra: { name: "Dussehra", greeting: () => "Happy Dussehra", match: /^Dussehra/, colors: ["#e8590c", "#c2255c"] },
  halloween: { name: "Halloween", greeting: () => "Happy Halloween", date: "10-31", colors: ["#ff7518", "#7b2cbf"] },
  diwali: { name: "Diwali", greeting: () => "Happy Diwali", match: /^Diwali/, colors: ["#ffb300", "#e0218a"] },
  christmas: { name: "Christmas", greeting: () => "Merry Christmas", date: "12-25", colors: ["#d62839", "#1f8a4c"] },
};

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** Dates of the moving festivals from the Google calendar, kept for a week. Null when there is no key or the call fails. */
async function liveDates(today) {
  if (!FESTIVAL_API_KEY) return null;
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY));
    if (cached && Date.now() - cached.at < 7 * 864e5) return cached.dates;
  } catch {
    /* no usable cache: ask again */
  }
  try {
    const from = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    const to = new Date(today.getFullYear() + 1, today.getMonth(), today.getDate());
    const query = new URLSearchParams({ key: FESTIVAL_API_KEY, timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: "true", maxResults: "250", fields: "items(summary,start/date)" });
    const reply = await fetch(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(CALENDAR)}/events?${query}`);
    if (!reply.ok) return null;
    const dates = {};
    for (const event of (await reply.json()).items ?? []) {
      for (const [id, f] of Object.entries(FESTIVALS)) {
        if (f.match?.test(event.summary ?? "") && event.start?.date) (dates[id] ??= []).push(event.start.date);
      }
    }
    localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), dates }));
    return dates;
  } catch {
    return null;
  }
}

/** The festival to show today: { id, days } for the nearest one within the next week, or null. */
async function current(today) {
  const live = await liveDates(today);
  let best = null;
  for (const [id, f] of Object.entries(FESTIVALS)) {
    const dates = f.date
      ? [today.getFullYear(), today.getFullYear() + 1].map((year) => `${year}-${f.date}`)
      : live?.[id]?.length ? live[id] : FESTIVAL_DATES[id] ?? [];
    for (const date of dates) {
      const [y, m, d] = date.split("-").map(Number);
      const days = Math.round((new Date(y, m - 1, d) - today) / 864e5);
      if (days >= 0 && days <= DAYS_BEFORE && (!best || days < best.days)) best = { id, days, year: y };
    }
  }
  return best;
}

function show({ id, days, year }, always) {
  const f = FESTIVALS[id];
  const root = document.documentElement;
  root.dataset.festival = id;
  root.style.setProperty("--fest-a", f.colors[0]);
  root.style.setProperty("--fest-b", f.colors[1]);

  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = new URL("../css/festival.css?v=20261217", import.meta.url).href;
  document.head.append(css);

  // A ribbon across the top. The main page already has its scroll bar there, which takes the colours instead.
  if (!document.getElementById("scroll-bar")) {
    const line = document.createElement("div");
    line.className = "fest-line";
    line.setAttribute("aria-hidden", "true");
    document.body.append(line);
  }

  // The show: the greeting and the festival's animation, for 30 seconds, once
  // per visit (every time when the theme is asked for in the address). People
  // who ask for less motion get the greeting without the animation.
  const playedKey = `festival-played-${id}`;
  if (!always && sessionStorage.getItem(playedKey)) return;
  sessionStorage.setItem(playedKey, "1");

  const note = document.createElement("aside");
  note.className = "fest-note";
  note.setAttribute("aria-label", `${f.name} greeting`);
  const text = document.createElement("div");
  const title = document.createElement("b");
  title.textContent = f.greeting(year);
  const sub = document.createElement("span");
  const when = days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
  sub.textContent = `${f.name} is ${when}. Warm wishes from all of us at GlobeExpress.`;
  text.append(title, sub);
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "×";
  close.setAttribute("aria-label", "Close greeting and stop the animation");
  note.append(text, close);
  document.body.append(note);

  let stopShow = () => {};
  if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    import("./festival-effects.js").then(({ play }) => (stopShow = play(id, f))).catch(() => {});
  }
  let over = false;
  const end = () => {
    if (over) return;
    over = true;
    stopShow();
    note.classList.add("is-ending");
    setTimeout(() => note.remove(), 600);
  };
  close.addEventListener("click", end);
  setTimeout(end, SHOW_MS);
}

const today = startOfDay(new Date());
const forced = new URLSearchParams(location.search).get("festival");
if (forced !== "off") {
  const pick = FESTIVALS[forced] ? { id: forced, days: 0, year: today.getFullYear() + (forced === "newyear" ? 1 : 0) } : await current(today);
  if (pick) show(pick, Boolean(FESTIVALS[forced]));
}
