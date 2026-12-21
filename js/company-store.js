// Storage for the company portal.
//
// Two backends behind the same functions:
//   * Supabase, for the company portal once js/supabase-config.js is filled in.
//     Rows are read into memory when a page opens (db.ready()) and every change
//     is written to Supabase first, then to that copy. Writes return promises.
//   * This browser's localStorage. Used before Supabase is set up, and by the
//     customer and truck-captain portals. It starts empty, holds only what is
//     added, and stays in this browser across tabs and restarts until it is
//     cleared. Writes are immediate (callers may still await them).
//
// The Supabase calls are commented out for now (see supabase-client.js), so
// only the browser backend runs.
import { TABLES, ROLES, FINANCE_PAGES, TICKET_CATEGORIES, TICKET_DONE, SAMPLE_USERS } from "./company-schema.js";
import { ONLINE } from "./supabase-client.js";
// import { ONLINE, client, run, allRows } from "./supabase-client.js";

export { ONLINE };

// One shared record set for the company, customer and trucker portals.
const KEY = "globeexpress-data-v3";

// Earlier versions kept sample rows under these keys. Remove whatever they left behind.
for (const old of ["globeexpress-data-v2", "globeexpress-finance-v1"]) {
  localStorage.removeItem(old);
  sessionStorage.removeItem(old);
}

function load() {
  try {
    const state = JSON.parse(localStorage.getItem(KEY));
    if (state?.data) {
      // A table added to the portal later has no list in an older record set yet.
      for (const name of Object.keys(TABLES)) state.data[name] ??= [];
      return state;
    }
  } catch {
    /* fall through to an empty record set */
  }
  const data = {};
  const seq = {};
  for (const name of Object.keys(TABLES)) {
    data[name] = [];
    seq[name] = 0;
  }
  return { session: null, data, seq };
}
const save = (state) => localStorage.setItem(KEY, JSON.stringify(state));

// ------------------------------------------------------------ Supabase copy

/** Rows loaded from Supabase, by table, and the signed-in app_user. */
const remote = { data: null, user: null, loading: null };

// Date-times are shown and edited as local "YYYY-MM-DDTHH:mm"; Supabase keeps them with a time zone.
const DATETIME = Object.fromEntries(Object.entries(TABLES).map(([t, def]) => [t, def.columns.filter((c) => c.type === "datetime").map((c) => c.name)]));
function toLocalTime(value) {
  if (!value) return value ?? null;
  const d = new Date(value);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}
const fromDb = (table, row) => {
  const out = { ...row };
  for (const c of DATETIME[table] ?? []) if (c in out) out[c] = toLocalTime(out[c]);
  return out;
};
const toDb = (table, values) => {
  const out = { ...values };
  delete out[TABLES[table].pk];
  for (const c of DATETIME[table] ?? []) if (out[c]) out[c] = new Date(out[c]).toISOString();
  return out;
};

// API call switched off: the site keeps its data in this browser (localStorage).
// async function loadRemote() {
//   const sb = await client();
//   const { data } = await sb.auth.getSession();
//   const email = data.session?.user?.email?.toLowerCase();
//   if (!email) {
//     remote.data = null;
//     remote.user = null;
//     return;
//   }
//   const names = Object.keys(TABLES);
//   const rows = await Promise.all(names.map((t) => allRows(() => sb.from(t).select("*").order(TABLES[t].pk))));
//   remote.data = Object.fromEntries(names.map((t, i) => [t, rows[i].map((r) => fromDb(t, r))]));
//   remote.user = remote.data.app_user.find((u) => u.email?.toLowerCase() === email && u.is_active) ?? null;
// }

/** Runs f on a value, or after it when it is a promise. Keeps the browser backend synchronous. */
const then = (value, f) => (value && typeof value.then === "function" ? value.then(f) : f(value));

