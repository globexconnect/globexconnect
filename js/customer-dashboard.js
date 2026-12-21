import { customer } from "./customer-api.js";
import { formatMobile } from "./mobile.js";
import { validate, wire, setMsg } from "./trucker-forms.js";
import { VEHICLE_TYPES } from "./trucker-api.js";
import { dayOffset } from "./company-store.js";
import { initTickets } from "./ticket-ui.js";
import { countUp } from "./motion.js";

const $ = (id) => document.getElementById(id);
const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const dateFmt = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" });
const day = (value) => (value ? dateFmt.format(new Date(value)) : "-");
const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });

// The steps a customer sees, and which trip statuses have reached each one.
const STEPS = [["Booked", "PLANNED"], ["Loading", "LOADING"], ["In transit", "IN_TRANSIT"], ["Unloading", "UNLOADING"], ["Delivered", "DELIVERED"]];
const PILL = { PLANNED: ["Booked", ""], LOADING: ["Loading", "is-warn"], IN_TRANSIT: ["In transit", "is-live"], UNLOADING: ["Unloading", "is-warn"], DELIVERED: ["Delivered", "is-done"], CANCELLED: ["Cancelled", "is-off"] };

let me = null;
let mobile = "";

// ------------------------------------------------------------------ Sidebar

const VIEWS = ["bookings", "book", "help", "details"];
function showView() {
  const wanted = location.hash.slice(1);
  // Until the company details are saved, that form is the only page.
  const view = !me ? "details" : VIEWS.includes(wanted) ? wanted : "bookings";
  for (const name of VIEWS) $(`view-${name}`).hidden = name !== view;
  $("side").hidden = !me;
  // First visit: no sidebar, so the page becomes one centred column.
  document.querySelector(".tk-shell").classList.toggle("cu-first", !me);
  $("first-steps").hidden = Boolean(me);
  for (const link of document.querySelectorAll(".tk-side a")) {
    if (link.dataset.view === view) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", () => {
  setMsg($("book-msg"), "", "");
  showView();
});

// ----------------------------------------------------------------- Bookings

async function renderBookings() {
  const trips = await customer.bookings();
  const open = trips.filter((t) => !["DELIVERED", "CANCELLED"].includes(t.status));
  $("hello-sub").textContent = `${me.party_name} · ${me.party_code}`;
  $("stat-all").textContent = trips.length;
  $("stat-waiting").textContent = trips.filter((t) => t.status === "PLANNED" && !t.vehicle_number && !t.transporter_name).length;
  $("stat-moving").textContent = trips.filter((t) => ["LOADING", "IN_TRANSIT", "UNLOADING"].includes(t.status)).length;
  $("stat-done").textContent = trips.filter((t) => t.status === "DELIVERED").length;
  $("count-open").textContent = open.length || "";
  countUp($("view-bookings"));

  const box = $("bookings");
  if (trips.length === 0) {
    box.className = "";
    box.replaceChildren(el("p", "No bookings yet. Book your first trip.", "tk-empty"));
    return;
  }
  box.className = "cu-trips";
  box.replaceChildren(
    ...trips.map((t) => {
      const card = el("article", null, "cu-trip");
      const head = el("div", null, "cu-trip-head");
      const [label, tone] = PILL[t.status] ?? [t.status, ""];
      head.append(el("small", `${t.trip_no} · Pickup ${day(t.date)}`), el("span", label, `tk-pill ${tone}`));

      const details = el("dl");
      const truck = t.vehicle_number ? [t.vehicle_number, t.transporter_name].filter(Boolean).join(" · ") : t.status === "PLANNED" ? "Waiting for a truck" : "-";
      for (const [term, value] of [
        ["Goods", [t.goods, t.weight_t != null ? `${t.weight_t} t` : null].filter(Boolean).join(" · ") || "-"],
        ["Truck", truck],
        ["Freight", t.freight ? rupees.format(t.freight) : "To be confirmed"],
        ...(t.driver_name ? [["Driver", t.driver_name]] : []),
        ...(t.delivered_at ? [["Delivered", day(t.delivered_at)]] : []),
      ]) details.append(el("dt", term), el("dd", value));

      card.append(head, el("h3", `${t.from} → ${t.to}`), details);

      if (t.status === "CANCELLED") card.classList.add("is-cancelled");
      else {
        const reached = STEPS.findIndex(([, status]) => status === t.status);
        const track = el("ol", null, "cu-track");
        track.setAttribute("aria-label", `Status: ${label}`);
        STEPS.forEach(([name], i) => {
          const step = el("li", name, i < reached ? "is-done" : i === reached ? "is-now" : "");
          if (i === reached) step.setAttribute("aria-current", "step");
          track.append(step);
        });
        card.append(track);
      }
      if (t.status === "PLANNED") {
        const cancel = el("button", "Cancel booking", "tk-link");
        cancel.type = "button";
        cancel.setAttribute("aria-label", `Cancel booking ${t.trip_no}`);
        cancel.addEventListener("click", async () => {
          if (!confirm(`Cancel booking ${t.trip_no}, ${t.from} to ${t.to}?`)) return;
          cancel.disabled = true;
          try {
            await customer.cancel(t.id);
            setMsg($("bookings-msg"), `Booking ${t.trip_no} cancelled.`, "ok");
          } catch (error) {
            setMsg($("bookings-msg"), error.message, "error");
          }
          await renderBookings().catch((error) => setMsg($("bookings-msg"), error.message, "error"));
        });
        card.append(cancel);
      }
      return card;
    })
  );
}

// -------------------------------------------------------------- Book a trip

