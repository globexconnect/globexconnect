// Finance pages of the company portal: overview, orders, invoices, payments
// received, receivables, payments made and ledgers. Data comes from
// finance-store.js (Supabase, or this browser until Supabase is set up).
//
// Sub-pages use the hash: #sales_invoice/new, #sales_invoice/12,
// #payment_receipt/new?invoice=12, #ledger/5 ...
import { FINANCE_PAGES } from "./company-schema.js";
import { db as portalDb, dayOffset, activeFy, fyRange, fyDay } from "./company-store.js";
import { fin, MODE, GST_MODES, PAY_MODES, invoiceTotals, ledgerBalance, openingOf, fyOf, fyStart } from "./finance-store.js";

// ------------------------------------------------------------------ Helpers

const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const box = (className, ...children) => {
  const node = el("div", null, className);
  node.append(...children.filter((c) => c != null && c !== false));
  return node;
};
const link = (text, href, className) => {
  const a = el("a", text, className);
  a.href = href;
  return a;
};
const button = (text, className, onClick) => {
  const b = el("button", text, className);
  b.type = "button";
  if (onClick) b.addEventListener("click", onClick);
  return b;
};

const dateFmt = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" });
const fmtDate = (d) => (d ? dateFmt.format(new Date(`${d}T00:00:00`)) : "-");
const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const inr0 = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const money = (n) => inr.format(Number(n) || 0);
const money0 = (n) => inr0.format(Number(n) || 0);
/** "12,500.00 Dr" for a signed balance (positive = debit). */
const drCr = (n) => (Math.abs(n) < 0.005 ? money(0) : `${money(Math.abs(n))} ${n > 0 ? "Dr" : "Cr"}`);
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const pill = (text, tone = "") => el("span", text, `tk-pill ${tone}`);

/** Table with optional numeric columns and a totals row. cols: [{label, num}] */
function table(cols, rows, foot) {
  const t = el("table", null, "tk-table");
  const head = t.createTHead().insertRow();
  for (const c of cols) head.append(el("th", c.label, c.num ? "num" : ""));
  const body = t.createTBody();
  for (const cells of rows) {
    const tr = body.insertRow();
    cells.forEach((value, i) => {
      const td = tr.insertCell();
      if (cols[i]?.num) td.className = "num";
      if (value instanceof Node) td.append(value);
      else td.textContent = value ?? "-";
    });
  }
  if (foot) {
    const tr = t.createTFoot().insertRow();
    foot.forEach((value, i) => {
      const td = tr.insertCell();
      if (cols[i]?.num) td.className = "num";
      if (value instanceof Node) td.append(value);
      else td.textContent = value ?? "";
    });
  }
  return box("tk-table-wrap", t);
}

function panel(title, ...children) {
  const head = box("tk-panel-head", el("h2", title));
  const section = el("section", null, "tk-panel");
  section.append(head, ...children.filter(Boolean));
  return section;
}

// Form fields ---------------------------------------------------------------

let uid = 0;
function input(name, { type = "text", value = "", required, min, max, step, placeholder, maxLength } = {}) {
  const i = el("input");
  i.type = type;
  i.name = name;
  i.id = `fin-${name}-${++uid}`;
  i.value = value ?? "";
  if (required) i.required = true;
  if (min != null) i.min = min;
  if (max != null) i.max = max;
  if (step != null) i.step = step;
  if (type === "number") i.inputMode = "decimal";
  if (placeholder) i.placeholder = placeholder;
  if (maxLength) i.maxLength = maxLength;
  return i;
}
/** options: [[value, label]] or [[groupLabel, [[value, label]]]] */
function select(name, options, value, { blank } = {}) {
  const s = el("select");
  s.name = name;
  s.id = `fin-${name}-${++uid}`;
  if (blank) s.append(new Option(blank, ""));
  for (const [v, l] of options) {
    if (Array.isArray(l)) {
      const g = el("optgroup");
      g.label = v;
      for (const [gv, gl] of l) g.append(new Option(gl, gv));
      s.append(g);
    } else s.append(new Option(l, v));
  }
  s.value = value == null ? "" : String(value);
  return s;
}
function field(label, control, { optional, hint, wide } = {}) {
  const f = el("div", null, `tk-field${wide ? " wide" : ""}`);
  const l = el("label", label);
  l.htmlFor = control.id;
  if (optional) l.append(" ", el("span", "optional", "optional"));
  f.append(l, control);
  if (hint) f.append(el("span", hint, "hint"));
  return f;
}
function mark(control, message) {
  const f = control.closest(".tk-field") ?? control.parentElement;
  let note = f.querySelector(".field-error");
  if (message) {
    if (!note) {
      note = el("span", null, "field-error");
      note.id = `${control.id}-error`;
      f.append(note);
    }
    note.textContent = message;
    control.setAttribute("aria-invalid", "true");
    control.setAttribute("aria-describedby", note.id);
  } else {
    note?.remove();
    control.removeAttribute("aria-invalid");
    control.removeAttribute("aria-describedby");
  }
  f.classList.toggle("has-error", Boolean(message));
}
/** Marks fields from [[control, message]]; focuses the first bad one. Returns true if all are fine. */
function check(pairs, msg) {
  let first = null;
  let bad = 0;
  for (const [control, message] of pairs) {
    mark(control, message);
    if (message) {
      bad += 1;
      first ??= control;
    }
  }
  if (!first) return true;
  msg.className = "tk-msg is-error";
  msg.textContent = bad === 1 ? "Please fix the highlighted field." : `Please fix the ${bad} highlighted fields.`;
  first.focus();
  return false;
}
const num = (control) => (control.value.trim() === "" ? null : Number(control.value));
const text = (control) => control.value.trim() || null;
const idOf = (control) => (control.value ? Number(control.value) : null);

function formActions(saveLabel, cancelHref) {
  const msg = el("p", "", "tk-msg");
  msg.setAttribute("role", "status");
  const save = el("button", saveLabel, "btn btn-accent");
  save.type = "submit";
  const actions = box("tk-actions", save, link("Cancel", cancelHref, "btn btn-ghost-dark"), msg);
  actions.style.marginTop = "20px";
  return { actions, msg, save };
}

/** Indian-system amount in words: "Rupees Twelve Thousand Five Hundred Only". */
function inWords(amount) {
  const ones = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const two = (n) => (n < 20 ? ones[n] : `${tens[Math.floor(n / 10)]}${n % 10 ? ` ${ones[n % 10]}` : ""}`);
  const words = (n) => {
    const parts = [];
    for (const [size, name] of [[10000000, "Crore"], [100000, "Lakh"], [1000, "Thousand"], [100, "Hundred"]]) {
      if (n >= size) {
        parts.push(`${size === 10000000 ? words(Math.floor(n / size)) : two(Math.floor(n / size))} ${name}`);
        n %= size;
      }
    }
    if (n) parts.push(two(n));
    return parts.join(" ");
  };
  const rupees = Math.floor(amount);
  const paise = Math.round((amount - rupees) * 100);
  return `Rupees ${words(rupees) || "Zero"}${paise ? ` and ${two(paise)} Paise` : ""} Only`;
}

// --------------------------------------------------------------- Page state

let flash = null; // message to show on the next page drawn
let branchFilter = Number(sessionStorage.getItem("fin-branch")) || null;
let current = { view: null, user: null };

const go = (hash, message) => {
  flash = message ?? null;
  if (location.hash === `#${hash}`) window.dispatchEvent(new HashChangeEvent("hashchange"));
  else location.hash = hash;
};
const params = (sub) => new URLSearchParams(sub.split("?")[1] ?? "");

function header(key, extra) {
  const head = box("tk-hello", el("h1", extra?.title ?? FINANCE_PAGES[key].label), el("p", extra?.about ?? FINANCE_PAGES[key].about));
  return head;
}
function flashNote() {
  const note = el("p", flash ?? "", `tk-msg${flash ? " is-ok" : ""}`);
  note.setAttribute("role", "status");
  flash = null;
  return note;
}

/** Branch picker shared by the list pages. */
function branchPicker(snap, onChange) {
  const s = select("branch", snap.branches.map((b) => [b.branch_id, b.branch_name]), branchFilter, { blank: "All branches" });
  s.className = "tk-input fin-branch";
  s.setAttribute("aria-label", "Branch");
  s.addEventListener("change", () => {
    branchFilter = idOf(s);
    sessionStorage.setItem("fin-branch", branchFilter ?? "");
    onChange();
  });
  return s;
}
const inBranch = (row) => !branchFilter || row.branch_id === branchFilter;
const branchName = (snap, id) => snap.branch.get(id)?.branch_name ?? "-";
const branchCode = (snap, id) => snap.branch.get(id)?.branch_code ?? "-";
const partyName = (snap, id) => snap.party.get(id)?.party_name ?? "-";
const customers = (snap) => snap.parties.filter((p) => p.party_type !== "SUPPLIER" && p.is_active !== false);
const isCashBank = (snap, l) => ["Cash-in-Hand", "Bank Accounts"].includes(snap.group.get(l.group_id)?.group_name);
/** Cash and bank ledgers a branch can use: its own and the company-wide ones. */
const cashBankFor = (snap, branchId) => snap.ledgers.filter((l) => l.is_active && isCashBank(snap, l) && (!l.branch_id || l.branch_id === branchId));

/** Invoice line text for a trip: "Freight, trip CHN/SH/26-27/0004: Chennai to Bengaluru (steel racks)". */
function tripLine(t) {
  const lane = [t.from_city, t.to_city].every(Boolean) ? `: ${t.from_city} to ${t.to_city}` : t.to_city ? ` to ${t.to_city}` : "";
  return `Freight, trip ${t.shipment_no}${lane}${t.goods_description ? ` (${t.goods_description})` : ""}`;
}

function invoiceState(inv) {
  if (inv.status === "CANCELLED") return ["Cancelled", "is-off"];
  if (inv.balance <= 0) return ["Paid", "is-done"];
  if (inv.days_overdue > 0) return [`Overdue ${inv.days_overdue}d`, "is-off"];
  if (inv.received_amount > 0) return ["Part paid", "is-warn"];
  return ["Due", "is-live"];
}

// ------------------------------------------------------------- Entry point

export async function renderFinance(view, key, sub, user) {
  current = { view, user };
  view.replaceChildren(el("p", "Loading finance…", "tk-empty"));
  try {
    if (MODE === "supabase" && !(await fin.session())) return signInCard(view);
    const snap = await fin.snapshot();
    if (location.hash.slice(1).split("/")[0] !== key) return; // moved on while loading
    const [id, query] = [sub.split("?")[0], sub];
    const pages = {
      fin_overview: () => overview(snap),
      sales_order: () => (id === "new" || Number(id) ? orderForm(snap, Number(id) || null) : orderList(snap)),
      sales_invoice: () => (id === "new" ? invoiceForm(snap, params(query)) : Number(id) ? invoiceView(snap, Number(id)) : invoiceList(snap)),
      payment_receipt: () => (id === "new" ? receiptForm(snap, params(query)) : receiptList(snap)),
      receivables: () => receivables(snap),
      payment_voucher: () => (id === "new" ? paymentForm(snap, params(query)) : paymentList(snap)),
      ledger: () => (id === "new" ? ledgerForm(snap, null) : id.startsWith("edit-") ? ledgerForm(snap, Number(id.slice(5))) : Number(id) ? statement(snap, Number(id), params(query)) : ledgerList(snap)),
      balance_sheet: () => report(snap, "balance_sheet", balanceSheet),
      profit_loss: () => report(snap, "profit_loss", profitLoss),
      trial_balance: () => report(snap, "trial_balance", trialBalance),
      cash_flow: () => report(snap, "cash_flow", cashFlow),
    };
    view.replaceChildren(...[pages[key]()].flat().filter(Boolean));
  } catch (error) {
    view.replaceChildren(header(key), box("tk-panel", el("p", `Could not load finance data: ${error.message}`, "tk-msg is-error")));
  }
}

/** Finance tiles on the main dashboard. */
export async function financeTiles(stats) {
  if (MODE === "supabase" && !(await fin.session())) return;
  const snap = await fin.snapshot();
  const open = snap.invoices.filter((i) => i.status === "POSTED" && i.balance > 0);
  const tile = (value, label, href, alert) => {
    const a = link(null, href, `tk-stat${alert ? " is-alert" : ""}`);
    a.append(el("b", value), el("span", label));
    stats.append(a);
  };
  const overdue = open.filter((i) => i.days_overdue > 0);
  tile(money0(open.reduce((s, i) => s + i.balance, 0)), "Receivables", "#receivables");
  tile(money0(overdue.reduce((s, i) => s + i.balance, 0)), `Overdue (${overdue.length} invoices)`, "#receivables", overdue.length > 0);
}

/** Clears the finance records (browser mode only). */
export const resetFinance = () => fin.reset?.();

function signInCard(view) {
  const form = el("form", null, "tk-panel co-form fin-signin");
  form.noValidate = true;
  const email = input("email", { type: "email", required: true, value: current.user?.email ?? "" });
  const password = input("password", { type: "password", required: true });
  const { actions, msg, save } = formActions("Sign in", "#dashboard");
  save.textContent = "Sign in to finance";
  form.append(el("h2", "Sign in to finance"), el("p", "Finance data is kept in Supabase. Sign in with the email and password your admin set up in Supabase Auth.", "co-count"),
    box("tk-grid", field("Email", email), field("Password", password)), actions);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!check([[email, email.value.trim() ? "" : "Enter your email."], [password, password.value ? "" : "Enter your password."]], msg)) return;
    save.disabled = true;
    try {
      await fin.signIn(email.value.trim(), password.value);
      go(location.hash.slice(1) || "fin_overview");
    } catch (error) {
      msg.className = "tk-msg is-error";
      msg.textContent = error.message;
      save.disabled = false;
    }
  });
  view.replaceChildren(box("tk-hello", el("h1", "Finance"), el("p", "Connected to Supabase.")), form);
}