export const session = {
  /** The signed-in user's row, or null. Signing in again is needed if the user was removed or switched off. */
  get() {
    if (ONLINE) return remote.user;
    const state = load();
    if (!state.session) return null;
    const user = state.data.app_user.find((u) => u.user_id === state.session.user_id);
    return user?.is_active ? user : null;
  },
  /**
   * Signs in the active user with this email. With Supabase the password is
   * checked by Supabase Auth. In the browser there is no password check:
   * the password is validated for format on the login page and never stored.
   * While there are no users yet, the first email to sign in becomes the admin.
   */
  signIn(email, password) {
    // if (ONLINE) return signInRemote(email, password);
    const state = load();
    if (state.data.app_user.length === 0) {
      const id = (state.seq.app_user = (state.seq.app_user ?? 0) + 1);
      state.data.app_user.push({ user_id: id, full_name: "Admin", username: email.split("@")[0], email, mobile_number: null, employee_id: null, default_branch_id: null, role: "ADMIN", pages: [], is_active: true });
    }
    const user = state.data.app_user.find((u) => u.email === email);
    if (!user) throw new Error("No user has this email. Ask an admin to add you.");
    if (!user.is_active) throw new Error("This user has been switched off. Ask an admin.");
    state.session = { user_id: user.user_id };
    save(state);
    return user;
  },
  signOut() {
    // if (ONLINE) {
    //   remote.user = remote.data = null;
    //   return client().then((sb) => sb.auth.signOut());
    // }
    const state = load();
    state.session = null;
    save(state);
  },
};

// API call switched off: the site keeps its data in this browser (localStorage).
// async function signInRemote(email, password) {
//   const sb = await client();
//   const { error } = await sb.auth.signInWithPassword({ email, password });
//   if (error) throw new Error(error.status === 400 ? "The email or password is wrong." : error.message);
//   // The Supabase Auth account must also be an active user on the Users page.
//   const user = (await run(sb.from("app_user").select("*").ilike("email", email).limit(1)))[0];
//   if (!user?.is_active) {
//     await sb.auth.signOut();
//     throw new Error(user ? "This user has been switched off. Ask an admin." : "No user has this email. Ask an admin to add you.");
//   }
//   return user;
// }

/**
 * Adds the sample users (one per role) that are not there yet and returns the
 * ones that can sign in. Browser storage only: with Supabase it returns none.
 */
export function sampleUsers() {
  if (ONLINE) return [];
  for (const u of SAMPLE_USERS) {
    const users = db.rows("app_user");
    if (users.some((x) => x.email === u.email)) continue;
    // Someone who signed in earlier may already hold this username: the sample then gets another.
    const username = users.some((x) => x.username === u.username) ? `${u.username}.sample` : u.username;
    db.insert("app_user", { ...u, username, mobile_number: null, employee_id: null, default_branch_id: null, pages: ROLES[u.role].pages === "*" ? [] : [...ROLES[u.role].pages], is_active: true });
  }
  return SAMPLE_USERS.filter((u) => db.rows("app_user").some((x) => x.email === u.email && x.role === u.role && x.is_active));
}

/** Table names a user may open. */
export function pagesFor(user) {
  if (!user) return [];
  if (user.role === "ADMIN") return [...Object.keys(TABLES), ...Object.keys(FINANCE_PAGES)];
  return (user.pages ?? []).filter((name) => FINANCE_PAGES[name] || (TABLES[name] && !TABLES[name].adminOnly));
}
/** The rows of a table that a user's role is limited to (all rows for most roles). */
export function visibleRows(user, table) {
  const scope = ROLES[user?.role]?.scope?.[table];
  const rows = db.rows(table);
  return scope ? rows.filter(scope) : rows;
}

