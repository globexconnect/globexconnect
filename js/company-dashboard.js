// Company portal: sidebar, dashboard and one generic list + form screen that is
// driven by the table definitions in company-schema.js.
import { TABLES, GROUPS, FORMATS, UPPER_FORMATS, ROLES, FINANCE_PAGES, TICKET_DONE, FY_CHOICES } from "./company-schema.js";
import { renderFinance, financeTiles, resetFinance } from "./company-finance.js";
import { db, session, dayOffset, pagesFor, visibleRows, bookTrip, setTripStatus, nextStatus, stampTicket, ONLINE, activeFy, setActiveFy } from "./company-store.js";
import { cleanVehicleNumber } from "./trucker-api.js";
import { countUp } from "./motion.js";

const $ = (id) => document.getElementById(id);
const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const view = $("view");

// Who is signed in and which pages they may open. Set at the bottom of the file.
let user = null;
let allowed = new Set();
const can = (table) => allowed.has(table);
/** Rows of a table this user may see: all of them, or the part their role looks after. */
const rowsOf = (table) => visibleRows(user, table);
// Pages an admin can give to a user (everything except the admin-only ones).
const GRANTABLE = [...Object.entries(TABLES).filter(([, def]) => !def.adminOnly), ...Object.entries(FINANCE_PAGES)];
const NEXT_STEP = { PLANNED: "Start loading", LOADING: "Dispatch", IN_TRANSIT: "Start unloading", UNLOADING: "Mark delivered" };

const dateFmt = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" });
const timeFmt = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const number = new Intl.NumberFormat("en-IN");

// Which column each list can be filtered by.
const FILTER_BY = { quote_request: "status", support_ticket: "status", app_user: "role", shipment: "status", shipment_event: "event_type", vehicle: "ownership", vehicle_document: "doc_type", party: "party_type", party_address: "address_type", employee: "employment_type" };

const titleOf = (table, id) => {
  const row = id == null ? null : db.get(table, id);
  return row ? TABLES[table].title(row) : null;
};

/** ["Expired" | "Expiring soon", tone] for a date within `days`, else null. */
function expiryFlag(date, days = 30) {
  if (!date) return null;
  if (date < dayOffset(0)) return ["Expired", "is-off"];
  if (date <= dayOffset(days)) return ["Expiring soon", "is-warn"];
  return null;
}

/** A table cell's content for one column of one row: text or a node. */
function display(col, row) {
  const value = row[col.name];
  if (col.type === "bool") return el("span", value ? "Yes" : "No", `tk-pill ${value ? "is-done" : ""}`);
  if (value == null || value === "") return "-";
  switch (col.type) {
    case "pages": {
      if (row.role === "ADMIN") return "All pages";
      return value.length ? value.map((name) => (TABLES[name] ?? FINANCE_PAGES[name])?.label ?? name).join(", ") : "None";
    }
    case "ref": return titleOf(col.ref, value) ?? "-";
    case "select": {
      const label = col.options[value] ?? value;
      return col.tones ? el("span", label, `tk-pill ${col.tones[value] ?? ""}`) : label;
    }
    case "date": {
      const flag = col.expiry ? expiryFlag(value) : null;
      if (!flag) return dateFmt.format(new Date(value));
      const box = el("span", `${dateFmt.format(new Date(value))} `);
      box.append(el("span", flag[0], `tk-pill ${flag[1]}`));
      return box;
    }
    case "datetime": return timeFmt.format(new Date(value));
    case "money": return rupees.format(value);
    case "number": return number.format(value);
    default: return String(value);
  }
}
const displayText = (col, row) => {
  const shown = display(col, row);
  return shown instanceof Node ? shown.textContent : shown;
};

function buildTable(columns, rows) {
  const t = el("table", null, "tk-table");
  const head = t.createTHead().insertRow();
  for (const c of columns) head.append(el("th", c.label, c.num ? "num" : ""));
  const body = t.createTBody();
  for (const cells of rows) {
    const tr = body.insertRow();
    cells.forEach((value, i) => {
      const td = tr.insertCell();
      if (columns[i].num) td.className = "num";
      if (value instanceof Node) td.append(value);
      else td.textContent = value;
    });
  }
  const wrap = el("div", null, "tk-table-wrap");
  wrap.append(t);
  return wrap;
}

// ------------------------------------------------------------------ Sidebar