// ------------------------------------------------------------------ Overview

// Voucher types: the browser books' and the schema's voucher_type_enum.
const TYPES = { SALES: "Invoice", SALES_INVOICE: "Invoice", RECEIPT: "Receipt", PAYMENT: "Payment", EXPENSE: "Expense", JOURNAL: "Journal", CONTRA: "Contra", OPENING: "Opening", SALES_RETURN: "Sales return", PURCHASE_INVOICE: "Purchase", PURCHASE_RETURN: "Purchase return", PAYROLL: "Payroll" };
const typeName = (type) => TYPES[type] ?? type;

function overview(snap) {
  const out = el("div", null, "fin-stack");
  const draw = () => {
    // The financial year set on the Company page; "this month" is its current (or last) month.
    const today = fyDay();
    const month = today.slice(0, 7);
    const fy = activeFy();
    const monthWord = today === dayOffset(0) ? "this month" : `in ${monthFmt.format(asDate(today))}`;
    const inv = snap.invoices.filter((i) => i.status === "POSTED" && inBranch(i));
    const rct = snap.receipts.filter((r) => r.status === "POSTED" && inBranch(r));
    const pay = snap.payments.filter((p) => p.status === "POSTED" && inBranch(p));
    const open = inv.filter((i) => i.balance > 0);
    const overdue = open.filter((i) => i.days_overdue > 0);
    const cashBank = snap.ledgers.filter((l) => isCashBank(snap, l) && (!branchFilter || !l.branch_id || l.branch_id === branchFilter));
    const unbilled = snap.trips.filter((t) => inBranch(t) && t.status === "DELIVERED" && Number(t.freight_amount) > 0 && t.freight_paid_by !== "COMPANY" && !snap.billedTrips.has(t.shipment_id));

    const stats = box("co-stats");
    const tile = (value, label, href, alert) => {
      const a = link(null, href, `tk-stat${alert ? " is-alert" : ""}`);
      a.append(el("b", value), el("span", label));
      stats.append(a);
    };
    tile(money0(inv.filter((i) => i.invoice_date.startsWith(month)).reduce((s, i) => s + i.total_amount, 0)), `Billed ${monthWord}`, "#sales_invoice");
    tile(money0(rct.filter((r) => r.receipt_date.startsWith(month)).reduce((s, r) => s + r.amount, 0)), `Received ${monthWord}`, "#payment_receipt");
    tile(money0(pay.filter((p) => p.payment_date.startsWith(month)).reduce((s, p) => s + p.amount, 0)), `Paid out ${monthWord}`, "#payment_voucher");
    tile(money0(open.reduce((s, i) => s + i.balance, 0)), "Receivables", "#receivables");
    tile(money0(overdue.reduce((s, i) => s + i.balance, 0)), `Overdue (${overdue.length})`, "#receivables", overdue.length > 0);
    tile(money0(cashBank.reduce((s, l) => s + ledgerBalance(snap, l.ledger_id, { branchId: branchFilter, to: today }), 0)), "Cash and bank", "#ledger");
    tile(String(unbilled.length), "Delivered trips not invoiced", "#sales_invoice/new", unbilled.length > 0);
    tile(String(snap.orders.filter((o) => inBranch(o) && ["OPEN", "IN_PROGRESS"].includes(o.status)).length), "Open orders", "#sales_order");

    // Branch-wise for the financial year
    const fyRows = snap.branches.filter((b) => !branchFilter || b.branch_id === branchFilter).map((b) => {
      const mine = (rows, date) => rows.filter((r) => r.status === "POSTED" && r.branch_id === b.branch_id && fyOf(r[date]) === fy);
      const billed = mine(snap.invoices, "invoice_date").reduce((s, i) => s + i.total_amount, 0);
      const received = mine(snap.receipts, "receipt_date").reduce((s, r) => s + r.amount + r.tds_amount, 0);
      const paid = mine(snap.payments, "payment_date").reduce((s, p) => s + p.amount, 0);
      const due = snap.invoices.filter((i) => i.status === "POSTED" && i.branch_id === b.branch_id).reduce((s, i) => s + i.balance, 0);
      const income = snap.entries.filter((e) => e.branch_id === b.branch_id && e.fy === fy && snap.group.get(snap.ledger.get(e.ledger_id)?.group_id)?.nature === "INCOME").reduce((s, e) => s + e.credit - e.debit, 0);
      const expense = snap.entries.filter((e) => e.branch_id === b.branch_id && e.fy === fy && snap.group.get(snap.ledger.get(e.ledger_id)?.group_id)?.nature === "EXPENSE").reduce((s, e) => s + e.debit - e.credit, 0);
      return { b, billed, received, paid, due, profit: income - expense };
    });
    const sum = (k) => fyRows.reduce((s, r) => s + r[k], 0);
    const branchPanel = panel(`Branches, financial year ${fy}`, table(
      [{ label: "Branch" }, { label: "Billed", num: true }, { label: "Received (incl. TDS)", num: true }, { label: "Paid out", num: true }, { label: "Receivable now", num: true }, { label: "Profit (income - expenses)", num: true }],
      fyRows.map((r) => [r.b.branch_name, money0(r.billed), money0(r.received), money0(r.paid), money0(r.due), money0(r.profit)]),
      fyRows.length > 1 ? ["Total", money0(sum("billed")), money0(sum("received")), money0(sum("paid")), money0(sum("due")), money0(sum("profit"))] : null,
    ));

    // Recent transactions
    const recent = snap.vouchers.filter((v) => !v.is_cancelled && inBranch(v)).sort((a, b) => b.voucher_date.localeCompare(a.voucher_date) || (b.seq ?? b.voucher_id) - (a.seq ?? a.voucher_id)).slice(0, 8);
    const amountOf = (v) => snap.entries.filter((e) => e.voucher_id === v.voucher_id).reduce((s, e) => s + e.debit, 0);
        const recentPanel = panel("Recent transactions", recent.length
      ? table([{ label: "Date" }, { label: "No." }, { label: "Type" }, { label: "Details" }, { label: "Amount", num: true }],
        recent.map((v) => [fmtDate(v.voucher_date), v.source_table === "sales_invoice" ? link(v.voucher_no, `#sales_invoice/${v.source_id}`) : v.voucher_no, typeName(v.voucher_type), v.narration ?? "-", money(amountOf(v))]))
      : el("p", "No transactions yet.", "tk-empty"));

    // Who owes the most overdue money
    const byParty = new Map();
    for (const i of overdue) byParty.set(i.party_id, (byParty.get(i.party_id) ?? 0) + i.balance);
    const top = [...byParty].sort((a, b) => b[1] - a[1]).slice(0, 6);
    const overduePanel = panel("Overdue customers", top.length
      ? table([{ label: "Customer" }, { label: "Overdue", num: true }, { label: "Oldest" }], top.map(([pid, amt]) => {
          const oldest = Math.max(...overdue.filter((i) => i.party_id === pid).map((i) => i.days_overdue));
          return [partyName(snap, pid), money(amt), pill(`${oldest} days`, oldest > 60 ? "is-off" : "is-warn")];
        }))
      : el("p", "No customer is overdue.", "tk-empty"));

    out.replaceChildren(stats, branchPanel, box("co-two", recentPanel, overduePanel));
  };
  const tools = box("co-tools fin-tools", branchPicker(snap, draw), link("New invoice", "#sales_invoice/new", "btn btn-accent"), link("Payment received", "#payment_receipt/new", "btn btn-dark"), link("Payment made", "#payment_voucher/new", "btn btn-ghost-dark"));
  draw();
  return [header("fin_overview"), tools, flashNote(), out];
}

// -------------------------------------------------------------------- Orders

const ORDER_STATUS = { OPEN: ["Open", "is-live"], IN_PROGRESS: ["In progress", "is-warn"], COMPLETED: ["Completed", "is-done"], CANCELLED: ["Cancelled", "is-off"] };
const RATE_BASIS = { TRIP: "Per trip", TONNE: "Per tonne", KM: "Per km" };
const VEHICLE_TYPES = { TRUCK: "Truck", TRAILER: "Tractor-trailer", CONTAINER: "Container carrier", MINI_TRUCK: "Mini truck", TEMPO: "Tempo", VAN: "Van" };

function listTools(snap, draw, { search, filter, addLabel, addHref }) {
  const s = el("input");
  s.type = "search";
  s.placeholder = search;
  s.setAttribute("aria-label", search);
  s.addEventListener("input", draw);
  let f = null;
  if (filter) {
    f = select("filter", Object.entries(filter.options), "", { blank: filter.blank });
    f.className = "tk-input fin-filter";
    f.setAttribute("aria-label", filter.blank);
    f.addEventListener("change", draw);
  }
  // Lists open on the financial year set on the Company page.
  const fy = select("fy", fyChoices(snap).map(([start, name]) => [fyOf(start), name]), activeFy(), { blank: "All years" });
  fy.className = "tk-input fin-filter";
  fy.setAttribute("aria-label", "Financial year");
  fy.addEventListener("change", draw);
  const count = el("span", null, "co-count");
  const tools = box("co-tools", branchPicker(snap, draw), fy, s, f, count);
  const head = box("tk-panel-head", tools, addHref ? link(addLabel, addHref, "btn btn-accent") : null);
  return { head, search: s, filter: f, count, words: () => s.value.trim().toLowerCase(), inFy: (date) => !fy.value || fyOf(date) === fy.value, fy: () => fy.value };
}

function orderList(snap) {
  const body = el("div");
  const tools = listTools(snap, () => draw(), { search: "Search orders", filter: { blank: "All statuses", options: Object.fromEntries(Object.entries(ORDER_STATUS).map(([k, v]) => [k, v[0]])) }, addLabel: "New order", addHref: "#sales_order/new" });
  const invoiced = (o) => snap.invoices.filter((i) => i.sales_order_id === o.sales_order_id && i.status === "POSTED").reduce((s, i) => s + i.taxable_amount, 0);
  const draw = () => {
    const rows = snap.orders.filter(inBranch).filter((o) => tools.inFy(o.order_date))
      .filter((o) => !tools.filter.value || o.status === tools.filter.value)
      .filter((o) => !tools.words() || [o.order_no, partyName(snap, o.party_id), o.from_city, o.to_city, o.customer_ref, o.goods_description].join(" ").toLowerCase().includes(tools.words()))
      .sort((a, b) => b.order_date.localeCompare(a.order_date) || b.sales_order_id - a.sales_order_id);
    tools.count.textContent = `${rows.length} orders`;
    body.replaceChildren(rows.length ? table(
      [{ label: "Order" }, { label: "Customer" }, { label: "Lane" }, { label: "Rate", num: true }, { label: "Value", num: true }, { label: "Billed", num: true }, { label: "Status" }, { label: "" }],
      rows.map((o) => {
        const billed = invoiced(o);
        const actions = el("span");
        if (o.status !== "CANCELLED" && o.status !== "COMPLETED") actions.append(link("Invoice", `#sales_invoice/new?order=${o.sales_order_id}`, "btn btn-dark co-row-btn"));
        actions.append(link("Edit", `#sales_order/${o.sales_order_id}`, "tk-link"));
        const no = box("fin-two-line", el("b", o.order_no), el("span", fmtDate(o.order_date)));
        return [no, partyName(snap, o.party_id), `${o.from_city} → ${o.to_city}`, `${money0(o.rate)}/${{ TRIP: "trip", TONNE: "t", KM: "km" }[o.rate_basis]} × ${o.quantity}`, money0(o.amount), money0(billed), pill(...ORDER_STATUS[o.status]), actions];
      }),
    ) : el("p", snap.orders.length ? "Nothing matches. Clear the search or filter." : "No orders yet. Add the first one.", "tk-empty"));
  };
  draw();
  const section = el("section", null, "tk-panel");
  section.append(tools.head, flashNote(), body);
  return [header("sales_order"), section];
}