const bookForm = $("book-form");
wire(bookForm);
bookForm.elements.vehicle_type.append(new Option("Any suitable truck", ""), ...Object.entries(VEHICLE_TYPES).map(([value, label]) => new Option(label, value)));
const resetBookDate = () => {
  bookForm.elements.pickup_date.min = dayOffset(0);
  bookForm.elements.pickup_date.value = dayOffset(1);
};
resetBookDate();
// A route chosen on the main page's Book a truck card (js/hero-card.js) starts the form off.
try {
  const draft = JSON.parse(sessionStorage.getItem("globeexpress-book-draft"));
  sessionStorage.removeItem("globeexpress-book-draft");
  if (draft?.from) bookForm.elements.from_city.value = String(draft.from).slice(0, 100);
  if (draft?.to) bookForm.elements.to_city.value = String(draft.to).slice(0, 100);
} catch {
  /* no usable draft: leave the form empty */
}
bookForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  setMsg($("book-msg"), "", "");
  const firstBad = validate(bookForm);
  const f = bookForm.elements;
  if (!firstBad && f.from_city.value.trim().toLowerCase() === f.to_city.value.trim().toLowerCase() && f.from_line.value.trim().toLowerCase() === f.to_line.value.trim().toLowerCase()) {
    setMsg($("book-msg"), "The pickup and delivery addresses are the same.", "error");
    return f.to_line.focus();
  }
  if (firstBad) {
    setMsg($("book-msg"), "Please fix the highlighted fields.", "error");
    return firstBad.focus();
  }
  const send = bookForm.querySelector('[type="submit"]');
  send.disabled = true;
  try {
    const trip = await customer.book({
      from: { city: f.from_city.value.trim(), line: f.from_line.value.trim() },
      to: { city: f.to_city.value.trim(), line: f.to_line.value.trim() },
      goods: f.goods.value.trim(),
      weight_t: Number(f.weight_t.value),
      vehicle_type: f.vehicle_type.value,
      pickup_date: f.pickup_date.value,
      remarks: f.remarks.value.trim(),
    });
    bookForm.reset();
    resetBookDate();
    await renderBookings();
    await renderTickets(); // the new trip can now be chosen on a complaint
    setMsg($("bookings-msg"), `Booked: ${trip.trip_no}, ${trip.from} to ${trip.to}. Our trip desk will assign a truck and confirm the rate.`, "ok");
    location.hash = "bookings";
  } catch (error) {
    setMsg($("book-msg"), error.message, "error");
  } finally {
    send.disabled = false;
  }
});

// ------------------------------------------------------ Help and complaints

const renderTickets = initTickets({
  raise: (f) => customer.raiseTicket(f),
  list: async () => {
    const tickets = await customer.tickets();
    // Ticket figures on the My bookings page: open = not yet picked up, pending = being worked on.
    $("stat-tickets").textContent = tickets.length;
    $("stat-tickets-open").textContent = tickets.filter((t) => t.status === "OPEN").length;
    $("stat-tickets-pending").textContent = tickets.filter((t) => ["IN_PROGRESS", "WAITING"].includes(t.status)).length;
    countUp($("view-bookings"));
    return tickets;
  },
  trips: async () => (await customer.bookings()).map((t) => [t.id, `${t.trip_no} · ${t.from} to ${t.to}`]),
});

// ---------------------------------------------------------- Company details

const detailsForm = $("details-form");
wire(detailsForm);
function fillDetails() {
  $("d-mobile").value = formatMobile(mobile);
  if (!me) {
    $("details-title").textContent = "Welcome to GlobeExpress";
    $("details-sub").textContent = "Tell us who you are. It takes a minute, and you only do it once.";
    $("details-submit").textContent = "Save and continue";
    return;
  }
  $("details-title").textContent = "Company details";
  $("details-sub").textContent = `Customer code ${me.party_code}.`;
  $("details-submit").textContent = "Save details";
  for (const name of ["party_name", "contact_person", "city", "email", "tax_number"]) detailsForm.elements[name].value = me[name] ?? "";
}
detailsForm.addEventListener("input", () => setMsg($("details-msg"), "", ""));
detailsForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const firstBad = validate(detailsForm);
  if (firstBad) {
    setMsg($("details-msg"), "Please fix the highlighted fields.", "error");
    return firstBad.focus();
  }
  const f = detailsForm.elements;
  const first = !me;
  $("details-submit").disabled = true;
  try {
    await customer.saveDetails({
      party_name: f.party_name.value.trim(),
      contact_person: f.contact_person.value.trim(),
      city: f.city.value.trim(),
      email: f.email.value.trim().toLowerCase(),
      tax_number: f.tax_number.value.trim().toUpperCase(),
    });
    me = await customer.me();
    fillDetails();
    await renderBookings();
    await renderTickets();
  } catch (error) {
    return setMsg($("details-msg"), error.message, "error");
  } finally {
    $("details-submit").disabled = false;
  }
  if (first) location.hash = "book";
  else setMsg($("details-msg"), "Details saved.", "ok");
  showView();
});

// --------------------------------------------------------------------- Start

$("sign-out").addEventListener("click", async () => {
  await customer.signOut();
  location.assign("../");
});

try {
  mobile = await customer.mobile();
  if (!mobile) location.replace("../");
  else {
    $("user-mobile").textContent = formatMobile(mobile);
    me = await customer.me();
    fillDetails();
    if (me) await renderBookings();
    if (me) await renderTickets();
    showView();
    document.body.classList.remove("tk-wait");
  }
} catch (error) {
  console.error(error);
  document.querySelector("main").replaceChildren(el("p", "We could not load this page. Please refresh.", "tk-empty"));
  document.body.classList.remove("tk-wait");
}