function buildSidebar() {
  const side = $("side");
  const link = (key, label) => {
    const a = el("a", label);
    a.href = `#${key}`;
    a.dataset.view = key;
    return a;
  };
  side.append(link("dashboard", "Dashboard"));
  for (const group of GROUPS) {
    const pages = [...Object.entries(FINANCE_PAGES), ...Object.entries(TABLES)].filter(([name, def]) => def.group === group && can(name));
    if (pages.length === 0) continue;
    side.append(el("h2", group));
    for (const [name, def] of pages) side.append(link(name, def.label));
  }
  if (ONLINE) {
    side.append(el("div", "Connected to your Supabase database.", "co-foot"));
    return;
  }
  const foot = el("div", "Kept in this browser until you clear it. ", "co-foot");
  const reset = el("button", "Clear data now", "tk-link");
  reset.type = "button";
  reset.addEventListener("click", () => {
    if (!confirm("Delete everything that has been added here? This cannot be undone.")) return;
    db.reset();
    resetFinance();
    location.assign("../"); // the users are gone too, so sign in again
  });
  foot.append(reset);
  side.append(foot);
}

function markCurrent(key) {
  for (const a of document.querySelectorAll("#side a")) {
    if (a.dataset.view === key) {
      a.setAttribute("aria-current", "page");
      a.scrollIntoView({ block: "nearest", inline: "nearest" });
    } else a.removeAttribute("aria-current");
  }
}