function orderForm(snap, id) {
  const o = id ? snap.order.get(id) : null;
  if (id && !o) return [header("sales_order"), el("p", "That order no longer exists.", "tk-msg is-error")];
  const today = dayOffset(0);
  const f = {
    branch_id: select("branch_id", snap.branches.map((b) => [b.branch_id, b.branch_name]), o?.branch_id ?? branchFilter ?? current.user?.default_branch_id ?? snap.branches[0]?.branch_id, { blank: "Choose..." }),
    party_id: select("party_id", customers(snap).map((p) => [p.party_id, `${p.party_name} (${p.party_code})`]), o?.party_id, { blank: "Choose..." }),
    order_date: input("order_date", { type: "date", value: o?.order_date ?? today, required: true }),
    customer_ref: input("customer_ref", { value: o?.customer_ref, maxLength: 60, placeholder: "Customer PO number" }),
    from_city: input("from_city", { value: o?.from_city, required: true, maxLength: 100 }),
    to_city: input("to_city", { value: o?.to_city, required: true, maxLength: 100 }),
    vehicle_type: select("vehicle_type", Object.entries(VEHICLE_TYPES), o?.vehicle_type, { blank: "Any" }),
    goods_description: input("goods_description", { value: o?.goods_description, maxLength: 200 }),
    rate_basis: select("rate_basis", Object.entries(RATE_BASIS), o?.rate_basis ?? "TRIP"),
    rate: input("rate", { type: "number", value: o?.rate, min: 0, step: 0.01, required: true }),
    quantity: input("quantity", { type: "number", value: o?.quantity ?? 1, min: 0.01, step: 0.01, required: true }),
    valid_until: input("valid_until", { type: "date", value: o?.valid_until }),
    advance_terms: input("advance_terms", { value: o?.advance_terms, maxLength: 100, placeholder: "e.g. 50% advance, balance on delivery" }),
    status: select("status", Object.entries(ORDER_STATUS).map(([k, v]) => [k, v[0]]), o?.status ?? "OPEN"),
    remarks: input("remarks", { value: o?.remarks, maxLength: 500 }),
  };
  if (o) f.branch_id.disabled = true; // the number belongs to the branch
  const value = el("b", null, "fin-value");
  const showValue = () => {
    value.textContent = money(r2((num(f.rate) || 0) * (num(f.quantity) || 0)));
  };
  f.rate.addEventListener("input", showValue);
  f.quantity.addEventListener("input", showValue);
  showValue();
  const qtyLabel = () => ({ TRIP: "Number of trips", TONNE: "Tonnes", KM: "Kilometres" })[f.rate_basis.value];
  const qtyField = field(qtyLabel(), f.quantity);
  f.rate_basis.addEventListener("change", () => {
    qtyField.querySelector("label").textContent = qtyLabel();
  });

  const form = el("form", null, "tk-panel co-form");
  form.noValidate = true;
  const { actions, msg, save } = formActions(o ? "Save order" : "Add order", "#sales_order");
  form.append(
    el("h2", o ? `Order ${o.order_no}` : "New order"),
    box("tk-grid",
      field("Branch", f.branch_id, { hint: o ? null : "The order number comes from this branch's series." }), field("Customer", f.party_id), field("Order date", f.order_date),
      field("From city", f.from_city), field("To city", f.to_city), field("Customer PO / ref.", f.customer_ref, { optional: true }),
      field("Truck", f.vehicle_type, { optional: true }), field("Goods", f.goods_description, { optional: true }), field("Rate basis", f.rate_basis),
      field("Rate (₹)", f.rate), qtyField, box("tk-field fin-value-field", el("label", "Order value"), value),
      field("Valid until", f.valid_until, { optional: true }), field("Payment terms", f.advance_terms, { optional: true }), field("Status", f.status),
      field("Remarks", f.remarks, { optional: true, wide: true })),
    actions,
  );
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const ok = check([
      [f.branch_id, f.branch_id.value ? "" : "Choose the branch."],
      [f.party_id, f.party_id.value ? "" : "Choose the customer."],
      [f.order_date, f.order_date.value ? "" : "Choose the date."],
      [f.from_city, text(f.from_city) ? "" : "Enter the pickup city."],
      [f.to_city, text(f.to_city) ? "" : "Enter the delivery city."],
      [f.rate, num(f.rate) >= 0 && f.rate.value !== "" ? "" : "Enter the rate."],
      [f.quantity, num(f.quantity) > 0 ? "" : "Enter more than zero."],
      [f.valid_until, !f.valid_until.value || f.valid_until.value >= f.order_date.value ? "" : "Cannot be before the order date."],
    ], msg);
    if (!ok) return;
    save.disabled = true;
    const values = {
      branch_id: idOf(f.branch_id), party_id: idOf(f.party_id), order_date: f.order_date.value, customer_ref: text(f.customer_ref), from_city: text(f.from_city), to_city: text(f.to_city),
      vehicle_type: f.vehicle_type.value || null, goods_description: text(f.goods_description), rate_basis: f.rate_basis.value, rate: num(f.rate), quantity: num(f.quantity),
      valid_until: f.valid_until.value || null, advance_terms: text(f.advance_terms), status: f.status.value, remarks: text(f.remarks),
    };
    if (o) delete values.branch_id;
    try {
      await fin.saveOrder(values, id);
      go("sales_order", o ? `Order ${o.order_no} saved.` : "Order added.");
    } catch (error) {
      msg.className = "tk-msg is-error";
      msg.textContent = error.message;
      save.disabled = false;
    }
  });
  return [header("sales_order"), form];
}

// ------------------------------------------------------------------ Invoices

function invoiceList(snap) {
  const body = el("div");
  const STATES = { OPEN: "Not fully paid", OVERDUE: "Overdue", PAID: "Paid", CANCELLED: "Cancelled" };
  const tools = listTools(snap, () => draw(), { search: "Search invoices", filter: { blank: "All invoices", options: STATES }, addLabel: "New invoice", addHref: "#sales_invoice/new" });
  const draw = () => {
    const want = tools.filter.value;
    const rows = snap.invoices.filter(inBranch).filter((i) => tools.inFy(i.invoice_date))
      .filter((i) => !want || (want === "CANCELLED" ? i.status === "CANCELLED" : i.status === "POSTED" && (want === "PAID" ? i.balance <= 0 : want === "OVERDUE" ? i.balance > 0 && i.days_overdue > 0 : i.balance > 0)))
      .filter((i) => !tools.words() || [i.invoice_no, partyName(snap, i.party_id), i.remarks].join(" ").toLowerCase().includes(tools.words()))
      .sort((a, b) => b.invoice_date.localeCompare(a.invoice_date) || b.invoice_id - a.invoice_id);
    tools.count.textContent = `${rows.length} invoices`;
    const live = rows.filter((i) => i.status === "POSTED");
    body.replaceChildren(rows.length ? table(
      [{ label: "Invoice no." }, { label: "Date" }, { label: "Customer" }, { label: "Taxable", num: true }, { label: "GST", num: true }, { label: "Total", num: true }, { label: "Balance", num: true }, { label: "Due" }, { label: "Status" }, { label: "" }],
      rows.map((i) => {
        const actions = el("span");
        if (i.status === "POSTED" && i.balance > 0) actions.append(link("Receive", `#payment_receipt/new?invoice=${i.invoice_id}`, "btn btn-dark co-row-btn"));
        actions.append(link("View", `#sales_invoice/${i.invoice_id}`, "tk-link"));
        return [link(i.invoice_no, `#sales_invoice/${i.invoice_id}`), fmtDate(i.invoice_date), partyName(snap, i.party_id), money(i.taxable_amount), money(i.cgst_amount + i.sgst_amount + i.igst_amount), money(i.total_amount), money(i.status === "POSTED" ? i.balance : 0), fmtDate(i.due_date), pill(...invoiceState(i)), actions];
      }),
      ["Total", "", "", money(live.reduce((s, i) => s + i.taxable_amount, 0)), money(live.reduce((s, i) => s + i.cgst_amount + i.sgst_amount + i.igst_amount, 0)), money(live.reduce((s, i) => s + i.total_amount, 0)), money(live.reduce((s, i) => s + i.balance, 0)), "", "", ""],
    ) : el("p", snap.invoices.length ? "Nothing matches. Clear the search or filter." : "No invoices yet. Create the first one.", "tk-empty"));
  };
  draw();
  const section = el("section", null, "tk-panel");
  section.append(tools.head, flashNote(), body);
  return [header("sales_invoice"), section];
}

function invoiceForm(snap, query) {
  const order = query.get("order") ? snap.order.get(Number(query.get("order"))) : null;
  const tripParam = query.get("trip") ? snap.trip.get(Number(query.get("trip"))) : null;
  const startParty = order?.party_id ?? tripParam?.party_id ?? null;
  const startBranch = order?.branch_id ?? tripParam?.branch_id ?? branchFilter ?? current.user?.default_branch_id ?? snap.branches[0]?.branch_id;
  const f = {
    branch_id: select("branch_id", snap.branches.map((b) => [b.branch_id, `${b.branch_name} (${b.branch_code})`]), startBranch, { blank: "Choose..." }),
    party_id: select("party_id", customers(snap).map((p) => [p.party_id, `${p.party_name} (${p.party_code})`]), startParty, { blank: "Choose..." }),
    invoice_date: input("invoice_date", { type: "date", value: dayOffset(0), required: true, max: dayOffset(0) }),
    gst_mode: select("gst_mode", Object.entries(GST_MODES).map(([k, v]) => [k, v.label]), "RCM"),
    place_of_supply: input("place_of_supply", { maxLength: 2, placeholder: "33" }),
    sales_order_id: select("sales_order_id", [], null, { blank: "None" }),
    remarks: input("remarks", { maxLength: 500 }),
  };
  let lines = []; // {shipment_id?, line_type, description, quantity, rate}
  const tripsBox = el("div");
  const linesBox = el("div");
  const totalsBox = el("div", null, "fin-totals");
  const dueNote = el("span", null, "hint");

  const party = () => snap.party.get(idOf(f.party_id));
  const branch = () => snap.branch.get(idOf(f.branch_id));

  const fillOrders = () => {
    const keep = f.sales_order_id.value;
    f.sales_order_id.replaceChildren(new Option("None", ""), ...snap.orders.filter((o) => o.party_id === idOf(f.party_id) && !["CANCELLED", "COMPLETED"].includes(o.status)).map((o) => new Option(`${o.order_no} · ${o.from_city} → ${o.to_city}`, o.sales_order_id)));
    f.sales_order_id.value = [...f.sales_order_id.options].some((op) => op.value === keep) ? keep : "";
  };
  const onParty = () => {
    const p = party();
    f.place_of_supply.value = p?.state_code ?? branch()?.state_code ?? "";
    // GTA: a GST-registered customer usually pays tax under reverse charge; others are charged 5% forward.
    f.gst_mode.value = p?.tax_number ? "RCM" : "FCM5";
    lines = lines.filter((l) => !l.shipment_id);
    fillOrders();
    drawTrips();
    drawLines();
  };

  const drawTrips = () => {
    const p = party();
    if (!p) return tripsBox.replaceChildren(el("p", "Choose a customer to see their trips that are not invoiced yet.", "tk-empty"));
    const trips = snap.trips.filter((t) => t.party_id === p.party_id && t.status !== "CANCELLED" && !snap.billedTrips.has(t.shipment_id))
      .sort((a, b) => a.shipment_date.localeCompare(b.shipment_date));
    if (!trips.length) return tripsBox.replaceChildren(el("p", "No trips of this customer are waiting to be invoiced. Add a charge line below.", "tk-empty"));
    tripsBox.replaceChildren(table(
      [{ label: "" }, { label: "Trip" }, { label: "Date" }, { label: "Lane" }, { label: "Goods" }, { label: "Status" }, { label: "Freight", num: true }],
      trips.map((t) => {
        const tick = el("input");
        tick.type = "checkbox";
        tick.checked = lines.some((l) => l.shipment_id === t.shipment_id);
        tick.setAttribute("aria-label", `Bill trip ${t.shipment_no}`);
        tick.addEventListener("change", () => {
          if (tick.checked) lines.push({ shipment_id: t.shipment_id, line_type: "FREIGHT", description: tripLine(t), quantity: 1, rate: Number(t.freight_amount) || 0 });
          else lines = lines.filter((l) => l.shipment_id !== t.shipment_id);
          drawLines();
        });
        return [tick, t.shipment_no, fmtDate(t.shipment_date), `${t.from_city ?? "-"} → ${t.to_city ?? "-"}`, t.goods_description ?? "-", t.status === "DELIVERED" ? pill("Delivered", "is-done") : pill({ PLANNED: "Planned", LOADING: "Loading", IN_TRANSIT: "In transit", UNLOADING: "Unloading" }[t.status] ?? t.status, "is-live"), money(t.freight_amount)];
      }),
    ));
  };

  const LINE_TYPES = { FREIGHT: "Freight", DETENTION: "Detention", LOADING: "Loading / unloading", OTHER: "Other" };
  const drawLines = () => {
    if (!lines.length) {
      linesBox.replaceChildren(el("p", "No lines yet. Tick trips above or add a charge.", "tk-empty"));
      drawTotals();
      return;
    }
    const rows = lines.map((l, i) => {
      const type = select(`type${i}`, Object.entries(LINE_TYPES), l.line_type);
      type.className = "tk-input fin-cell";
      type.disabled = Boolean(l.shipment_id);
      type.addEventListener("change", () => (l.line_type = type.value));
      const desc = input(`desc${i}`, { value: l.description, maxLength: 250 });
      desc.className = "tk-input fin-cell fin-desc";
      desc.setAttribute("aria-label", "Description");
      desc.addEventListener("input", () => (l.description = desc.value));
      const qty = input(`qty${i}`, { type: "number", value: l.quantity, min: 0.01, step: 0.01 });
      qty.className = "tk-input fin-cell fin-num";
      qty.setAttribute("aria-label", "Quantity");
      const rate = input(`rate${i}`, { type: "number", value: l.rate, min: 0, step: 0.01 });
      rate.className = "tk-input fin-cell fin-num";
      rate.setAttribute("aria-label", "Rate");
      const amount = el("span", money(r2(l.quantity * l.rate)));
      const update = () => {
        l.quantity = Number(qty.value) || 0;
        l.rate = Number(rate.value) || 0;
        amount.textContent = money(r2(l.quantity * l.rate));
        drawTotals();
      };
      qty.addEventListener("input", update);
      rate.addEventListener("input", update);
      const remove = button("Remove", "tk-link", () => {
        lines.splice(i, 1);
        drawTrips();
        drawLines();
      });
      return [type, desc, qty, rate, amount, remove];
    });
    linesBox.replaceChildren(table([{ label: "Type" }, { label: "Description" }, { label: "Qty" }, { label: "Rate (₹)" }, { label: "Amount", num: true }, { label: "" }], rows));
    drawTotals();
  };

  const drawTotals = () => {
    const b = branch();
    const t = invoiceTotals(lines, f.gst_mode.value, b?.state_code ?? "33", f.place_of_supply.value.trim() || b?.state_code);
    const row = (label, value, strong) => box(`fin-total-row${strong ? " is-grand" : ""}`, el("span", label), el("b", value));
    const rate = GST_MODES[f.gst_mode.value].rate;
    totalsBox.replaceChildren(...[
      row("Taxable value", money(t.taxable)),
      ...(rate ? (t.igst ? [row(`IGST ${rate}%`, money(t.igst))] : [row(`CGST ${rate / 2}%`, money(t.cgst)), row(`SGST ${rate / 2}%`, money(t.sgst))]) : []),
      f.gst_mode.value === "RCM" ? el("p", `GST of ${money((t.taxable * 5) / 100)} (5%) is payable by the customer under reverse charge.`, "hint") : null,
      t.roundOff ? row("Round off", money(t.roundOff)) : null,
      row("Invoice total", money(t.total), true),
    ].filter(Boolean));
    const p = party();
    dueNote.textContent = p ? `Due ${p.credit_days ?? 0} days after the invoice date (customer's credit days).` : "";
  };

  f.party_id.addEventListener("change", onParty);
  f.branch_id.addEventListener("change", drawTotals);
  f.gst_mode.addEventListener("change", drawTotals);
  f.place_of_supply.addEventListener("input", drawTotals);
  f.party_id.addEventListener("change", drawTotals);
  f.sales_order_id.addEventListener("change", () => {
    const o = snap.order.get(idOf(f.sales_order_id));
    if (o && !lines.length) {
      lines.push({ line_type: "FREIGHT", description: `Freight ${o.from_city} to ${o.to_city}${o.goods_description ? `, ${o.goods_description}` : ""}${o.customer_ref ? ` (PO ${o.customer_ref})` : ""}`, quantity: o.rate_basis === "TRIP" ? 1 : o.quantity, rate: o.rate });
      drawLines();
    }
  });

  // Start
  if (startParty) onParty();
  else {
    drawTrips();
    drawLines();
  }
  if (order) {
    f.sales_order_id.value = String(order.sales_order_id);
    f.sales_order_id.dispatchEvent(new Event("change"));
  }
  if (tripParam && !lines.some((l) => l.shipment_id === tripParam.shipment_id)) {
    lines.push({ shipment_id: tripParam.shipment_id, line_type: "FREIGHT", description: tripLine(tripParam), quantity: 1, rate: Number(tripParam.freight_amount) || 0 });
    drawTrips();
    drawLines();
  }

  const addLine = button("Add charge", "btn btn-ghost-dark", () => {
    lines.push({ line_type: "OTHER", description: "", quantity: 1, rate: 0 });
    drawLines();
    linesBox.querySelector("tbody tr:last-child .fin-desc")?.focus();
  });

  const form = el("form", null, "tk-panel co-form");
  form.noValidate = true;
  const { actions, msg, save } = formActions("Save and post invoice", "#sales_invoice");
  const pos = field("Place of supply (state code)", f.place_of_supply, { hint: "From the customer's billing address. Same as the branch: CGST + SGST, else IGST." });
  form.append(
    el("h2", "New invoice"),
    box("tk-grid",
      field("Branch", f.branch_id, { hint: "The invoice number comes from this branch's series." }), field("Customer", f.party_id), (() => {
        const d = field("Invoice date", f.invoice_date);
        d.append(dueNote);
        return d;
      })(),
      field("GST", f.gst_mode), pos, field("Against order", f.sales_order_id, { optional: true }),
      field("Remarks", f.remarks, { optional: true, wide: true })),
    el("h3", "Trips to bill", "fin-h3"), tripsBox,
    box("fin-lines-head", el("h3", "Invoice lines", "fin-h3"), addLine), linesBox,
    totalsBox, actions,
  );
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const pairs = [
      [f.branch_id, f.branch_id.value ? "" : "Choose the branch."],
      [f.party_id, f.party_id.value ? "" : "Choose the customer."],
      [f.invoice_date, !f.invoice_date.value ? "Choose the date." : f.invoice_date.value > dayOffset(0) ? "An invoice cannot be dated in the future." : ""],
      [f.place_of_supply, /^\d{2}$/.test(f.place_of_supply.value.trim()) ? "" : "Enter the 2-digit state code."],
    ];
    if (!check(pairs, msg)) return;
    const bad = lines.findIndex((l) => !l.description.trim() || !(l.quantity > 0) || !(l.rate >= 0));
    if (!lines.length || bad >= 0 || r2(lines.reduce((s, l) => s + l.quantity * l.rate, 0)) <= 0) {
      msg.className = "tk-msg is-error";
      msg.textContent = !lines.length ? "Add at least one line." : bad >= 0 ? `Line ${bad + 1} needs a description, a quantity above zero and a rate.` : "The invoice total must be more than zero.";
      return;
    }
    save.disabled = true;
    try {
      const id = await fin.createInvoice({
        branch_id: idOf(f.branch_id), party_id: idOf(f.party_id), invoice_date: f.invoice_date.value, gst_mode: f.gst_mode.value, place_of_supply: f.place_of_supply.value.trim(),
        sales_order_id: idOf(f.sales_order_id), remarks: text(f.remarks),
        lines: lines.map((l) => ({ shipment_id: l.shipment_id ?? null, line_type: l.line_type, description: l.description.trim(), quantity: l.quantity, rate: l.rate })),
      });
      go(`sales_invoice/${id}`, "Invoice saved and posted to the ledger.");
    } catch (error) {
      msg.className = "tk-msg is-error";
      msg.textContent = error.message;
      save.disabled = false;
    }
  });
  return [header("sales_invoice"), form];
}