export const db = {
  /** Loads the rows from Supabase (company portal) once per page. Nothing to do in the browser. */
  ready() {
    return Promise.resolve();
    // if (!ONLINE) return Promise.resolve();
    // return (remote.loading ??= loadRemote());
  },
  rows: (table) => (ONLINE ? remote.data?.[table] : load().data[table]) ?? [],
  get: (table, id) => db.rows(table).find((r) => r[TABLES[table].pk] === id) ?? null,
  /** Adds a row and returns its id (a promise with Supabase). */
  insert(table, values) {
    // if (ONLINE) {
    //   return client()
    //     .then((sb) => run(sb.from(table).insert(toDb(table, values)).select().single()))
    //     .then((row) => {
    //       const saved = fromDb(table, row);
    //       remote.data[table].push(saved);
    //       return saved[TABLES[table].pk];
    //     });
    // }
    const state = load();
    const id = (state.seq[table] = (state.seq[table] ?? 0) + 1);
    state.data[table].push({ [TABLES[table].pk]: id, ...values });
    save(state);
    return id;
  },
  update(table, id, values) {
    // if (ONLINE) {
    //   const pk = TABLES[table].pk;
    //   return client()
    //     .then((sb) => run(sb.from(table).update(toDb(table, values)).eq(pk, id).select().single()))
    //     .then((row) => {
    //       const list = remote.data[table];
    //       const i = list.findIndex((r) => r[pk] === id);
    //       if (i >= 0) list[i] = fromDb(table, row);
    //     });
    // }
    const state = load();
    const row = state.data[table].find((r) => r[TABLES[table].pk] === id);
    if (!row) throw new Error("That record no longer exists.");
    Object.assign(row, values);
    save(state);
  },
  /** Rows in other tables that point at this one, split by whether they go with it. */
  references(table, id) {
    const blocking = [];
    const cascading = [];
    for (const [name, def] of Object.entries(TABLES)) {
      for (const col of def.columns) {
        if (col.ref !== table) continue;
        const count = db.rows(name).filter((r) => r[col.name] === id).length;
        if (count) (col.cascade ? cascading : blocking).push({ table: name, column: col.name, count });
      }
    }
    return { blocking, cascading };
  },
  /** Deletes a row and the child rows that the schema says go with it. */
  remove(table, id) {
    const { blocking, cascading } = db.references(table, id);
    if (blocking.length) throw new Error("This record is still in use.");
    // if (ONLINE) return removeRemote(table, id, cascading);
    for (const child of cascading) {
      for (const row of db.rows(child.table).filter((r) => r[child.column] === id)) {
        db.remove(child.table, row[TABLES[child.table].pk]);
      }
    }
    const state = load();
    state.data[table] = state.data[table].filter((r) => r[TABLES[table].pk] !== id);
    save(state);
  },
  /** Clears everything kept in this browser, for all three portals. Everyone is signed out. */
  reset() {
    for (const key of Object.keys(localStorage)) if (key.startsWith("globeexpress-")) localStorage.removeItem(key);
  },
};

// API call switched off: the site keeps its data in this browser (localStorage).
// async function removeRemote(table, id, cascading) {
//   for (const child of cascading) {
//     for (const row of db.rows(child.table).filter((r) => r[child.column] === id)) {
//       await db.remove(child.table, row[TABLES[child.table].pk]);
//     }
//   }
//   const pk = TABLES[table].pk;
//   const sb = await client();
//   const gone = await run(sb.from(table).delete().eq(pk, id).select(pk));
//   if (!gone.length) throw new Error("This record could not be deleted. You may not have permission.");
//   remote.data[table] = remote.data[table].filter((r) => r[pk] !== id);
// }