function route() {
  // Finance pages have their own sub-pages: #sales_invoice/new, #ledger/12 ...
  const [wanted, sub = ""] = location.hash.slice(1).split(/\/(.*)/s);
  const key = can(wanted) ? wanted : "dashboard";
  try {
    markCurrent(key);
    showFy();
    if (key === "dashboard") renderDashboard();
    else if (FINANCE_PAGES[key]) renderFinance(view, key, sub, user);
    else renderList(key);
  } catch (error) {
    // Show what went wrong rather than an empty page.
    console.error(error);
    view.replaceChildren(el("div", null, "tk-panel"));
    view.firstChild.append(el("h2", "This screen could not be shown"), el("p", `Error: ${error.message}`, "tk-msg is-error"), el("p", "Other pages in the sidebar still work. Tell us the error above so we can fix it."));
  }
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", route);

/** Financial year in the header, on every screen. Admins can click it to change it. */
function showFy() {
  const slot = $("user-fy");
  const fy = activeFy();
  // Whoever may edit the company record picks the year here; everyone else just sees it.
  if (!can("company")) return slot.replaceChildren(el("span", `FY ${fy}`, "co-fy"));
  const pick = el("select", null, "co-fy");
  pick.setAttribute("aria-label", "Financial year in use");
  pick.title = "Financial year in use. Every screen follows it.";
  const choices = { ...FY_CHOICES };
  if (!choices[fy]) choices[fy] = fy; // a year set long ago stays visible
  for (const value of Object.keys(choices).sort().reverse()) pick.append(new Option(`FY ${value}`, value));
  pick.value = fy;
  pick.addEventListener("change", async () => {
    pick.disabled = true;
    try {
      await setActiveFy(pick.value);
    } catch (error) {
      alert(`Could not change the year: ${error.message}`);
    }
    route(); // redraws the screen in the new year and this control with it
  });
  slot.replaceChildren(pick);
}

// ---------------------------------------------------------------- Dashboard

function renderDashboard() {
  const trips = rowsOf("shipment");
  const ACTIVE = ["LOADING", "IN_TRANSIT", "UNLOADING"];
  const active = trips.filter((t) => ACTIVE.includes(t.status));
  const planned = trips.filter((t) => t.status === "PLANNED");
  const done = trips.filter((t) => t.status === "DELIVERED");
  const waiting = planned.filter((t) => !t.vehicle_id && !t.transporter_id);
  const vehicles = rowsOf("vehicle");
  const vehicleIds = new Set(vehicles.map((v) => v.vehicle_id));
  const docs = db.rows("vehicle_document").filter((d) => vehicleIds.has(d.vehicle_id) && expiryFlag(d.expiry_date, d.reminder_days ?? 30));
  const licences = rowsOf("driver").filter((d) => d.is_active && expiryFlag(d.license_expiry));
  const customers = db.rows("party").filter((p) => p.party_type !== "SUPPLIER");
  const newLeads = db.rows("quote_request").filter((q) => q.status === "NEW");
  const allTickets = db.rows("support_ticket");
  const openTickets = allTickets.filter((t) => !TICKET_DONE.includes(t.status));
  const newTickets = allTickets.filter((t) => t.status === "OPEN");
  const pendingTickets = allTickets.filter((t) => ["IN_PROGRESS", "WAITING"].includes(t.status));

  const head = el("div", null, "tk-hello");
  head.append(
    el("h1", "Company dashboard"),
    el("p", `${db.rows("company")[0]?.company_name ?? "GlobeExpress"} · FY ${activeFy()} · ${dateFmt.format(new Date())} · Signed in as ${user.full_name} (${ROLES[user.role]?.label ?? user.role})`)
  );

  // Each tile shows only if the user can open the page it links to.
  const stats = el("div", null, "co-stats");
  const stat = (value, label, table, alert) => {
    if (!can(table)) return;
    const a = el("a", null, `tk-stat${alert ? " is-alert" : ""}`);
    a.href = `#${table}`;
    a.append(el("b", String(value)), el("span", label));
    stats.append(a);
  };
  stat(rowsOf("driver").length, "Total drivers", "driver");
  stat(db.rows("transporter").length, "Fleet companies", "transporter");
  stat(vehicles.length, "Total trucks", "vehicle");
  stat(active.length, "Active trips", "shipment");
  stat(done.length, "Completed trips", "shipment");
  stat(planned.length, "Planned trips", "shipment");
  stat(waiting.length, "Bookings awaiting a truck", "shipment", waiting.length > 0);
  stat(newLeads.length, "New leads", "quote_request", newLeads.length > 0);
  stat(allTickets.length, "Total tickets", "support_ticket");
  stat(newTickets.length, "Open tickets", "support_ticket", newTickets.length > 0);
  stat(pendingTickets.length, "Pending tickets", "support_ticket", pendingTickets.length > 0);
  stat(customers.length, "Customers", "party");
  stat(db.rows("employee").filter((e) => e.is_active).length, "Employees", "employee");
  stat(docs.length, "Truck papers expiring", "vehicle_document", docs.length > 0);
  stat(licences.length, "Licences expiring", "driver", licences.length > 0);
  stat(db.rows("app_user").filter((u) => u.is_active).length, "Users", "app_user");
  // Finance figures load on their own (they may come from Supabase).
  if (can("fin_overview")) financeTiles(stats).catch(() => {});

  const panels = [];

  // Trips on the road or about to be
  if (can("shipment")) {
    const tripDef = TABLES.shipment;
    const col = (name) => tripDef.columns.find((c) => c.name === name);
    const tripCols = ["shipment_no", "shipment_date", "to_party_id", "goods_description", "vehicle_id", "transporter_id", "source", "status"].map(col);
    const current = [...active, ...planned].sort((a, b) => a.shipment_date.localeCompare(b.shipment_date));
    const tripsPanel = el("section", null, "tk-panel");
    const tripsHead = el("div", null, "tk-panel-head");
    const allTrips = el("a", "All trips", "btn btn-ghost-dark");
    allTrips.href = "#shipment";
    tripsHead.append(el("h2", "Active and planned trips"), allTrips);
    tripsPanel.append(
      tripsHead,
      current.length
        ? buildTable(tripCols.map((c) => ({ label: c.label })), current.map((t) => tripCols.map((c) => display(c, t))))
        : el("p", "No trips are active or planned.", "tk-empty")
    );
    panels.push(tripsPanel);
  }
  // Customer care: complaints still open, and quote requests nobody has answered yet
  const carePanel = (title, table, names, rows, linkLabel, emptyText) => {
    const cols = names.map((name) => TABLES[table].columns.find((c) => c.name === name));
    const panel = el("section", null, "tk-panel");
    const panelHead = el("div", null, "tk-panel-head");
    const all = el("a", linkLabel, "btn btn-ghost-dark");
    all.href = `#${table}`;
    panelHead.append(el("h2", title), all);
    const newest = [...rows].sort((a, b) => b[TABLES[table].pk] - a[TABLES[table].pk]);
    panel.append(panelHead, rows.length ? buildTable(cols.map((c) => ({ label: c.label })), newest.map((r) => cols.map((c) => display(c, r)))) : el("p", emptyText, "tk-empty"));
    return panel;
  };
  if (can("support_ticket")) panels.push(carePanel("Open complaint tickets", "support_ticket", ["ticket_no", "created_at", "raised_from", "raised_by_name", "category", "subject", "priority", "status"], openTickets, "All tickets", "No complaint tickets are open."));
  if (can("quote_request")) panels.push(carePanel("New quote requests", "quote_request", ["company_name", "contact_name", "mobile_number", "pickup_location", "delivery_location", "cargo_description", "weight_tonnes", "pickup_date", "source"], newLeads, "All leads", "No new quote requests."));
  if (!can("vehicle")) {
    if (stats.children.length === 0 && panels.length === 0) panels.push(el("p", "No pages have been given to you yet. Ask an admin for access.", "tk-empty"));
    view.replaceChildren(head, stats, ...panels);
    countUp(stats);
    return;
  }

  // Papers and licences that need renewing
  const due = [
    ...docs.map((d) => ({ what: TABLES.vehicle_document.columns.find((c) => c.name === "doc_type").options[d.doc_type], who: titleOf("vehicle", d.vehicle_id), date: d.expiry_date, href: "#vehicle_document" })),
    ...licences.map((d) => ({ what: "Driving licence", who: d.driver_name, date: d.license_expiry, href: "#driver" })),
  ].sort((a, b) => a.date.localeCompare(b.date));
  const duePanel = el("section", null, "tk-panel");
  const dueHead = el("div", null, "tk-panel-head");
  dueHead.append(el("h2", "Needs renewal"));
  duePanel.append(
    dueHead,
    due.length
      ? buildTable(
          [{ label: "Document" }, { label: "For" }, { label: "Expires" }, { label: "Status" }],
          due.map((d) => {
            const [label, tone] = expiryFlag(d.date) ?? ["Due", "is-warn"];
            return [d.what, d.who ?? "-", dateFmt.format(new Date(d.date)), el("span", label, `tk-pill ${tone}`)];
          })
        )
      : el("p", "Nothing is due in the next 30 days.", "tk-empty")
  );

  // Fleet split
  const fleetPanel = el("section", null, "tk-panel");
  const fleetHead = el("div", null, "tk-panel-head");
  fleetHead.append(el("h2", "Fleet"));
  const onTrip = new Set(active.map((t) => t.vehicle_id).filter(Boolean));
  const ownership = TABLES.vehicle.columns.find((c) => c.name === "ownership").options;
  const chips = el("div", null, "tk-chips");
  for (const [key, label] of Object.entries(ownership)) {
    const chip = el("span", `${label}: `);
    chip.append(el("b", String(vehicles.filter((v) => v.ownership === key).length)));
    chips.append(chip);
  }
  const busy = el("span", "On a trip now: ", "is-total");
  busy.append(el("b", String(onTrip.size)));
  chips.prepend(busy);
  fleetPanel.append(
    fleetHead,
    chips,
    buildTable(
      [{ label: "Truck" }, { label: "Make and model" }, { label: "Ownership" }, { label: "Now" }],
      vehicles.map((v) => [v.vehicle_number, v.make_model ?? "-", ownership[v.ownership] ?? v.ownership, el("span", onTrip.has(v.vehicle_id) ? "On a trip" : "Available", `tk-pill ${onTrip.has(v.vehicle_id) ? "is-live" : "is-done"}`)])
    )
  );

  const two = el("div", null, "co-two");
  two.append(duePanel, fleetPanel);
  view.replaceChildren(head, stats, ...panels, two);
  countUp(stats);
}

// ------------------------------------------------------- Generic list screen

function renderList(table, message) {
  const def = TABLES[table];
  const rows = rowsOf(table);
  const scoped = rows.length !== db.rows(table).length;

  const head = el("div", null, "tk-hello");
  head.append(el("h1", def.label), el("p", scoped ? `${def.about} You see the part your role looks after.` : def.about));
  if (ONLINE && table === "app_user") {
    head.append(el("p", "Each user also needs an account with the same email under Authentication > Users in Supabase. That is where their password is set.", "co-count"));
  }

  // A single-record table (the company itself) goes straight to its form.
  if (def.single) {
    view.replaceChildren(head, buildForm(table, rows[0] ?? null, message));
    return;
  }

  const listCols = def.columns.filter((c) => c.list);
  const filterCol = def.columns.find((c) => c.name === FILTER_BY[table]);

  const panel = el("section", null, "tk-panel");
  const panelHead = el("div", null, "tk-panel-head");
  const tools = el("div", null, "co-tools");
  const search = el("input");
  search.type = "search";
  search.placeholder = `Search ${def.label.toLowerCase()}`;
  search.setAttribute("aria-label", `Search ${def.label.toLowerCase()}`);
  tools.append(search);
  let filter = null;
  if (filterCol) {
    filter = el("select", null, "tk-input");
    filter.style.cssText = "margin:0;height:40px;width:auto";
    filter.setAttribute("aria-label", `Filter by ${filterCol.label.toLowerCase()}`);
    filter.append(new Option(`All: ${filterCol.label.toLowerCase()}`, ""), ...Object.entries(filterCol.options).map(([v, l]) => new Option(l, v)));
    tools.append(filter);
  }
  const count = el("span", null, "co-count");
  const add = el("button", `Add ${def.singular}`, "btn btn-accent");
  add.type = "button";
  add.addEventListener("click", () => openForm(table, null));
  tools.append(count);
  panelHead.append(tools, add);

  const body = el("div");
  const note = el("p", message ?? "", `tk-msg${message ? " is-ok" : ""}`);
  note.setAttribute("role", "status");

  const draw = () => {
    const words = search.value.trim().toLowerCase();
    const shown = rows
      .filter((r) => !filter?.value || r[filterCol.name] === filter.value)
      .filter((r) => !words || listCols.some((c) => displayText(c, r).toLowerCase().includes(words)))
      .sort((a, b) => b[def.pk] - a[def.pk]);
    count.textContent = `${shown.length} of ${rows.length}`;
    if (shown.length === 0) {
      body.replaceChildren(el("p", rows.length ? "Nothing matches. Clear the search or filter." : `No ${def.label.toLowerCase()} yet. Add the first one.`, "tk-empty"));
      return;
    }
    body.replaceChildren(
      buildTable(
        [...listCols.map((c) => ({ label: c.label, num: c.type === "money" || c.type === "number" })), { label: "" }],
        shown.map((r) => {
          const actions = el("span");
          const edit = el("button", "Edit", "tk-link");
          edit.type = "button";
          edit.setAttribute("aria-label", `Edit ${def.title(r)}`);
          edit.addEventListener("click", () => openForm(table, r));
          const del = el("button", "Delete", "tk-link");
          del.type = "button";
          del.style.marginLeft = "14px";
          del.setAttribute("aria-label", `Delete ${def.title(r)}`);
          del.addEventListener("click", () => removeRow(table, r));
          actions.append(edit, del);
          for (const [label, run] of rowActions(table, r)) {
            const extra = el("button", label, "btn btn-dark co-row-btn");
            extra.type = "button";
            extra.addEventListener("click", run);
            actions.prepend(extra);
          }
          return [...listCols.map((c) => display(c, r)), actions];
        })
      )
    );
  };
  search.addEventListener("input", draw);
  filter?.addEventListener("change", draw);
  draw();

  panel.append(panelHead, note, body);
  view.replaceChildren(head, panel);
}

/** Extra buttons for a row: the next trip status, or turning a lead into a trip. */
function rowActions(table, row) {
  if (table === "shipment" && NEXT_STEP[row.status]) {
    return [[NEXT_STEP[row.status], () => {
      if (row.status === "PLANNED" && !row.vehicle_id && !row.transporter_id) {
        alert(`Trip ${row.shipment_no} has no truck yet. Choose a truck or fleet company first, then start loading.`);
        return openForm(table, row);
      }
      const next = nextStatus(row.status);
      return saving(async () => {
        await setTripStatus(row.shipment_id, next, `Updated by ${user.full_name}`);
        renderList(table, `Trip ${row.shipment_no} is now ${TABLES.shipment.columns.find((c) => c.name === "status").options[next].toLowerCase()}.`);
      });
    }]];
  }
  if (table === "support_ticket" && row.status === "OPEN") {
    return [["Take it", () => saving(async () => {
      await db.update(table, row.ticket_id, { status: "IN_PROGRESS", assigned_to_id: user.user_id });
      renderList(table, `${row.ticket_no} is now in progress and assigned to you.`);
    })]];
  }
  if (table === "quote_request" && !row.shipment_id && row.status !== "LOST") return [["Convert to trip", () => saving(() => convertLead(row))]];
  return [];
}

/** Runs a change, showing what went wrong instead of failing silently. Rows stay as they were on failure. */
async function saving(change) {
  document.body.classList.add("is-saving");
  try {
    await change();
  } catch (error) {
    alert(error.message);
  } finally {
    document.body.classList.remove("is-saving");
  }
}

/** Makes the lead's company a customer (if it is not one already) and plans a trip from it. */
async function convertLead(lead) {
  if (!confirm(`Create a planned trip for ${lead.company_name || lead.contact_name}, ${lead.pickup_location} to ${lead.delivery_location}?`)) return;
  let party = db.rows("party").find((p) => p.mobile_number === lead.mobile_number && p.party_type !== "SUPPLIER");
  if (!party) {
    const codes = db.rows("party").map((r) => Number(/^C(\d+)$/.exec(r.party_code)?.[1] ?? 0));
    const id = await db.insert("party", {
      party_code: `C${String(Math.max(0, ...codes) + 1).padStart(4, "0")}`, party_type: "CUSTOMER", party_name: lead.company_name || lead.contact_name,
      contact_person: lead.contact_name, mobile_number: lead.mobile_number, alt_mobile_number: null, email: lead.email, tax_number: null, pan_number: null,
      tax_registration: "UNREGISTERED", credit_limit: 0, credit_days: 0, home_branch_id: user.default_branch_id ?? null, is_active: true,
    });
    party = db.get("party", id);
  }
  const today = dayOffset(0);
  const shipmentId = await bookTrip({
    party_id: party.party_id, from: { city: lead.pickup_location, line: null }, to: { city: lead.delivery_location, line: null },
    goods: lead.cargo_description, weight_kg: lead.weight_tonnes != null ? Math.round(lead.weight_tonnes * 1000) : null, vehicle_type: null,
    pickup_date: lead.pickup_date && lead.pickup_date >= today ? lead.pickup_date : today, remarks: lead.remarks, source: "LEAD", freight: lead.quoted_amount ?? 0,
  });
  await db.update("quote_request", lead.quote_request_id, { status: "WON", shipment_id: shipmentId });
  const trip = db.get("shipment", shipmentId);
  if (can("shipment")) {
    history.replaceState(null, "", "#shipment"); // move to Trips without redrawing its list over the form
    markCurrent("shipment");
    openForm("shipment", trip, `Trip ${trip.shipment_no} created from the lead. Choose a truck and confirm the freight.`);
  } else renderList("quote_request", `Lead converted: trip ${trip.shipment_no} is planned.`);
}

function removeRow(table, row) {
  const def = TABLES[table];
  const id = row[def.pk];
  if (table === "app_user" && id === user.user_id) return alert("You cannot delete the user you are signed in as.");
  const { blocking, cascading } = db.references(table, id);
  if (blocking.length) {
    const where = blocking.map((b) => `${b.count} in ${TABLES[b.table].label}`).join(", ");
    alert(`${def.title(row)} cannot be deleted because it is still used: ${where}. Change or delete those first.`);
    return;
  }
  const extra = cascading.length ? ` This also deletes ${cascading.map((c) => `${c.count} ${TABLES[c.table].label.toLowerCase()}`).join(" and ")}.` : "";
  if (!confirm(`Delete ${def.title(row)}?${extra} This cannot be undone.`)) return;
  saving(async () => {
    await db.remove(table, id);
    renderList(table, `${def.title(row)} deleted.`);
  });
}

// ------------------------------------------------------- Generic form screen

function openForm(table, row, message) {
  const def = TABLES[table];
  const head = el("div", null, "tk-hello");
  head.append(el("h1", def.label), el("p", def.about));
  view.replaceChildren(head, buildForm(table, row, message));
  window.scrollTo(0, 0);
  view.querySelector("input:not([type=checkbox]), select, textarea")?.focus();
}

function buildInput(col, value) {
  let input;
  if (col.type === "pages") {
    // One tick box per page; the stored value is the list of ticked table names.
    input = el("div", null, "co-pages");
    input.setAttribute("role", "group");
    input.setAttribute("aria-label", col.label);
    for (const [name, def] of GRANTABLE) {
      const box = el("input");
      box.type = "checkbox";
      box.value = name;
      box.id = `f-${col.name}-${name}`;
      box.checked = (value ?? []).includes(name);
      const label = el("label", def.label);
      label.htmlFor = box.id;
      const item = el("span");
      item.append(box, label);
      input.append(item);
    }
    input.id = `f-${col.name}`;
    input.dataset.name = col.name;
    return input;
  }
  if (col.type === "select" || col.type === "ref") {
    input = el("select");
    if (!col.required || value == null) input.append(new Option(col.required ? "Choose..." : "None", ""));
    const options = col.type === "select"
      ? Object.entries(col.options)
      : db.rows(col.ref).map((r) => [String(r[TABLES[col.ref].pk]), TABLES[col.ref].title(r)]);
    for (const [v, label] of options) input.append(new Option(label, v));
    input.value = value == null ? "" : String(value);
  } else if (col.type === "textarea") {
    input = el("textarea");
    input.value = value ?? "";
  } else {
    input = el("input");
    input.type = { number: "number", money: "number", date: "date", datetime: "datetime-local", bool: "checkbox" }[col.type] ?? "text";
    if (col.type === "bool") input.checked = Boolean(value);
    else input.value = value ?? "";
    if (col.type === "number" || col.type === "money") {
      input.step = col.step ?? (col.type === "money" ? 0.01 : "any");
      input.inputMode = "decimal";
      if (col.min != null) input.min = col.min;
      if (col.max != null) input.max = col.max;
    }
    if (col.placeholder) input.placeholder = col.placeholder;
  }
  if (col.max && (col.type === "text" || col.type === "textarea")) input.maxLength = col.max;
  input.id = `f-${col.name}`;
  input.name = col.name;
  if (col.required) input.required = true;
  if (col.readonly) input.disabled = true;
  return input;
}

/** Reads one field into the value that is stored. */
function readValue(col, input) {
  if (col.type === "bool") return input.checked;
  if (col.type === "pages") return [...input.querySelectorAll("input:checked")].map((box) => box.value);
  let v = input.value.trim();
  if (v === "") return null;
  if (col.type === "number" || col.type === "money" || col.type === "ref") return Number(v);
  if (col.format === "vehicle") return cleanVehicleNumber(v) || v.toUpperCase();
  if (col.format === "mobile") v = v.replace(/[\s-]/g, "").replace(/^(\+91|91|0)(?=\d{10}$)/, "");
  if (col.upper || UPPER_FORMATS.has(col.format)) v = v.toUpperCase();
  if (UPPER_FORMATS.has(col.format)) v = v.replace(/\s/g, "");
  if (col.lower) v = v.toLowerCase();
  return v;
}

/** Field-level check for one column. Returns an error message or "". */
function checkValue(col, value) {
  if (col.type === "pages") return "";
  if (value == null) {
    if (!col.required) return "";
    const pick = col.type === "select" || col.type === "ref" || col.type === "date" || col.type === "datetime";
    return `${pick ? "Choose" : "Enter"} the ${col.label.toLowerCase().replace(/\.$/, "")}.`;
  }
  if (col.type === "number" || col.type === "money") {
    if (Number.isNaN(value)) return "Enter a number.";
    if (col.min != null && value < col.min) return `Must be ${number.format(col.min)} or more.`;
    if (col.max != null && value > col.max) return `Must be ${number.format(col.max)} or less.`;
    if (col.step === 1 && !Number.isInteger(value)) return "Enter a whole number.";
  }
  if (col.max && typeof value === "string" && value.length > col.max) return `Use ${col.max} characters or fewer.`;
  if (col.format && typeof value === "string") return FORMATS[col.format](value);
  if (col.notFuture && value > dayOffset(0)) return "The date cannot be in the future.";
  return "";
}

function mark(input, message) {
  const field = input.closest(".tk-field");
  let note = field.querySelector(".field-error");
  if (message) {
    if (!note) {
      note = el("span", null, "field-error");
      note.id = `${input.id}-error`;
      field.append(note);
    }
    note.textContent = message;
    input.setAttribute("aria-invalid", "true");
    input.setAttribute("aria-describedby", note.id);
  } else {
    note?.remove();
    input.removeAttribute("aria-invalid");
    input.removeAttribute("aria-describedby");
  }
  field.classList.toggle("has-error", Boolean(message));
}

function buildForm(table, row, message) {
  const def = TABLES[table];
  const editing = Boolean(row);
  const form = el("form", null, "tk-panel co-form");
  form.noValidate = true;
  form.append(el("h2", def.single ? "Company details" : editing ? `Edit ${def.singular}` : `Add ${def.singular}`));

  const grid = el("div", null, "tk-grid");
  const inputs = new Map();
  for (const col of def.columns) {
    const field = el("div", null, `tk-field${col.wide ? " wide" : ""}${col.type === "bool" ? " co-check" : ""}`);
    // A year picked in the header before the company was saved carries over.
    const fallback = col.name === "current_fy" ? activeFy() : col.default ?? null;
    const input = buildInput(col, editing ? row[col.name] ?? fallback : fallback);
    const label = el("label", col.label);
    label.htmlFor = input.id;
    if (!col.required && col.type !== "bool") label.append(" ", el("span", "optional", "optional"));
    if (col.type === "pages") {
      label.removeAttribute("for");
      label.replaceChildren(col.label);
    }
    if (col.type === "bool") field.append(input, label);
    else field.append(label, input);
    if (col.hint) field.append(el("span", col.hint, "hint"));
    inputs.set(col.name, input);
    grid.append(field);
  }
  form.append(grid);

  // Users: choosing a role ticks that role's usual pages; an admin always has every page.
  if (inputs.has("role") && inputs.has("pages")) {
    const boxes = [...inputs.get("pages").querySelectorAll("input")];
    const sync = (preset) => {
      const role = ROLES[inputs.get("role").value];
      const all = role?.pages === "*";
      for (const box of boxes) {
        if (all) box.checked = true;
        else if (preset && role) box.checked = role.pages.includes(box.value);
        box.disabled = all;
      }
    };
    inputs.get("role").addEventListener("change", () => sync(true));
    sync(!editing);
  }

  const msg = el("p", message ?? "", `tk-msg${message ? " is-ok" : ""}`);
  msg.setAttribute("role", "status");
  const actions = el("div", null, "tk-actions");
  actions.style.marginTop = "20px";
  const save = el("button", editing ? "Save changes" : `Add ${def.singular}`, "btn btn-accent");
  save.type = "submit";
  actions.append(save);
  if (!def.single) {
    const cancel = el("button", "Cancel", "btn btn-ghost-dark");
    cancel.type = "button";
    cancel.addEventListener("click", () => renderList(table));
    actions.append(cancel);
  }
  actions.append(msg);
  form.append(actions);

  // Clear a field's error as soon as it is corrected.
  const recheck = (event) => {
    const col = def.columns.find((c) => c.name === event.target.name);
    if (col && event.target.closest(".has-error") && !checkValue(col, readValue(col, event.target))) mark(event.target, "");
  };
  form.addEventListener("input", recheck);
  form.addEventListener("change", recheck);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const values = {};
    const errors = new Map();
    for (const col of def.columns) {
      values[col.name] = col.readonly ? (editing ? row[col.name] : null) : readValue(col, inputs.get(col.name));
      const problem = checkValue(col, values[col.name]);
      if (problem) errors.set(col.name, problem);
    }
    // Table rules from the schema, only for fields that passed their own check.
    for (const rule of def.rules ?? []) {
      const hit = rule(values);
      if (hit && !errors.has(hit[0])) errors.set(hit[0], hit[1]);
    }
    // UNIQUE constraints.
    for (const keys of def.unique ?? []) {
      const clash = db.rows(table).some((r) => (!editing || r[def.pk] !== row[def.pk]) && keys.every((k) => r[k] != null && r[k] === values[k]));
      const field = keys[keys.length - 1];
      const label = def.columns.find((c) => c.name === field).label.toLowerCase().replace(/\.$/, "");
      if (clash && !errors.has(field)) errors.set(field, `Another ${def.singular} already has this ${label}.`);
    }

    // A user must not lock themself out, and a role only adds records it will still see.
    if (table === "app_user") {
      if (values.role === "ADMIN") values.pages = [];
      if (editing && row.user_id === user.user_id) {
        if (!values.is_active && !errors.has("is_active")) errors.set("is_active", "You cannot switch off the user you are signed in as.");
        if (row.role === "ADMIN" && values.role !== "ADMIN" && !errors.has("role")) errors.set("role", "You cannot remove your own admin role. Ask another admin.");
      }
    }
    const scope = ROLES[user.role]?.scope?.[table];
    if (scope && errors.size === 0 && !scope(values)) {
      const field = table === "vehicle" ? "ownership" : "transporter_id";
      errors.set(field, `As ${ROLES[user.role].label.toLowerCase()} you do not look after this kind of ${def.singular}.`);
    }

    let firstBad = null;
    for (const col of def.columns) {
      const input = inputs.get(col.name);
      mark(input, errors.get(col.name) ?? "");
      if (errors.has(col.name) && !firstBad) firstBad = input.matches("div") ? input.querySelector("input") : input;
    }
    if (firstBad) {
      msg.className = "tk-msg is-error";
      msg.textContent = errors.size === 1 ? "Please fix the highlighted field." : `Please fix the ${errors.size} highlighted fields.`;
      firstBad.focus();
      return;
    }

    // A trip whose status was changed here gets the same times and trip event as the quick buttons.
    const newStatus = table === "shipment" && editing && values.status !== row.status ? values.status : null;
    if (table === "support_ticket") stampTicket(values, editing ? row : null);
    save.disabled = true;
    msg.className = "tk-msg";
    msg.textContent = "Saving…";
    try {
      if (editing) await db.update(table, row[def.pk], values);
      else await db.insert(table, values);
      if (newStatus) await setTripStatus(row.shipment_id, newStatus, `Updated by ${user.full_name}`);
    } catch (error) {
      msg.className = "tk-msg is-error";
      msg.textContent = error.message;
      save.disabled = false;
      return;
    }
    if (table === "company") showFy();
    renderList(table, `${def.title(values)} ${editing ? "saved" : "added"}.`);
  });

  return form;
}

// --------------------------------------------------------------------- Start

try {
  await db.ready();
} catch (error) {
  document.body.classList.remove("tk-wait");
  view.replaceChildren(el("p", `Could not load data from Supabase: ${error.message}`, "tk-msg is-error"));
  window.coReady = true;
  throw error;
}
user = session.get();
if (!user) {
  if (ONLINE) await session.signOut(); // signed in to Supabase Auth but not an active user here
  location.replace("../");
} else {
  allowed = new Set(pagesFor(user));
  $("user-email").textContent = `${user.full_name} · ${ROLES[user.role]?.label ?? user.role}`;
  $("sign-out").addEventListener("click", async () => {
    await session.signOut();
    location.assign("../");
  });
  window.coReady = true; // the page's own fallback (in index.html) stands down
  try {
    buildSidebar();
    route();
  } finally {
    document.body.classList.remove("tk-wait");
  }
}