function invoiceView(snap, id) {
  const inv = snap.invoice.get(id);
  if (!inv) return [header("sales_invoice"), el("p", "That invoice no longer exists.", "tk-msg is-error")];
  const b = snap.branch.get(inv.branch_id);
  const p = snap.party.get(inv.party_id);
  const company = portalDb.rows("company")[0]?.company_name ?? "GlobeExpress";
  const lines = snap.lines.filter((l) => l.invoice_id === id);
  const rate = GST_MODES[inv.gst_mode].rate;
  const receipts = snap.allocations.filter((a) => a.invoice_id === id).map((a) => ({ a, r: snap.receipts.find((r) => r.receipt_id === a.receipt_id) })).filter((x) => x.r);

  const tools = box("co-tools no-print fin-doc-tools",
    link("All invoices", "#sales_invoice", "btn btn-ghost-dark"),
    button("Print", "btn btn-dark", () => window.print()),
    inv.status === "POSTED" && inv.balance > 0 ? link("Record payment", `#payment_receipt/new?invoice=${id}`, "btn btn-accent") : null,
    inv.status === "POSTED" ? button("Cancel invoice", "tk-link fin-danger", async () => {
      if (!confirm(`Cancel invoice ${inv.invoice_no}? Its ledger entry is reversed and its trips can be billed again. The number is not reused.`)) return;
      try {
        await fin.cancel("sales_invoice", id);
        go(`sales_invoice/${id}`, `Invoice ${inv.invoice_no} cancelled.`);
      } catch (error) {
        alert(error.message);
      }
    }) : null,
  );

  const addr = (a) => [a?.address_line1, a?.address_line2, a?.city, a?.pincode].filter(Boolean).join(", ");
  const doc = el("article", null, "tk-panel fin-doc");
  doc.append(...[
    box("fin-doc-head",
      box("", el("h2", company), el("p", `${b?.branch_name ?? ""}${addr(b) ? ` · ${addr(b)}` : ""}`), el("p", `GSTIN: ${b?.tax_number ?? "-"} · State code ${b?.state_code ?? "-"}`)),
      box("fin-doc-title", el("h3", inv.status === "CANCELLED" ? "Tax invoice (cancelled)" : "Tax invoice"), el("p", inv.invoice_no), el("p", `Date: ${fmtDate(inv.invoice_date)}`), el("p", `Due: ${fmtDate(inv.due_date)}`))),
    box("fin-doc-parties",
      box("", el("span", "Bill to", "fin-doc-label"), el("b", p?.party_name ?? "-"), el("p", addr(p?.billing) || "-"), el("p", `GSTIN: ${p?.tax_number ?? "Unregistered"}`)),
      box("", el("span", "Place of supply", "fin-doc-label"), el("b", `State code ${inv.place_of_supply}`), el("p", `Reverse charge: ${inv.gst_mode === "RCM" ? "Yes" : "No"}`),
        inv.sales_order_id ? el("p", `Order: ${snap.order.get(inv.sales_order_id)?.order_no ?? "-"}`) : null)),
    table([{ label: "#" }, { label: "Description" }, { label: "SAC" }, { label: "Qty", num: true }, { label: "Rate", num: true }, { label: "Amount", num: true }],
      lines.map((l, i) => [String(i + 1), l.description, l.sac_code, String(l.quantity), money(l.rate), money(l.amount)])),
    box("fin-totals fin-doc-totals",
      ...[["Taxable value", inv.taxable_amount], ...(inv.cgst_amount ? [[`CGST ${rate / 2}%`, inv.cgst_amount], [`SGST ${rate / 2}%`, inv.sgst_amount]] : []), ...(inv.igst_amount ? [[`IGST ${rate}%`, inv.igst_amount]] : []), ...(inv.round_off ? [["Round off", inv.round_off]] : [])]
        .map(([l, v]) => box("fin-total-row", el("span", l), el("b", money(v)))),
      box("fin-total-row is-grand", el("span", "Total"), el("b", money(inv.total_amount)))),
    el("p", inWords(inv.total_amount), "fin-words"),
    inv.gst_mode === "RCM" ? el("p", "GST on this service is payable by the recipient under reverse charge (notification 13/2017-CT(Rate)).", "fin-note") : null,
    inv.remarks ? el("p", `Remarks: ${inv.remarks}`, "fin-note") : null,
    box("fin-doc-sign", el("span", `For ${company}`), el("span", "Authorised signatory")),
  ].filter(Boolean));

  const paidPanel = panel("Payments against this invoice", receipts.length
    ? table([{ label: "Receipt" }, { label: "Date" }, { label: "Mode" }, { label: "Reference" }, { label: "Set off", num: true }, { label: "Status" }],
      receipts.map(({ a, r }) => [r.receipt_no, fmtDate(r.receipt_date), PAY_MODES[r.mode], r.reference_no ?? "-", money(a.amount), r.status === "POSTED" ? pill("Posted", "is-done") : pill("Cancelled", "is-off")]),
      ["", "", "", "Balance due", money(inv.status === "POSTED" ? inv.balance : 0), ""])
    : el("p", inv.status === "POSTED" ? `Nothing received yet. Balance due ${money(inv.balance)}.` : "Cancelled.", "tk-empty"));
  paidPanel.classList.add("no-print");

  return [box("tk-hello no-print", el("h1", `Invoice ${inv.invoice_no}`), el("p", `${p?.party_name ?? ""} · ${branchName(snap, inv.branch_id)}`)), tools, flashNote(), doc, paidPanel];
}

// -------------------------------------------------------- Payments received

function receiptList(snap) {
  const body = el("div");
  const tools = listTools(snap, () => draw(), { search: "Search receipts", filter: { blank: "All modes", options: PAY_MODES }, addLabel: "Record payment", addHref: "#payment_receipt/new" });
  const draw = () => {
    const rows = snap.receipts.filter(inBranch).filter((r) => tools.inFy(r.receipt_date))
      .filter((r) => !tools.filter.value || r.mode === tools.filter.value)
      .filter((r) => !tools.words() || [r.receipt_no, partyName(snap, r.party_id), r.reference_no, r.remarks].join(" ").toLowerCase().includes(tools.words()))
      .sort((a, b) => b.receipt_date.localeCompare(a.receipt_date) || b.receipt_id - a.receipt_id);
    tools.count.textContent = `${rows.length} receipts`;
    const allocated = (r) => snap.allocations.filter((a) => a.receipt_id === r.receipt_id).reduce((s, a) => s + a.amount, 0);
    const live = rows.filter((r) => r.status === "POSTED");
    body.replaceChildren(rows.length ? table(
      [{ label: "Receipt no." }, { label: "Date" }, { label: "Customer" }, { label: "Mode" }, { label: "Into" }, { label: "Reference" }, { label: "Amount", num: true }, { label: "TDS", num: true }, { label: "Advance (not set off)", num: true }, { label: "Status" }, { label: "" }],
      rows.map((r) => [r.receipt_no, fmtDate(r.receipt_date), partyName(snap, r.party_id), PAY_MODES[r.mode], snap.ledger.get(r.deposit_ledger_id)?.ledger_name ?? "-", r.reference_no ?? "-", money(r.amount), money(r.tds_amount), money(r2(r.amount + r.tds_amount - allocated(r))),
        r.status === "POSTED" ? pill("Posted", "is-done") : pill("Cancelled", "is-off"),
        r.status === "POSTED" ? button("Cancel", "tk-link", () => cancelDoc("payment_receipt", r.receipt_id, `receipt ${r.receipt_no}`, "payment_receipt")) : ""]),
      ["Total", "", "", "", "", "", money(live.reduce((s, r) => s + r.amount, 0)), money(live.reduce((s, r) => s + r.tds_amount, 0)), "", "", ""],
    ) : el("p", snap.receipts.length ? "Nothing matches. Clear the search or filter." : "No payments received yet.", "tk-empty"));
  };
  draw();
  const section = el("section", null, "tk-panel");
  section.append(tools.head, flashNote(), body);
  return [header("payment_receipt"), section];
}