/** YYYY-MM-DD for today plus `days`, in local time. */
/** '2026-27' for a YYYY-MM-DD date. The financial year starts in April. */
export function fyName(date) {
  const [y, m] = date.split("-").map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String(start + 1).slice(2)}`;
}
/** The financial year chosen on the Company page, else the one today falls in. */
export function activeFy() {
  const set = db.rows("company")[0]?.current_fy ?? localStorage.getItem(FY_KEY);
  return /^\d{4}-\d{2}$/.test(set ?? "") ? set : fyName(dayOffset(0));
}
// Used only until the company details are saved; after that the year lives on the company record.
const FY_KEY = "globeexpress-fy";
/** Changes the financial year in use (from the header or the Company page). */
export async function setActiveFy(fy) {
  const company = db.rows("company")[0];
  if (company) await db.update("company", company.company_id, { current_fy: fy });
  else localStorage.setItem(FY_KEY, fy);
}
/** First and last day of a financial year such as '2026-27'. */
export function fyRange(fy = activeFy()) {
  const y = Number(fy.slice(0, 4));
  return { from: `${y}-04-01`, to: `${y + 1}-03-31` };
}
/** The day screens start from: today in the current year, else the end (or start) of the chosen year. */
export function fyDay(fy = activeFy()) {
  const { from, to } = fyRange(fy);
  const today = dayOffset(0);
  return today < from ? from : today > to ? to : today;
}
export function dayOffset(days = 0) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------- Trip helpers
// Shared by the company, customer and trucker portals so a booking and its
// status look the same everywhere.

export const TRIP_FLOW = ["PLANNED", "LOADING", "IN_TRANSIT", "UNLOADING", "DELIVERED"];
export const TRIP_LABELS = { PLANNED: "Planned", LOADING: "Loading", IN_TRANSIT: "In transit", UNLOADING: "Unloading", DELIVERED: "Delivered", CANCELLED: "Cancelled" };
export const nextStatus = (status) => TRIP_FLOW[TRIP_FLOW.indexOf(status) + 1] ?? null;
const EVENT_FOR = { LOADING: "LOADING_STARTED", IN_TRANSIT: "DISPATCHED", UNLOADING: "UNLOADING_STARTED", DELIVERED: "DELIVERED" };

const nowLocal = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

/** Next free trip number for a branch, like CHN/SH/26-27/0007. */
function nextTripNo(branchId) {
  const branch = db.get("branch", branchId);
  const now = new Date();
  const start = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1; // financial year starts in April
  const prefix = `${branch?.branch_code ?? "GE"}/SH/${String(start).slice(2)}-${String(start + 1).slice(2)}/`;
  const used = db.rows("shipment").map((s) => s.shipment_no).filter((n) => n.startsWith(prefix)).map((n) => Number(n.slice(prefix.length)) || 0);
  return prefix + String(Math.max(0, ...used) + 1).padStart(4, "0");
}

/** Reuses the party's matching address or adds a new shipping address. Returns its id. */
function addressId(partyId, line, city) {
  const same = (a, b) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();
  const found = db.rows("party_address").find((a) => a.party_id === partyId && same(a.city, city) && same(a.address_line1, line));
  if (found) return found.address_id;
  return db.insert("party_address", { party_id: partyId, address_type: "SHIPPING", address_line1: line || null, address_line2: null, area: null, city, district: null, state: null, state_code: null, pincode: null, is_default: false });
}

/**
 * A placeholder head office, added in the browser when no branch exists yet so
 * that bookings work in a fresh session. An admin can rename it on the Branches
 * page. Never added with Supabase: there the office sets up its own branches.
 */
function defaultBranch() {
  if (ONLINE) return null;
  const id = db.insert("branch", {
    branch_code: "HO", branch_name: "Head office", is_head_office: true, tax_number: null, address_line1: null, address_line2: null,
    city: null, district: null, state: "Tamil Nadu", state_code: null, pincode: null, phone: null, email: null, manager_name: null, is_active: true,
  });
  return db.get("branch", id);
}

/**
 * Creates a planned trip for a customer: used by the customer portal and when
 * a lead is converted. Returns the new shipment_id.
 */
export function bookTrip({ party_id, from, to, goods, weight_kg, vehicle_type, pickup_date, remarks, source, freight }) {
  const branch = db.rows("branch").find((b) => b.is_head_office) ?? db.rows("branch")[0] ?? defaultBranch();
  if (!branch) throw new Error("Bookings are not open yet. Please contact the office.");
  return then(addressId(party_id, from.line, from.city), (fromId) => then(addressId(party_id, to.line, to.city), (toId) => db.insert("shipment", {
    shipment_no: nextTripNo(branch.branch_id), shipment_date: pickup_date, shipment_type: "CUSTOMER_DELIVERY", branch_id: branch.branch_id,
    from_party_id: party_id, from_address_id: fromId,
    to_party_id: party_id, to_address_id: toId,
    vehicle_id: null, driver_id: null, transporter_id: null, lr_number: null, eway_bill_no: null, eway_bill_date: null,
    total_packages: null, total_weight_kg: weight_kg ?? null, freight_amount: freight ?? 0, freight_paid_by: "CUSTOMER",
    odometer_start: null, odometer_end: null, dispatched_at: null, expected_at: null, delivered_at: null, received_by_name: null,
    goods_description: goods || null, required_vehicle_type: vehicle_type || null, distance_km: null, source,
    status: "PLANNED", remarks: remarks || null,
  })));
}

/** Moves a trip to a new status, stamps the times and adds a trip event. A promise with Supabase. */
export function setTripStatus(shipmentId, status, note) {
  const trip = db.get("shipment", shipmentId);
  if (!trip) throw new Error("Trip not found.");
  const changes = { status };
  if (status === "IN_TRANSIT" && !trip.dispatched_at) changes.dispatched_at = nowLocal();
  if (status === "DELIVERED" && !trip.delivered_at) changes.delivered_at = nowLocal();
  return then(db.update("shipment", shipmentId, changes), () => {
    if (!EVENT_FOR[status]) return undefined;
    return db.insert("shipment_event", { shipment_id: shipmentId, event_type: EVENT_FOR[status], event_time: nowLocal(), location: null, done_by_id: null, loader_count: null, loading_charges: 0, remarks: note ?? null });
  });
}

/** A trip with the names and places looked up, for showing in any portal. */
export function tripView(trip) {
  const city = (id) => (id ? db.get("party_address", id)?.city ?? null : null);
  const party = db.get("party", trip.to_party_id ?? trip.from_party_id);
  return {
    id: trip.shipment_id, trip_no: trip.shipment_no, date: trip.shipment_date, status: trip.status,
    customer: party?.party_name ?? "-", from: city(trip.from_address_id) ?? db.get("branch", trip.branch_id)?.city ?? "-", to: city(trip.to_address_id) ?? "-",
    goods: trip.goods_description, weight_t: trip.total_weight_kg != null ? trip.total_weight_kg / 1000 : null,
    truck_needed: trip.required_vehicle_type, distance_km: trip.distance_km, freight: trip.freight_amount ?? 0,
    vehicle_number: trip.vehicle_id ? db.get("vehicle", trip.vehicle_id)?.vehicle_number ?? null : null,
    driver_name: trip.driver_id ? db.get("driver", trip.driver_id)?.driver_name ?? null : null,
    transporter_name: trip.transporter_id ? db.get("transporter", trip.transporter_id)?.transporter_name ?? null : null,
    dispatched_at: trip.dispatched_at, expected_at: trip.expected_at, delivered_at: trip.delivered_at,
  };
}

// -------------------------------------------------------------- Complaint tickets
// Raised in the customer and truck captain portals, or added by staff, and
// worked on the company portal's Complaint tickets page.

/** Next free ticket number, like TKT-0007. */
function nextTicketNo() {
  const used = db.rows("support_ticket").map((t) => Number(/^TKT-(\d+)$/.exec(t.ticket_no ?? "")?.[1] ?? 0));
  return `TKT-${String(Math.max(0, ...used) + 1).padStart(4, "0")}`;
}

/**
 * Fills in what staff do not type on a ticket: its number and time when it is
 * new, and when it was resolved. `before` is the saved row when editing.
 */
export function stampTicket(values, before) {
  if (!before) {
    values.ticket_no = nextTicketNo();
    values.created_at = nowLocal();
  }
  values.resolved_at = TICKET_DONE.includes(values.status) ? before?.resolved_at ?? nowLocal() : null;
  return values;
}

/** Adds an open ticket from a portal. Returns its ticket_id (a promise with Supabase). */
export function raiseTicket({ raised_from, raised_by_name, mobile_number, party_id, transporter_id, shipment_id, category, subject, description }) {
  const title = (subject ?? "").trim();
  const text = (description ?? "").trim();
  if (!TICKET_CATEGORIES[category]) throw new Error("Choose what the complaint is about.");
  if (title.length < 5) throw new Error("Enter a short subject.");
  if (text.length < 10) throw new Error("Describe what went wrong.");
  return db.insert("support_ticket", stampTicket({
    raised_from, raised_by_name, mobile_number, party_id: party_id ?? null, transporter_id: transporter_id ?? null, shipment_id: shipment_id ?? null,
    category, priority: "NORMAL", subject: title.slice(0, 150), description: text.slice(0, 2000), status: "OPEN", assigned_to_id: null, resolution: null,
  }, null));
}

/** A ticket as the person who raised it sees it. */
export function ticketView(ticket) {
  return {
    id: ticket.ticket_id, ticket_no: ticket.ticket_no, created_at: ticket.created_at, category: ticket.category, subject: ticket.subject,
    description: ticket.description, status: ticket.status, resolution: ticket.resolution, resolved_at: ticket.resolved_at,
    trip_no: ticket.shipment_id ? db.get("shipment", ticket.shipment_id)?.shipment_no ?? null : null,
  };
}