async function cancelDoc(table, id, what, back) {
  if (!confirm(`Cancel ${what}? Its ledger entry is reversed. The number is not reused.`)) return;
  try {
    await fin.cancel(table, id);
    go(back, `${what[0].toUpperCase()}${what.slice(1)} cancelled.`);
  } catch (error) {
    alert(error.message);
  }
}

function receiptForm(snap, query) {
  const inv = query.get("invoice") ? snap.invoice.get(Number(query.get("invoice"))) : null;
  const startBranch = inv?.branch_id ?? branchFilter ?? current.user?.default_branch_id ?? snap.branches[0]?.branch_id;
  const f = {
    branch_id: select("branch_id", snap.branches.map((b) => [b.branch_id, b.branch_name]), startBranch, { blank: "Choose..." }),
    party_id: select("party_id", customers(snap).map((p) => [p.party_id, `${p.party_name} (${p.party_code})`]), inv?.party_id, { blank: "Choose..." }),
    receipt_date: input("receipt_date", { type: "date", value: dayOffset(0), max: dayOffset(0) }),
    mode: select("mode", Object.entries(PAY_MODES), "NEFT"),
    deposit_ledger_id: select("deposit_ledger_id", [], null),
    amount: input("amount", { type: "number", min: 0.01, step: 0.01, value: inv ? inv.balance : "" }),
    tds_amount: input("tds_amount", { type: "number", min: 0, step: 0.01, value: 0 }),
    reference_no: input("reference_no", { maxLength: 60, placeholder: "UTR / cheque no." }),
    reference_date: input("reference_date", { type: "date" }),
    remarks: input("remarks", { maxLength: 500 }),
  };
  const fillDeposit = () => {
    const keep = f.deposit_ledger_id.value;
    const list = cashBankFor(snap, idOf(f.branch_id));
    f.deposit_ledger_id.replaceChildren(...list.map((l) => new Option(l.ledger_name, l.ledger_id)));
    const wantCash = f.mode.value === "CASH";
    const pick = list.find((l) => String(l.ledger_id) === keep && (snap.group.get(l.group_id).group_name === "Cash-in-Hand") === wantCash)
      ?? list.find((l) => (snap.group.get(l.group_id).group_name === "Cash-in-Hand") === wantCash && l.branch_id === idOf(f.branch_id))
      ?? list.find((l) => (snap.group.get(l.group_id).group_name === "Cash-in-Hand") === wantCash) ?? list[0];
    if (pick) f.deposit_ledger_id.value = String(pick.ledger_id);
  };
  f.branch_id.addEventListener("change", fillDeposit);
  f.mode.addEventListener("change", fillDeposit);
  fillDeposit();

  let alloc = new Map(); // invoice_id -> amount
  const allocBox = el("div");
  const allocNote = el("p", null, "fin-alloc-note");
  const received = () => r2((num(f.amount) || 0) + (num(f.tds_amount) || 0));
  const openInvoices = () => snap.invoices.filter((i) => i.party_id === idOf(f.party_id) && i.status === "POSTED" && i.balance > 0).sort((a, b) => a.invoice_date.localeCompare(b.invoice_date) || a.invoice_id - b.invoice_id);
  const autoAllocate = () => {
    let left = received();
    alloc = new Map();
    for (const i of openInvoices()) {
      if (left <= 0) break;
      const take = r2(Math.min(left, i.balance));
      alloc.set(i.invoice_id, take);
      left = r2(left - take);
    }
    drawAlloc();
  };
  const showNote = () => {
    const used = r2([...alloc.values()].reduce((s, v) => s + v, 0));
    const left = r2(received() - used);
    allocNote.className = `fin-alloc-note${left < 0 ? " is-error" : ""}`;
    allocNote.textContent = left < 0 ? `Set off ${money(used)} is ${money(-left)} more than received (amount + TDS).`
      : `Received with TDS ${money(received())} · set off ${money(used)} · ${left > 0 ? `${money(left)} kept as an advance for this customer` : "fully set off"}.`;
  };
  const drawAlloc = () => {
    const list = openInvoices();
    if (!idOf(f.party_id)) {
      allocBox.replaceChildren(el("p", "Choose a customer to see their open invoices.", "tk-empty"));
      allocNote.textContent = "";
      return;
    }
    if (!list.length) {
      allocBox.replaceChildren(el("p", "This customer has no open invoices. The money is kept as an advance.", "tk-empty"));
      alloc = new Map();
      showNote();
      return;
    }
    allocBox.replaceChildren(table(
      [{ label: "Invoice" }, { label: "Date" }, { label: "Due" }, { label: "Total", num: true }, { label: "Balance", num: true }, { label: "Set off now", num: true }],
      list.map((i) => {
        const amt = input(`alloc${i.invoice_id}`, { type: "number", min: 0, max: i.balance, step: 0.01, value: alloc.get(i.invoice_id) ?? "" });
        amt.className = "tk-input fin-cell fin-num";
        amt.setAttribute("aria-label", `Set off against ${i.invoice_no}`);
        amt.addEventListener("input", () => {
          const v = Number(amt.value) || 0;
          if (v > 0) alloc.set(i.invoice_id, r2(v));
          else alloc.delete(i.invoice_id);
          amt.classList.toggle("has-error", v > i.balance);
          showNote();
        });
        return [i.invoice_no, fmtDate(i.invoice_date), i.days_overdue > 0 ? pill(`${i.days_overdue}d overdue`, "is-off") : fmtDate(i.due_date), money(i.total_amount), money(i.balance), amt];
      }),
    ));
    showNote();
  };
  f.party_id.addEventListener("change", autoAllocate);
  f.amount.addEventListener("input", showNote);
  f.tds_amount.addEventListener("input", showNote);
  if (inv) alloc.set(inv.invoice_id, inv.balance);
  drawAlloc();

  const form = el("form", null, "tk-panel co-form");
  form.noValidate = true;
  const { actions, msg, save } = formActions("Save receipt", "#payment_receipt");
  form.append(
    el("h2", "Payment received"),
    box("tk-grid",
      field("Branch", f.branch_id), field("Customer", f.party_id), field("Date received", f.receipt_date),
      field("Mode", f.mode), field("Deposited into", f.deposit_ledger_id), field("Reference", f.reference_no, { hint: "Needed unless paid in cash." }),
      field("Amount received (₹)", f.amount, { hint: "Money that came in, after TDS." }), field("TDS deducted (₹)", f.tds_amount, { hint: "Usually 1% or 2% under section 194C." }), field("Reference date", f.reference_date, { optional: true }),
      field("Remarks", f.remarks, { optional: true, wide: true })),
    box("fin-lines-head", el("h3", "Set off against invoices", "fin-h3"), button("Set off oldest first", "btn btn-ghost-dark", autoAllocate)),
    allocBox, allocNote, actions,
  );
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const ok = check([
      [f.branch_id, f.branch_id.value ? "" : "Choose the branch."],
      [f.party_id, f.party_id.value ? "" : "Choose the customer."],
      [f.receipt_date, !f.receipt_date.value ? "Choose the date." : f.receipt_date.value > dayOffset(0) ? "Cannot be in the future." : ""],
      [f.deposit_ledger_id, f.deposit_ledger_id.value ? "" : "Add a cash or bank ledger first."],
      [f.amount, num(f.amount) > 0 ? "" : "Enter the amount received."],
      [f.tds_amount, (num(f.tds_amount) ?? 0) >= 0 && (num(f.tds_amount) ?? 0) < (num(f.amount) || 0) ? "" : "TDS must be zero or less than the amount."],
      [f.reference_no, f.mode.value === "CASH" || text(f.reference_no) ? "" : "Enter the UTR or cheque number."],
    ], msg);
    if (!ok) return;
    const overBalance = openInvoices().find((i) => (alloc.get(i.invoice_id) ?? 0) > i.balance);
    const used = r2([...alloc.values()].reduce((s, v) => s + v, 0));
    if (overBalance || used > received()) {
      msg.className = "tk-msg is-error";
      msg.textContent = overBalance ? `More than the balance is set off against ${overBalance.invoice_no}.` : "More is set off than was received.";
      return;
    }
    save.disabled = true;
    try {
      await fin.createReceipt({
        branch_id: idOf(f.branch_id), party_id: idOf(f.party_id), receipt_date: f.receipt_date.value, mode: f.mode.value, deposit_ledger_id: idOf(f.deposit_ledger_id),
        amount: num(f.amount), tds_amount: num(f.tds_amount) ?? 0, reference_no: text(f.reference_no), reference_date: f.reference_date.value || null, remarks: text(f.remarks),
        allocations: [...alloc].filter(([, v]) => v > 0).map(([invoice_id, amount]) => ({ invoice_id, amount })),
      });
      go(inv ? `sales_invoice/${inv.invoice_id}` : "payment_receipt", `Payment of ${money(num(f.amount))} from ${partyName(snap, idOf(f.party_id))} recorded.`);
    } catch (error) {
      msg.className = "tk-msg is-error";
      msg.textContent = error.message;
      save.disabled = false;
    }
  });
  return [header("payment_receipt"), form];
}

// --------------------------------------------------------------- Receivables

function receivables(snap) {
  const out = el("div", null, "fin-stack");
  const draw = () => {
    const open = snap.invoices.filter((i) => i.status === "POSTED" && i.balance > 0 && inBranch(i));
    const advances = new Map();
    for (const r of snap.receipts.filter((x) => x.status === "POSTED" && inBranch(x))) {
      const set = snap.allocations.filter((a) => a.receipt_id === r.receipt_id).reduce((s, a) => s + a.amount, 0);
      const left = r2(r.amount + r.tds_amount - set);
      if (left > 0) advances.set(r.party_id, r2((advances.get(r.party_id) ?? 0) + left));
    }
    const buckets = [["Not due", (d) => d === 0], ["1-30 days", (d) => d >= 1 && d <= 30], ["31-60", (d) => d >= 31 && d <= 60], ["61-90", (d) => d >= 61 && d <= 90], ["Over 90", (d) => d > 90]];
    const partyIds = [...new Set([...open.map((i) => i.party_id), ...advances.keys()])];
    const rows = partyIds.map((pid) => {
      const mine = open.filter((i) => i.party_id === pid);
      const b = buckets.map(([, test]) => mine.filter((i) => test(i.days_overdue)).reduce((s, i) => s + i.balance, 0));
      const due = b.reduce((s, v) => s + v, 0);
      const adv = advances.get(pid) ?? 0;
      return { pid, count: mine.length, b, due, adv, net: due - adv };
    }).sort((a, b) => b.net - a.net);
    const totals = buckets.map((_, k) => rows.reduce((s, r) => s + r.b[k], 0));
    const ledgerHref = (pid) => {
      const l = snap.ledgerOfParty.get(pid);
      return l ? `#ledger/${l.ledger_id}` : "#receivables";
    };
    const partyPanel = panel("By customer", rows.length ? table(
      [{ label: "Customer" }, { label: "Open invoices", num: true }, ...buckets.map(([l]) => ({ label: l, num: true })), { label: "Advance", num: true }, { label: "Net receivable", num: true }, { label: "Credit limit" }],
      rows.map((r) => {
        const p = snap.party.get(r.pid);
        const limit = Number(p?.credit_limit) || 0;
        return [link(p?.party_name ?? "-", ledgerHref(r.pid)), String(r.count), ...r.b.map((v) => (v ? money0(v) : "-")), r.adv ? money0(r.adv) : "-", money0(r.net),
          limit ? (r.net > limit ? pill(`Over ${money0(limit)}`, "is-off") : `${money0(limit)}`) : "-"];
      }),
      ["Total", String(rows.reduce((s, r) => s + r.count, 0)), ...totals.map(money0), money0(rows.reduce((s, r) => s + r.adv, 0)), money0(rows.reduce((s, r) => s + r.net, 0)), ""],
    ) : el("p", "Nothing is receivable. Every invoice is paid.", "tk-empty"));

    const list = open.sort((a, b) => b.days_overdue - a.days_overdue || a.due_date.localeCompare(b.due_date));
    const invPanel = panel("Open invoices", list.length ? table(
      [{ label: "Invoice" }, { label: "Customer" }, { label: "Branch" }, { label: "Date" }, { label: "Due" }, { label: "Balance", num: true }, { label: "" }],
      list.map((i) => [link(i.invoice_no, `#sales_invoice/${i.invoice_id}`), partyName(snap, i.party_id), branchCode(snap, i.branch_id), fmtDate(i.invoice_date),
        i.days_overdue ? pill(`${i.days_overdue} days overdue`, i.days_overdue > 60 ? "is-off" : "is-warn") : fmtDate(i.due_date), money(i.balance),
        link("Receive", `#payment_receipt/new?invoice=${i.invoice_id}`, "btn btn-dark co-row-btn")]),
    ) : null);
    out.replaceChildren(partyPanel, list.length ? invPanel : "");
  };
  const tools = box("co-tools fin-tools", branchPicker(snap, draw), el("span", `Ageing is counted from each invoice's due date, as of ${fmtDate(dayOffset(0))}.`, "co-count"));
  draw();
  return [header("receivables"), tools, flashNote(), out];
}

// ------------------------------------------------------------- Payments made

function paymentList(snap) {
  const body = el("div");
  const tools = listTools(snap, () => draw(), { search: "Search payments", filter: { blank: "All modes", options: PAY_MODES }, addLabel: "Record payment", addHref: "#payment_voucher/new" });
  const draw = () => {
    const rows = snap.payments.filter(inBranch).filter((p) => tools.inFy(p.payment_date))
      .filter((p) => !tools.filter.value || p.mode === tools.filter.value)
      .filter((p) => !tools.words() || [p.payment_no, snap.ledger.get(p.paid_to_ledger_id)?.ledger_name, p.reference_no, p.remarks, snap.trip.get(p.shipment_id)?.shipment_no].join(" ").toLowerCase().includes(tools.words()))
      .sort((a, b) => b.payment_date.localeCompare(a.payment_date) || String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));
    tools.count.textContent = `${rows.length} payments`;
    const live = rows.filter((p) => p.status === "POSTED");
    body.replaceChildren(rows.length ? table(
      [{ label: "Payment no." }, { label: "Date" }, { label: "Paid to" }, { label: "From" }, { label: "Trip" }, { label: "Details" }, { label: "Amount", num: true }, { label: "Status" }, { label: "" }],
      rows.map((p) => [p.payment_no, fmtDate(p.payment_date), snap.ledger.get(p.paid_to_ledger_id)?.ledger_name ?? "-", `${snap.ledger.get(p.paid_from_ledger_id)?.ledger_name ?? "-"} · ${PAY_MODES[p.mode]}`,
        snap.trip.get(p.shipment_id)?.shipment_no ?? "-", p.remarks ?? p.reference_no ?? "-", money(p.amount),
        p.status === "POSTED" ? pill("Posted", "is-done") : pill("Cancelled", "is-off"),
        p.status === "POSTED" ? button("Cancel", "tk-link", () => cancelDoc(p.cancel_table ?? "payment_voucher", p.cancel_id ?? p.payment_id, `payment ${p.payment_no}`, "payment_voucher")) : ""]),
      ["Total", "", "", "", "", "", money(live.reduce((s, p) => s + p.amount, 0)), "", ""],
    ) : el("p", snap.payments.length ? "Nothing matches. Clear the search or filter." : "No payments made yet.", "tk-empty"));
  };
  draw();
  const section = el("section", null, "tk-panel");
  section.append(tools.head, flashNote(), body);
  return [header("payment_voucher"), section];
}

function paymentForm(snap) {
  const startBranch = branchFilter ?? current.user?.default_branch_id ?? snap.branches[0]?.branch_id;
  // Payees grouped by ledger group; customers' own ledgers and tax ledgers are left out.
  const payeeGroups = snap.groups.filter((g) => g.nature !== "INCOME" && !["Sundry Debtors", "Duties & Taxes"].includes(g.group_name))
    .map((g) => [g.group_name, snap.ledgers.filter((l) => l.group_id === g.group_id && l.is_active && !["ROUND_OFF", "TDS_RECEIVABLE"].includes(l.system_code)).map((l) => [l.ledger_id, l.ledger_name])])
    .filter(([, list]) => list.length);
  const f = {
    branch_id: select("branch_id", snap.branches.map((b) => [b.branch_id, b.branch_name]), startBranch, { blank: "Choose..." }),
    payment_date: input("payment_date", { type: "date", value: dayOffset(0), max: dayOffset(0) }),
    paid_to_ledger_id: select("paid_to_ledger_id", payeeGroups, null, { blank: "Choose..." }),
    mode: select("mode", Object.entries(PAY_MODES), "CASH"),
    paid_from_ledger_id: select("paid_from_ledger_id", [], null),
    amount: input("amount", { type: "number", min: 0.01, step: 0.01 }),
    shipment_id: select("shipment_id", [], null, { blank: "Not for a trip" }),
    reference_no: input("reference_no", { maxLength: 60, placeholder: "UTR / cheque / bill no." }),
    remarks: input("remarks", { maxLength: 500, placeholder: "e.g. Diesel at Krishnagiri, 180 L" }),
  };
  const fill = () => {
    const branchId = idOf(f.branch_id);
    const list = cashBankFor(snap, branchId);
    const wantCash = f.mode.value === "CASH";
    f.paid_from_ledger_id.replaceChildren(...list.map((l) => new Option(l.ledger_name, l.ledger_id)));
    const pick = list.find((l) => (snap.group.get(l.group_id).group_name === "Cash-in-Hand") === wantCash && l.branch_id === branchId) ?? list.find((l) => (snap.group.get(l.group_id).group_name === "Cash-in-Hand") === wantCash) ?? list[0];
    if (pick) f.paid_from_ledger_id.value = String(pick.ledger_id);
    const keep = f.shipment_id.value;
    f.shipment_id.replaceChildren(new Option("Not for a trip", ""), ...snap.trips.filter((t) => t.branch_id === branchId && t.status !== "CANCELLED").sort((a, b) => b.shipment_date.localeCompare(a.shipment_date)).slice(0, 60)
      .map((t) => new Option(`${t.shipment_no} · ${t.from_city ?? "-"} → ${t.to_city ?? "-"} · ${fmtDate(t.shipment_date)}`, t.shipment_id)));
    f.shipment_id.value = keep;
  };
  f.branch_id.addEventListener("change", fill);
  f.mode.addEventListener("change", fill);
  fill();

  const form = el("form", null, "tk-panel co-form");
  form.noValidate = true;
  const { actions, msg, save } = formActions("Save payment", "#payment_voucher");
  form.append(
    el("h2", "Payment made"),
    box("tk-grid",
      field("Branch", f.branch_id), field("Date paid", f.payment_date), field("Paid to / for", f.paid_to_ledger_id, { hint: "An expense, or a supplier or fleet company. Add more under Ledgers." }),
      field("Mode", f.mode), field("Paid from", f.paid_from_ledger_id), field("Amount (₹)", f.amount),
      field("For trip", f.shipment_id, { optional: true, hint: "Counts towards the trip's cost." }), field("Reference", f.reference_no, { optional: true }), field("Details", f.remarks, { optional: true })),
    actions,
  );
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const ok = check([
      [f.branch_id, f.branch_id.value ? "" : "Choose the branch."],
      [f.payment_date, !f.payment_date.value ? "Choose the date." : f.payment_date.value > dayOffset(0) ? "Cannot be in the future." : ""],
      [f.paid_to_ledger_id, !f.paid_to_ledger_id.value ? "Choose who or what was paid." : f.paid_to_ledger_id.value === f.paid_from_ledger_id.value ? "Cannot be the same as Paid from." : ""],
      [f.paid_from_ledger_id, f.paid_from_ledger_id.value ? "" : "Add a cash or bank ledger first."],
      [f.amount, num(f.amount) > 0 ? "" : "Enter the amount paid."],
    ], msg);
    if (!ok) return;
    save.disabled = true;
    try {
      await fin.createPayment({
        branch_id: idOf(f.branch_id), payment_date: f.payment_date.value, paid_to_ledger_id: idOf(f.paid_to_ledger_id), paid_from_ledger_id: idOf(f.paid_from_ledger_id), mode: f.mode.value,
        amount: num(f.amount), shipment_id: idOf(f.shipment_id), reference_no: text(f.reference_no), remarks: text(f.remarks) ?? snap.ledger.get(idOf(f.paid_to_ledger_id))?.ledger_name,
      });
      go("payment_voucher", `Payment of ${money(num(f.amount))} recorded.`);
    } catch (error) {
      msg.className = "tk-msg is-error";
      msg.textContent = error.message;
      save.disabled = false;
    }
  });
  return [header("payment_voucher"), form];
}

// ------------------------------------------------------------------- Ledgers

const NATURE = { CAPITAL: "Capital", LIABILITY: "Liabilities", ASSET: "Assets", INCOME: "Income", EXPENSE: "Expenses" };

function ledgerList(snap) {
  const body = el("div");
  const tools = listTools(snap, () => draw(), { search: "Search ledgers", filter: { blank: "All groups", options: Object.fromEntries(snap.groups.map((g) => [g.group_id, g.group_name])) }, addLabel: "Add ledger", addHref: "#ledger/new" });
  const hideZero = el("input");
  hideZero.type = "checkbox";
  hideZero.id = "fin-hide-zero";
  hideZero.checked = true;
  const hz = el("label", "Hide zero balances");
  hz.htmlFor = hideZero.id;
  const hzBox = box("fin-check", hideZero, hz);
  tools.count.before(hzBox);
  hideZero.addEventListener("change", () => draw());
  const draw = () => {
    // Balances at the end of the chosen financial year (today, for the year in progress or all years).
    const asAt = tools.fy() ? fyDay(tools.fy()) : dayOffset(0);
    const rows = snap.ledgers
      .filter((l) => !tools.filter.value || l.group_id === Number(tools.filter.value))
      .filter((l) => !tools.words() || [l.ledger_name, snap.group.get(l.group_id)?.group_name].join(" ").toLowerCase().includes(tools.words()))
      .map((l) => ({ l, g: snap.group.get(l.group_id), bal: ledgerBalance(snap, l.ledger_id, { branchId: branchFilter, to: asAt }) }))
      .filter((r) => !hideZero.checked || Math.abs(r.bal) >= 0.005)
      .sort((a, b) => a.g.sort_order - b.g.sort_order || a.l.ledger_name.localeCompare(b.l.ledger_name));
    tools.count.textContent = `${rows.length} ledgers · balances as at ${fmtDate(asAt)}`;
    const dr = rows.reduce((s, r) => s + Math.max(r.bal, 0), 0);
    const cr = rows.reduce((s, r) => s + Math.max(-r.bal, 0), 0);
    body.replaceChildren(rows.length ? table(
      [{ label: "Ledger" }, { label: "Group" }, { label: "Type" }, { label: "Branch" }, { label: "Debit", num: true }, { label: "Credit", num: true }, { label: "" }],
      rows.map(({ l, g, bal }) => [link(l.ledger_name, `#ledger/${l.ledger_id}`), g.group_name, NATURE[g.nature], l.branch_id ? branchCode(snap, l.branch_id) : "All",
        bal > 0.004 ? money(bal) : "", bal < -0.004 ? money(-bal) : "", link("Statement", `#ledger/${l.ledger_id}`, "tk-link")]),
      ["Total (trial balance)", "", "", "", money(dr), money(cr), Math.abs(dr - cr) < 0.01 || tools.filter.value || tools.words() || branchFilter ? "" : pill("Does not tally", "is-off")],
    ) : el("p", "No ledgers match.", "tk-empty"));
  };
  draw();
  const section = el("section", null, "tk-panel");
  const note = branchFilter ? el("p", "Balances for one branch show only that branch's transactions. Opening balances of company-wide ledgers count under All branches.", "co-count") : null;
  section.append(...[tools.head, flashNote(), note, body].filter(Boolean));
  return [header("ledger"), section];
}

function ledgerForm(snap, id) {
  const l = id ? snap.ledger.get(id) : null;
  if (id && !l) return [header("ledger"), el("p", "That ledger no longer exists.", "tk-msg is-error")];
  const used = id ? snap.entries.some((e) => e.ledger_id === id) : false;
  const f = {
    ledger_name: input("ledger_name", { value: l?.ledger_name, maxLength: 150, required: true }),
    group_id: select("group_id", NATURE_ORDER(snap), l?.group_id, { blank: "Choose..." }),
    branch_id: select("branch_id", snap.branches.map((b) => [b.branch_id, b.branch_name]), l?.branch_id, { blank: "All branches" }),
    opening_balance: input("opening_balance", { type: "number", min: 0, step: 0.01, value: l?.opening_balance ?? 0 }),
    opening_side: select("opening_side", [["DR", "Debit (Dr)"], ["CR", "Credit (Cr)"]], l?.opening_side ?? "DR"),
    bank_account_no: input("bank_account_no", { value: l?.bank_account_no, maxLength: 40 }),
    bank_ifsc: input("bank_ifsc", { value: l?.bank_ifsc, maxLength: 11 }),
    is_active: select("is_active", [["true", "Active"], ["false", "Not in use"]], String(l?.is_active ?? true)),
  };
  if (l?.system_code || l?.party_id) f.group_id.disabled = true;
  const form = el("form", null, "tk-panel co-form");
  form.noValidate = true;
  const { actions, msg, save } = formActions(l ? "Save ledger" : "Add ledger", l ? `#ledger/${id}` : "#ledger");
  form.append(
    el("h2", l ? `Edit ${l.ledger_name}` : "Add ledger"),
    box("tk-grid",
      field("Ledger name", f.ledger_name), field("Group", f.group_id, { hint: l?.system_code ? "Used by automatic posting, so the group is fixed." : l?.party_id ? "A customer or supplier's own account." : null }),
      field("Branch", f.branch_id, { hint: "For a branch's own cash box or bank account." }),
      field("Opening balance (₹)", f.opening_balance, { hint: used ? "This ledger has entries; changing the opening balance changes every balance after it." : "As on the day you start using this portal." }), field("Opening side", f.opening_side), field("Status", f.is_active),
      field("Bank account no.", f.bank_account_no, { optional: true }), field("IFSC", f.bank_ifsc, { optional: true })),
    actions,
  );
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const ifsc = f.bank_ifsc.value.trim().toUpperCase();
    const ok = check([
      [f.ledger_name, text(f.ledger_name) ? "" : "Enter the ledger name."],
      [f.group_id, f.group_id.value ? "" : "Choose the group."],
      [f.opening_balance, (num(f.opening_balance) ?? 0) >= 0 ? "" : "Enter zero or more."],
      [f.bank_ifsc, !ifsc || /^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc) ? "" : "Enter a valid 11-character IFSC."],
      [f.bank_account_no, !f.bank_account_no.value.trim() || /^\d{6,20}$/.test(f.bank_account_no.value.trim()) ? "" : "Digits only."],
    ], msg);
    if (!ok) return;
    save.disabled = true;
    const values = {
      ledger_name: text(f.ledger_name), group_id: idOf(f.group_id), branch_id: idOf(f.branch_id), opening_balance: num(f.opening_balance) ?? 0, opening_side: f.opening_side.value,
      bank_account_no: text(f.bank_account_no), bank_ifsc: ifsc || null, is_active: f.is_active.value === "true",
    };
    if (f.group_id.disabled) delete values.group_id;
    try {
      const saved = await fin.saveLedger(values, id);
      go(`ledger/${saved}`, `${values.ledger_name} ${l ? "saved" : "added"}.`);
    } catch (error) {
      msg.className = "tk-msg is-error";
      msg.textContent = /duplicate|unique/i.test(error.message) ? "Another ledger already has this name." : error.message;
      save.disabled = false;
    }
  });
  return [header("ledger"), form];
}
const NATURE_ORDER = (snap) => Object.entries(NATURE).map(([k, label]) => [label, snap.groups.filter((g) => g.nature === k).map((g) => [g.group_id, g.group_name])]);

function statement(snap, id, query) {
  const l = snap.ledger.get(id);
  if (!l) return [header("ledger"), el("p", "That ledger no longer exists.", "tk-msg is-error")];
  const from = input("from", { type: "date", value: query.get("from") ?? fyRange().from });
  const to = input("to", { type: "date", value: query.get("to") ?? fyDay() });
  from.setAttribute("aria-label", "From");
  to.setAttribute("aria-label", "To");
  const out = el("div");
  const g = snap.group.get(l.group_id);
  const draw = () => {
    const opening = r2(openingOf(l, branchFilter) + snap.entries.filter((e) => e.ledger_id === id && e.voucher_date < from.value && inBranch(e)).reduce((s, e) => s + e.debit - e.credit, 0));
    const rows = snap.entries.filter((e) => e.ledger_id === id && e.voucher_date >= from.value && e.voucher_date <= to.value && inBranch(e))
      .sort((a, b) => a.voucher_date.localeCompare(b.voucher_date) || a.voucher_id - b.voucher_id);
    let run = opening;
        // The other side of each entry, so the statement says who it was with.
    const against = (e) => {
      const others = snap.entries.filter((x) => x.voucher_id === e.voucher_id && x.ledger_id !== id && (e.debit ? x.credit : x.debit) > 0);
      return others.length ? others.map((x) => snap.ledger.get(x.ledger_id)?.ledger_name).filter(Boolean).slice(0, 2).join(", ") + (others.length > 2 ? " …" : "") : "-";
    };
    const body = rows.map((e) => {
      run = r2(run + e.debit - e.credit);
      return [fmtDate(e.voucher_date), e.source_table === "sales_invoice" ? link(e.voucher_no, `#sales_invoice/${e.source_id}`) : e.voucher_no, typeName(e.voucher_type), against(e), e.narration ?? "-", branchCode(snap, e.branch_id),
        e.debit ? money(e.debit) : "", e.credit ? money(e.credit) : "", drCr(run)];
    });
    const dr = rows.reduce((s, e) => s + e.debit, 0);
    const cr = rows.reduce((s, e) => s + e.credit, 0);
    out.replaceChildren(table(
      [{ label: "Date" }, { label: "Voucher" }, { label: "Type" }, { label: "Against" }, { label: "Narration" }, { label: "Branch" }, { label: "Debit", num: true }, { label: "Credit", num: true }, { label: "Balance", num: true }],
      [[fmtDate(from.value), "", "", "Opening balance", "", "", "", "", drCr(opening)], ...body],
      ["", "", "", "Closing balance", "", "", money(dr), money(cr), drCr(run)],
    ));
  };
  const apply = () => {
    if (from.value && to.value && from.value <= to.value) draw();
  };
  from.addEventListener("change", apply);
  to.addEventListener("change", apply);
  const tools = box("co-tools fin-tools no-print", link("All ledgers", "#ledger", "btn btn-ghost-dark"), branchPicker(snap, draw), box("fin-range", el("span", "From"), from, el("span", "to"), to),
    button("Print", "btn btn-dark", () => window.print()), link("Edit ledger", `#ledger/edit-${id}`, "tk-link"));
  draw();
  const info = [g?.group_name, l.branch_id ? branchName(snap, l.branch_id) : null, l.bank_account_no ? `A/c ${l.bank_account_no}${l.bank_ifsc ? ` · ${l.bank_ifsc}` : ""}` : null].filter(Boolean).join(" · ");
  const section = el("section", null, "tk-panel fin-statement");
  section.append(box("tk-panel-head", el("h2", `${l.ledger_name}${branchFilter ? ` · ${branchName(snap, branchFilter)}` : ""}`)), out);
  return [box("tk-hello", el("h1", "Ledger statement"), el("p", info)), tools, flashNote(), section];
}

// --------------------------------------------------------- Financial reports
//
// Balance sheet, profit and loss, trial balance and cash flow, each for one
// period: a day, a week (Monday to Sunday), a month, a quarter, a half year
// or a financial year (April to March). The period stays the same when moving
// between the four reports.

const PERIODS = { DAY: "Day-wise", WEEK: "Weekly", MONTH: "Monthly", QUARTER: "Quarterly", HALF: "Half-yearly", YEAR: "Yearly" };
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const asDate = (s) => new Date(`${s}T00:00:00`);
const shiftDay = (s, days) => {
  const d = asDate(s);
  d.setDate(d.getDate() + days);
  return ymd(d);
};
const monthFmt = new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric" });
const shortFmt = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short" });

/** {from, to, label} of the period of this type that contains the date. */
export function periodOf(type, date) {
  const d = asDate(date);
  const y = d.getFullYear();
  const m = d.getMonth(); // 0 = January
  const fyYear = m >= 3 ? y : y - 1;
  const fy = `${fyYear}-${String(fyYear + 1).slice(2)}`;
  const months = (start, count) => [ymd(start), ymd(new Date(start.getFullYear(), start.getMonth() + count, 0))];
  const k = (m + 9) % 12; // months since April
  let from;
  let to;
  let label;
  if (type === "DAY") {
    from = to = date;
    label = fmtDate(date);
  } else if (type === "WEEK") {
    from = shiftDay(date, -((d.getDay() + 6) % 7));
    to = shiftDay(from, 6);
    label = `${shortFmt.format(asDate(from))} – ${fmtDate(to)}`;
  } else if (type === "MONTH") {
    [from, to] = months(new Date(y, m, 1), 1);
    label = monthFmt.format(d);
  } else if (type === "QUARTER") {
    [from, to] = months(new Date(fyYear, 3 + Math.floor(k / 3) * 3, 1), 3);
    label = `Q${Math.floor(k / 3) + 1} ${fy} (${monthFmt.format(asDate(from))} – ${monthFmt.format(asDate(to))})`;
  } else if (type === "HALF") {
    [from, to] = months(new Date(fyYear, 3 + Math.floor(k / 6) * 6, 1), 6);
    label = `H${Math.floor(k / 6) + 1} ${fy} (${monthFmt.format(asDate(from))} – ${monthFmt.format(asDate(to))})`;
  } else {
    [from, to] = months(new Date(fyYear, 3, 1), 12);
    label = `Financial year ${fy}`;
  }
  return { from, to, label };
}

function loadPeriod() {
  const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? "");
  try {
    const saved = JSON.parse(sessionStorage.getItem("fin-period"));
    // A period picked under another financial year setting starts again on the new year.
    if (saved?.fy === activeFy() && (PERIODS[saved.type] || saved.type === "CUSTOM") && isDate(saved.date) && (saved.type !== "CUSTOM" || (isDate(saved.from) && isDate(saved.to)))) return saved;
  } catch {
    /* use the default */
  }
  return { type: "MONTH", date: fyDay(), fy: activeFy() };
}
let reportPeriod = null;

/** Financial years to offer: from the earliest entry (at least three years back) to next year. */
function fyChoices(snap) {
  const now = Math.max(Number(fyOf(dayOffset(0)).slice(0, 4)), Number(activeFy().slice(0, 4)));
  const first = snap.entries.reduce((min, e) => Math.min(min, Number(fyOf(e.voucher_date).slice(0, 4))), Math.min(now - 3, Number(activeFy().slice(0, 4))));
  const list = [];
  for (let y = now + 1; y >= first; y--) list.push([`${y}-04-01`, `FY ${y}-${String(y + 1).slice(2)}`]);
  return list;
}

/** Shared page frame: period and branch filters, print, and the report drawn below. */
function report(snap, key, build) {
  const out = el("div", null, "fin-stack fin-report");
  if (reportPeriod?.fy !== activeFy()) reportPeriod = loadPeriod();
  const type = select("period", [...Object.entries(PERIODS), ["CUSTOM", "Custom dates"]], reportPeriod.type);
  type.className = "tk-input fin-filter";
  type.setAttribute("aria-label", "Period");
  const pickers = box("fin-range");
  const label = el("b", null, "fin-period-label");
  const where = el("span");
  const heading = box("fin-period", el("span", "Period"), label, where);
  let current = { ...reportPeriod };

  const draw = () => {
    let period;
    if (current.type === "CUSTOM") {
      if (!current.from || !current.to || current.from > current.to) {
        label.textContent = "Choose a start date on or before the end date";
        return out.replaceChildren();
      }
      period = { from: current.from, to: current.to, label: `${fmtDate(current.from)} – ${fmtDate(current.to)}` };
    } else period = periodOf(current.type, current.date);
    reportPeriod = { ...current, fy: activeFy() };
    sessionStorage.setItem("fin-period", JSON.stringify(reportPeriod));
    label.textContent = period.label;
    where.textContent = branchFilter ? `· ${branchName(snap, branchFilter)}` : "";
    out.replaceChildren(...[build(snap, period)].flat().filter(Boolean));
  };
  const set = (changes) => {
    current = { ...current, ...changes };
    buildPickers();
    draw();
  };
  const pick = (name, options, value, aria, onChange) => {
    const s = select(name, options, value);
    s.className = "tk-input fin-filter";
    s.setAttribute("aria-label", aria);
    s.addEventListener("change", () => onChange(s.value));
    return s;
  };
  const dateBox = (name, value, aria, onChange) => {
    const d = input(name, { type: "date", value });
    d.setAttribute("aria-label", aria);
    d.addEventListener("change", () => d.value && onChange(d.value));
    return d;
  };

  // The controls next to the period type: a date, a week, month, quarter or half within a financial year, or two dates.
  function buildPickers() {
    const t = current.type;
    if (t === "CUSTOM") {
      const p = periodOf("MONTH", current.date);
      current.from ??= p.from;
      current.to ??= p.to;
      pickers.replaceChildren(el("span", "From"), dateBox("period_from", current.from, "From", (v) => set({ from: v })), el("span", "to"), dateBox("period_to", current.to, "To", (v) => set({ to: v })));
      return;
    }
    const fyFrom = fyStart(current.date);
    const y = Number(fyFrom.slice(0, 4));
    const fyEnd = `${y + 1}-03-31`;
    const fy = pick("period_fy", fyChoices(snap), fyFrom, "Financial year", (v) => {
      // Keep the same place in the newly chosen year (Q2 stays Q2, week 10 stays week 10).
      const end = `${Number(v.slice(0, 4)) + 1}-03-31`;
      const daysBetween = (a, b) => Math.round((asDate(b) - asDate(a)) / 86400000);
      let moved = shiftDay(v, daysBetween(fyFrom, current.date));
      if (t === "WEEK") {
        const weekNo = Math.floor(daysBetween(periodOf("WEEK", fyFrom).from, current.date) / 7);
        moved = shiftDay(periodOf("WEEK", v).from, weekNo * 7);
        if (moved < v) moved = v;
      }
      set({ date: moved > end ? end : moved });
    });
    const step = (dir) => () => {
      const p = periodOf(t, current.date);
      set({ date: dir < 0 ? shiftDay(p.from, -1) : shiftDay(p.to, 1) });
    };
    const prev = button("‹", "btn btn-ghost-dark fin-step", step(-1));
    prev.setAttribute("aria-label", "Previous period");
    const next = button("›", "btn btn-ghost-dark fin-step", step(1));
    next.setAttribute("aria-label", "Next period");
    let inner = [];
    if (t === "DAY") inner = [dateBox("period_date", current.date, "Date", (v) => set({ date: v }))];
    else if (t === "YEAR") inner = [fy];
    else {
      const parts = [];
      if (t === "WEEK") {
        // Weeks run Monday to Sunday; the first and last week of the year may start or end outside it.
        let from = periodOf("WEEK", fyFrom).from;
        for (let n = 1; from <= fyEnd; n++) {
          const to = shiftDay(from, 6);
          const anchor = from < fyFrom ? fyFrom : from;
          parts.push([anchor, `Week ${n} · ${shortFmt.format(asDate(from))} – ${shortFmt.format(asDate(to))}`]);
          from = shiftDay(from, 7);
        }
      } else {
        const size = { MONTH: 1, QUARTER: 3, HALF: 6 }[t];
        for (let i = 0; i < 12 / size; i++) {
          const start = ymd(new Date(y, 3 + i * size, 1));
          const p = periodOf(t, start);
          const name = t === "MONTH" ? monthFmt.format(asDate(start)) : `${t === "QUARTER" ? "Q" : "H"}${i + 1} · ${monthFmt.format(asDate(p.from)).split(" ")[0]} – ${monthFmt.format(asDate(p.to)).split(" ")[0]}`;
          parts.push([start, name]);
        }
      }
      const chosen = periodOf(t, current.date).from;
      const value = parts.find(([anchor]) => periodOf(t, anchor).from === chosen)?.[0] ?? parts[0][0];
      inner = [fy, pick("period_part", parts, value, { WEEK: "Week", MONTH: "Month", QUARTER: "Quarter", HALF: "Half year" }[t], (v) => set({ date: v }))];
    }
    pickers.replaceChildren(prev, ...inner, next);
  }

  type.addEventListener("change", () => set({ type: type.value }));
  const tools = box("co-tools fin-tools no-print", type, pickers, branchPicker(snap, draw), button("Print", "btn btn-dark", () => window.print()));
  buildPickers();
  draw();
  return [header(key), tools, heading, out];
}

/** Per ledger: balance before `from` (with opening), and debits and credits from `from` to `to`. Positive = debit. */
function movements(snap, from, to) {
  const m = new Map(snap.ledgers.map((l) => [l.ledger_id, { before: openingOf(l, branchFilter), dr: 0, cr: 0 }]));
  for (const e of snap.entries) {
    if (!inBranch(e) || e.voucher_date > to) continue;
    const row = m.get(e.ledger_id);
    if (!row) continue;
    if (e.voucher_date < from) row.before += Number(e.debit) - Number(e.credit);
    else {
      row.dr += Number(e.debit);
      row.cr += Number(e.credit);
    }
  }
  for (const row of m.values()) {
    row.before = r2(row.before);
    row.dr = r2(row.dr);
    row.cr = r2(row.cr);
    row.close = r2(row.before + row.dr - row.cr);
  }
  return m;
}
const natureOf = (snap, l) => snap.group.get(l.group_id)?.nature;
const groupOf = (snap, l) => snap.group.get(l.group_id);
const isDirect = (g) => /^direct/i.test(g?.group_name ?? "");
const zero = (n) => Math.abs(n) < 0.005;
const strong = (text) => el("b", text);
/** Rows of [label, amount] grouped under their account group, with a subtotal per group. */
function groupedRows(snap, items) {
  const groups = new Map();
  for (const it of items) {
    const g = groupOf(snap, it.l);
    if (!groups.has(g.group_id)) groups.set(g.group_id, { g, items: [] });
    groups.get(g.group_id).items.push(it);
  }
  const rows = [];
  for (const { g, items: list } of [...groups.values()].sort((a, b) => a.g.sort_order - b.g.sort_order)) {
    rows.push([strong(g.group_name), strong(money(list.reduce((s, i) => s + i.amount, 0)))]);
    for (const it of list.sort((a, b) => a.l.ledger_name.localeCompare(b.l.ledger_name))) rows.push([box("fin-indent", link(it.l.ledger_name, `#ledger/${it.l.ledger_id}`)), money(it.amount)]);
  }
  return rows;
}
const AMOUNT_COLS = [{ label: "Particulars" }, { label: "Amount", num: true }];

function trialBalance(snap, period) {
  const m = movements(snap, period.from, period.to);
  const rows = snap.ledgers
    .map((l) => ({ l, g: groupOf(snap, l), ...m.get(l.ledger_id) }))
    .filter((r) => !zero(r.before) || r.dr || r.cr)
    .sort((a, b) => a.g.sort_order - b.g.sort_order || a.l.ledger_name.localeCompare(b.l.ledger_name));
  if (!rows.length) return panel("Trial balance", el("p", "No balances or entries in this period.", "tk-empty"));
  const sum = (f) => r2(rows.reduce((s, r) => s + f(r), 0));
  const closeDr = sum((r) => Math.max(r.close, 0));
  const closeCr = sum((r) => Math.max(-r.close, 0));
  const tally = zero(closeDr - closeCr);
  return panel(`Trial balance · ${fmtDate(period.from)} to ${fmtDate(period.to)}`, table(
    [{ label: "Ledger" }, { label: "Group" }, { label: "Opening", num: true }, { label: "Debit", num: true }, { label: "Credit", num: true }, { label: "Closing debit", num: true }, { label: "Closing credit", num: true }],
    rows.map((r) => [link(r.l.ledger_name, `#ledger/${r.l.ledger_id}?from=${period.from}&to=${period.to}`), r.g.group_name, drCr(r.before), r.dr ? money(r.dr) : "", r.cr ? money(r.cr) : "",
      r.close > 0.004 ? money(r.close) : "", r.close < -0.004 ? money(-r.close) : ""]),
    [strong("Total"), tally || branchFilter ? "" : pill("Does not tally", "is-off"), "", strong(money(sum((r) => r.dr))), strong(money(sum((r) => r.cr))), strong(money(closeDr)), strong(money(closeCr))],
  ));
}

function profitLoss(snap, period) {
  const m = movements(snap, period.from, period.to);
  const items = snap.ledgers
    .filter((l) => ["INCOME", "EXPENSE"].includes(natureOf(snap, l)))
    .map((l) => {
      const { dr, cr } = m.get(l.ledger_id);
      return { l, g: groupOf(snap, l), amount: r2(natureOf(snap, l) === "INCOME" ? cr - dr : dr - cr) };
    })
    .filter((i) => !zero(i.amount));
  const pick = (nature, direct) => items.filter((i) => i.g.nature === nature && isDirect(i.g) === direct);
  const total = (list) => r2(list.reduce((s, i) => s + i.amount, 0));
  const dIn = pick("INCOME", true);
  const dEx = pick("EXPENSE", true);
  const iIn = pick("INCOME", false);
  const iEx = pick("EXPENSE", false);
  const gross = r2(total(dIn) - total(dEx));
  const net = r2(gross + total(iIn) - total(iEx));
  const income = total(dIn) + total(iIn);

  const stats = box("co-stats");
  const tile = (value, label, alert) => stats.append(box(`tk-stat${alert ? " is-alert" : ""}`, el("b", value), el("span", label)));
  tile(money0(income), "Total income");
  tile(money0(total(dEx) + total(iEx)), "Total expenses");
  tile(money0(Math.abs(gross)), gross < 0 ? "Gross loss" : "Gross profit", gross < 0);
  tile(money0(Math.abs(net)), net < 0 ? "Net loss" : "Net profit", net < 0);

  const section = (title, list, emptyText) => panel(title, list.length ? table(AMOUNT_COLS, groupedRows(snap, list), [strong(`Total ${title.toLowerCase()}`), strong(money(total(list)))]) : el("p", emptyText, "tk-empty"));
  const result = (labelText, value) => table(AMOUNT_COLS, [], [strong(value < 0 ? labelText.replace("profit", "loss") : labelText), strong(money(Math.abs(value)))]);
  return [
    stats,
    box("co-two", section("Direct income", dIn, "No direct income in this period."), section("Direct expenses", dEx, "No direct expenses in this period.")),
    panel("Gross profit", result("Gross profit (direct income − direct expenses)", gross)),
    box("co-two", section("Indirect income", iIn, "No indirect income in this period."), section("Indirect expenses", iEx, "No indirect expenses in this period.")),
    panel("Net profit", result("Net profit (gross profit + indirect income − indirect expenses)", net)),
  ];
}

function balanceSheet(snap, period) {
  const m = movements(snap, period.from, period.to);
  const close = (l) => m.get(l.ledger_id).close;
  const side = (natures, sign) => snap.ledgers.filter((l) => natures.includes(natureOf(snap, l))).map((l) => ({ l, amount: r2(sign * close(l)) })).filter((i) => !zero(i.amount));
  const liabilities = side(["CAPITAL", "LIABILITY"], -1);
  const assets = side(["ASSET"], 1);
  // Income and expenses not yet closed to capital: the profit (or loss) to date.
  const profit = r2(-snap.ledgers.filter((l) => ["INCOME", "EXPENSE"].includes(natureOf(snap, l))).reduce((s, l) => s + close(l), 0));
  const total = (list) => r2(list.reduce((s, i) => s + i.amount, 0));
  const assetTotal = total(assets);
  let liabTotal = r2(total(liabilities) + profit);
  const diff = r2(assetTotal - liabTotal);

  const liabRows = groupedRows(snap, liabilities);
  liabRows.push([strong(profit < 0 ? "Profit and loss account (loss to date)" : "Profit and loss account (profit to date)"), strong(money(profit))]);
  if (!zero(diff)) {
    liabRows.push([el("span", "Difference in opening balances", "fin-danger"), el("span", money(diff), "fin-danger")]);
    liabTotal = assetTotal;
  }
  const asAt = fmtDate(period.to);
  const note = !zero(diff) ? el("p", "Opening balances of the ledgers do not tally. Check them on the Ledgers page.", "tk-msg is-error") : null;
  return [
    note,
    box("co-two",
      panel(`Capital and liabilities · as at ${asAt}`, table(AMOUNT_COLS, liabRows, [strong("Total"), strong(money(liabTotal))])),
      panel(`Assets · as at ${asAt}`, assets.length ? table(AMOUNT_COLS, groupedRows(snap, assets), [strong("Total"), strong(money(assetTotal))]) : el("p", "No assets recorded yet.", "tk-empty"))),
  ];
}

const ACTIVITIES = { OPERATING: "Operating activities", INVESTING: "Investing activities", FINANCING: "Financing activities" };
function activityOf(snap, l) {
  const g = groupOf(snap, l);
  if (/fixed asset|investment/i.test(g?.group_name ?? "")) return "INVESTING";
  if (g?.nature === "CAPITAL" || /capital|loan/i.test(g?.group_name ?? "")) return "FINANCING";
  return "OPERATING";
}

function cashFlow(snap, period) {
  const cash = new Set(snap.ledgers.filter((l) => isCashBank(snap, l)).map((l) => l.ledger_id));
  const m = movements(snap, period.from, period.to);
  const opening = r2([...cash].reduce((s, id) => s + m.get(id).before, 0));
  const closing = r2([...cash].reduce((s, id) => s + m.get(id).close, 0));

  // Each voucher that moves cash or bank: the other ledgers in it say where the money came from or went.
  const byVoucher = new Map();
  for (const e of snap.entries) {
    if (!inBranch(e) || e.voucher_date < period.from || e.voucher_date > period.to) continue;
    if (!byVoucher.has(e.voucher_id)) byVoucher.set(e.voucher_id, []);
    byVoucher.get(e.voucher_id).push(e);
  }
  const flows = new Map(); // ledger_id -> {in, out}
  let receipts = 0;
  let payments = 0;
  for (const list of byVoucher.values()) {
    if (!list.some((e) => cash.has(e.ledger_id))) continue;
    for (const e of list) {
      if (cash.has(e.ledger_id)) continue; // cash to bank and back is not a flow
      const f = flows.get(e.ledger_id) ?? { in: 0, out: 0 };
      f.in += Number(e.credit);
      f.out += Number(e.debit);
      flows.set(e.ledger_id, f);
    }
  }
  const sections = [];
  const nets = [];
  let net = 0;
  for (const [act, title] of Object.entries(ACTIVITIES)) {
    const rows = [...flows]
      .map(([id, f]) => ({ l: snap.ledger.get(id), in: r2(f.in), out: r2(f.out) }))
      .filter((r) => r.l && activityOf(snap, r.l) === act && (r.in || r.out))
      .sort((a, b) => a.l.ledger_name.localeCompare(b.l.ledger_name));
    const tin = r2(rows.reduce((s, r) => s + r.in, 0));
    const tout = r2(rows.reduce((s, r) => s + r.out, 0));
    receipts += tin;
    payments += tout;
    net += tin - tout;
    nets.push(r2(tin - tout));
    sections.push(panel(title, rows.length
      ? table([{ label: "Ledger" }, { label: "Group" }, { label: "Money in", num: true }, { label: "Money out", num: true }, { label: "Net", num: true }],
        rows.map((r) => [link(r.l.ledger_name, `#ledger/${r.l.ledger_id}?from=${period.from}&to=${period.to}`), groupOf(snap, r.l)?.group_name ?? "-", r.in ? money(r.in) : "", r.out ? money(r.out) : "", money(r2(r.in - r.out))]),
        [strong(`Net cash from ${title.toLowerCase()}`), "", strong(money(tin)), strong(money(tout)), strong(money(r2(tin - tout)))])
      : el("p", `No cash moved for ${title.toLowerCase()} in this period.`, "tk-empty")));
  }
  net = r2(net);
  const stats = box("co-stats");
  const tile = (value, label, alert) => stats.append(box(`tk-stat${alert ? " is-alert" : ""}`, el("b", value), el("span", label)));
  tile(money0(opening), "Opening cash and bank");
  tile(money0(receipts), "Money in");
  tile(money0(payments), "Money out");
  tile(money0(net), "Net change", net < 0);
  tile(money0(closing), "Closing cash and bank", closing < 0);
  const summary = panel("Summary", table(AMOUNT_COLS, [
    [`Cash and bank at ${fmtDate(period.from)} (opening)`, money(opening)],
    ...Object.values(ACTIVITIES).map((title, i) => [`Net cash from ${title.toLowerCase()}`, money(nets[i])]),
    [strong("Net increase or decrease"), strong(money(net))],
  ], [strong(`Cash and bank at ${fmtDate(period.to)} (closing)`), strong(money(closing))]));
  return [stats, ...sections, summary];
}
