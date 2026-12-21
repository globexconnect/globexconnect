// Table definitions for the company portal, taken from the database schema
// (business_schema.pdf). Each entry drives one sidebar item: its list, its
// add/edit form and its field checks. To add another table from the schema,
// add an entry here; no page code needs to change.
//
// Column types: text, textarea, number, money, date, datetime, bool, select, ref.
// `format` adds a pattern check. `list: true` shows the column in the table.
// `ref` is a foreign key to another table here; `cascade` means the row is
// deleted with its parent ("Deleted with parent" in the schema).
//
// company_id and fy_id exist on most tables in the schema. This portal works
// for one company, so they are filled in automatically and not shown.

const STATES = "Tamil Nadu";

// Financial years (April to March) offered on the Company page: five back to two ahead.
const FY_NOW = (() => {
  const d = new Date();
  return d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
})();
const fyLabel = (y) => `${y}-${String(y + 1).slice(2)}`;
export const FY_CHOICES = Object.fromEntries(Array.from({ length: 8 }, (_, i) => FY_NOW + 2 - i).map((y) => [fyLabel(y), `FY ${fyLabel(y)} (Apr ${y} – Mar ${y + 1})`]));

export const GROUPS = ["Operations", "Customer care", "Finance", "Financial reports", "Fleet", "Parties", "Organisation", "Admin"];

// Finance pages. They are drawn by company-finance.js and keep their data in
// Supabase (see js/finance-store.js), not in TABLES. Access works the same way:
// the keys below can be given to a user like any table.
export const FINANCE_PAGES = {
  fin_overview: { label: "Finance overview", group: "Finance", about: "Billing, collections, receivables and cash and bank for every branch." },
  sales_order: { label: "Orders", group: "Finance", about: "Customer freight orders: lane, truck and the agreed rate. Bill them as the trips run." },
  sales_invoice: { label: "Invoices", group: "Finance", about: "GST tax invoices for freight and other charges. Saving an invoice posts it to the ledger." },
  payment_receipt: { label: "Payments received", group: "Finance", about: "Money received from customers, with TDS, set against their invoices." },
  receivables: { label: "Receivables", group: "Finance", about: "What each customer still owes, by how long it is overdue." },
  payment_voucher: { label: "Payments made", group: "Finance", about: "Lorry hire, diesel, toll, salaries, rent and other payments from cash or bank." },
  ledger: { label: "Ledgers", group: "Finance", about: "Chart of accounts with balances (trial balance). Open a ledger for its statement." },
  balance_sheet: { label: "Balance sheet", group: "Financial reports", about: "What the company owns and owes at the end of the chosen period." },
  profit_loss: { label: "Profit and loss", group: "Financial reports", about: "Income and expenses for the chosen period, with gross and net profit." },
  trial_balance: { label: "Trial balance", group: "Financial reports", about: "Every ledger's opening balance, movement in the chosen period and closing balance." },
  cash_flow: { label: "Cash flow", group: "Financial reports", about: "Money in and out of cash and bank in the chosen period, by activity." },
};
export const FINANCE_KEYS = Object.keys(FINANCE_PAGES);

// Roles are presets of page access. An admin can still tick pages one by one
// for each user. `scope` narrows which rows a role sees on a page.
// (The schema models this with role, permission and role_permission tables;
// here the role and page list are kept on the user to keep the prototype small.)
export const ROLES = {
  ADMIN: { label: "Admin", about: "Everything, including users.", pages: "*" },
  TRIP_MANAGER: { label: "Trip manager", about: "Leads, planning and running trips, customers.", pages: ["quote_request", "shipment", "shipment_event", "party", "party_address"] },
  CAPTAIN_MANAGER: {
    label: "Captain manager", about: "Own drivers and own trucks.", pages: ["driver", "vehicle", "vehicle_document", "employee"],
    scope: { vehicle: (r) => r.ownership === "OWN", driver: (r) => !r.transporter_id },
  },
  ACCOUNTANT: { label: "Finance", about: "Orders, invoices, payments, receivables, ledgers and financial reports.", pages: ["fin_overview", "sales_order", "sales_invoice", "payment_receipt", "receivables", "payment_voucher", "ledger", "balance_sheet", "profit_loss", "trial_balance", "cash_flow", "party", "party_address"] },
  CUSTOMER_EXECUTIVE: { label: "Customer executive", about: "Quote requests and complaint tickets from every portal.", pages: ["quote_request", "support_ticket"] },
  FLEET_MANAGER: {
    label: "Fleet manager", about: "Fleet companies, freelance truck owners and their trucks.", pages: ["transporter", "vehicle", "vehicle_document", "driver"],
    scope: { vehicle: (r) => r.ownership !== "OWN", driver: (r) => Boolean(r.transporter_id) },
  },
};

// Complaint tickets. The customer and truck captain portals offer the same categories.
export const TICKET_CATEGORIES = { DELAY: "Late pickup or delivery", DAMAGE: "Damaged or missing goods", BILLING: "Billing or payment", STAFF: "Driver or staff behaviour", BOOKING: "Booking or truck", APP: "Website or app", OTHER: "Something else" };
export const TICKET_STATUS = { OPEN: "Open", IN_PROGRESS: "In progress", WAITING: "Waiting for reply", RESOLVED: "Resolved", CLOSED: "Closed" };
export const TICKET_TONES = { OPEN: "is-live", IN_PROGRESS: "is-warn", WAITING: "is-warn", RESOLVED: "is-done", CLOSED: "is-done" };
export const TICKET_DONE = ["RESOLVED", "CLOSED"];

// One sample user per role, for trying the portal while it keeps its data in
// the browser. The login page lists them; they are never added with Supabase.
export const SAMPLE_USERS = [
  ["ADMIN", "Admin", "admin"], ["TRIP_MANAGER", "Trip Manager", "trips"], ["CAPTAIN_MANAGER", "Captain Manager", "captains"],
  ["ACCOUNTANT", "Finance", "finance"], ["CUSTOMER_EXECUTIVE", "Customer Executive", "care"], ["FLEET_MANAGER", "Fleet Manager", "fleet"],
].map(([role, full_name, username]) => ({ role, full_name, username, email: `${username}@globeexpress.test` }));

const VEHICLE_TYPES = { TRUCK: "Truck", TRAILER: "Tractor-trailer", CONTAINER: "Container carrier", MINI_TRUCK: "Mini truck", TEMPO: "Tempo", VAN: "Van" };

export const TABLES = {
  shipment: {
    label: "Trips", singular: "trip", group: "Operations", pk: "shipment_id",
    about: "One trip: customer delivery, supplier pickup or direct delivery, with truck, driver, LR, e-way bill, freight and proof of delivery.",
    title: (r) => r.shipment_no,
    unique: [["branch_id", "shipment_no"]],
    columns: [
      { name: "shipment_no", label: "Trip no.", type: "text", required: true, max: 40, upper: true, list: true, placeholder: "CHN/SH/26-27/0006" },
      { name: "shipment_date", label: "Date", type: "date", required: true, list: true },
      // INTERNAL_TRANSFER is left out: it needs a warehouse, and warehouses are not in this portal yet.
      { name: "shipment_type", label: "Type", type: "select", required: true, options: { CUSTOMER_DELIVERY: "Customer delivery", SUPPLIER_PICKUP: "Supplier pickup", RETURN_PICKUP: "Return pickup", DIRECT_DELIVERY: "Direct delivery" } },
      { name: "branch_id", label: "Branch", type: "ref", ref: "branch", required: true },
      { name: "from_party_id", label: "From party", type: "ref", ref: "party", list: true, hint: "Needed for direct delivery." },
      { name: "from_address_id", label: "From address", type: "ref", ref: "party_address" },
      { name: "to_party_id", label: "To party", type: "ref", ref: "party", list: true, hint: "Needed for customer and direct delivery." },
      { name: "to_address_id", label: "To address", type: "ref", ref: "party_address" },
      { name: "vehicle_id", label: "Truck", type: "ref", ref: "vehicle", list: true },
      { name: "driver_id", label: "Driver", type: "ref", ref: "driver", list: true },
      { name: "transporter_id", label: "Fleet company", type: "ref", ref: "transporter", hint: "For a hired truck." },
      { name: "lr_number", label: "LR number", type: "text", max: 40, upper: true },
      { name: "eway_bill_no", label: "E-way bill no.", type: "text", max: 20, format: "eway" },
      { name: "eway_bill_date", label: "E-way bill date", type: "date" },
      { name: "total_packages", label: "Packages", type: "number", min: 0, max: 100000, step: 1 },
      { name: "total_weight_kg", label: "Weight (kg)", type: "number", min: 0, max: 200000, step: 0.01 },
      { name: "freight_amount", label: "Freight", type: "money", required: true, default: 0, min: 0, list: true },
      { name: "freight_paid_by", label: "Freight paid by", type: "select", default: "COMPANY", options: { COMPANY: "Company", CUSTOMER: "Customer", SUPPLIER: "Supplier" } },
      { name: "odometer_start", label: "Odometer start", type: "number", min: 0, max: 9999999, step: 1 },
      { name: "odometer_end", label: "Odometer end", type: "number", min: 0, max: 9999999, step: 1 },
      { name: "dispatched_at", label: "Dispatched at", type: "datetime" },
      { name: "expected_at", label: "Expected at", type: "datetime" },
      { name: "delivered_at", label: "Delivered at", type: "datetime" },
      { name: "received_by_name", label: "Received by", type: "text", max: 150 },
      { name: "status", label: "Status", type: "select", required: true, default: "PLANNED", list: true,
        options: { PLANNED: "Planned", LOADING: "Loading", IN_TRANSIT: "In transit", UNLOADING: "Unloading", DELIVERED: "Delivered", CANCELLED: "Cancelled" },
        tones: { LOADING: "is-live", IN_TRANSIT: "is-live", UNLOADING: "is-live", DELIVERED: "is-done", CANCELLED: "is-off" } },
      // The next six are NOT in the schema document. A transport booking needs them,
      // so add them to the shipment table when the database is connected.
      // Order and AWB numbers are what a customer can track a load by on the main page.
      { name: "order_no", label: "Order number", type: "text", max: 40, upper: true, extra: true, hint: "The customer's order or PO number." },
      { name: "awb_number", label: "AWB number", type: "text", max: 40, upper: true, extra: true },
      { name: "goods_description", label: "Goods", type: "text", max: 200, extra: true },
      { name: "required_vehicle_type", label: "Truck needed", type: "select", options: VEHICLE_TYPES, extra: true },
      { name: "distance_km", label: "Distance (km)", type: "number", min: 0, max: 10000, step: 1, extra: true },
      { name: "source", label: "Booked by", type: "select", required: true, default: "STAFF", list: true, extra: true, options: { STAFF: "Staff", CUSTOMER: "Customer", LEAD: "Lead" }, tones: { CUSTOMER: "is-live", LEAD: "is-warn" } },
      { name: "remarks", label: "Remarks", type: "textarea", max: 500, wide: true },
    ],
    // CHECK rules from the schema, plus two common-sense ones.
    rules: [
      (r) => (r.shipment_type === "CUSTOMER_DELIVERY" && !r.to_party_id ? ["to_party_id", "A customer delivery needs a To party."] : null),
      (r) => (r.shipment_type === "DIRECT_DELIVERY" && !r.from_party_id ? ["from_party_id", "A direct delivery needs a From party."] : null),
      (r) => (r.shipment_type === "DIRECT_DELIVERY" && !r.to_party_id ? ["to_party_id", "A direct delivery needs a To party."] : null),
      (r) => (r.odometer_start != null && r.odometer_end != null && r.odometer_end < r.odometer_start ? ["odometer_end", "Odometer end cannot be less than the start."] : null),
      (r) => (r.status === "DELIVERED" && !r.delivered_at ? ["delivered_at", "Enter when it was delivered."] : null),
      (r) => (r.dispatched_at && r.delivered_at && r.delivered_at < r.dispatched_at ? ["delivered_at", "Delivery cannot be before dispatch."] : null),
    ],
  },

  // Not in the schema document: the website's "Request a quote" enquiries
  // (supabase/migrations/001_quote_request.sql defines this table).
  quote_request: {
    label: "Leads", singular: "lead", group: "Operations", pk: "quote_request_id",
    about: "Enquiries from the website quote form or added by staff. Follow up, quote, then convert a won lead into a trip.",
    title: (r) => `${r.company_name} (${r.pickup_location} to ${r.delivery_location})`,
    columns: [
      { name: "company_name", label: "Company", type: "text", required: true, max: 150, list: true },
      { name: "contact_name", label: "Contact", type: "text", required: true, max: 150, list: true },
      { name: "mobile_number", label: "Mobile number", type: "text", required: true, format: "mobile", list: true },
      { name: "email", label: "Email", type: "text", max: 150, format: "email" },
      { name: "pickup_location", label: "Pickup city", type: "text", required: true, max: 150, list: true },
      { name: "delivery_location", label: "Delivery city", type: "text", required: true, max: 150, list: true },
      { name: "service_type", label: "Service", type: "select", options: { FULL_TRUCKLOAD: "Full truckload", PART_LOAD: "Part load", CONTAINER: "Container movement", HEAVY_HAUL: "Heavy / project cargo", CONTRACT: "Contract logistics" } },
      { name: "cargo_description", label: "Cargo", type: "text", max: 200 },
      { name: "weight_tonnes", label: "Weight (tonnes)", type: "number", min: 0.1, max: 1000, step: 0.1 },
      { name: "pickup_date", label: "Pickup date", type: "date", list: true },
      { name: "source", label: "Source", type: "select", required: true, default: "PHONE", list: true, options: { WEBSITE: "Website", PHONE: "Phone", REFERRAL: "Referral", VISIT: "Visit" } },
      { name: "status", label: "Status", type: "select", required: true, default: "NEW", list: true,
        options: { NEW: "New", CONTACTED: "Contacted", QUOTED: "Quoted", WON: "Won", LOST: "Lost" },
        tones: { NEW: "is-live", QUOTED: "is-warn", WON: "is-done", LOST: "is-off" } },
      { name: "quoted_amount", label: "Quoted amount", type: "money", min: 0 },
      { name: "assigned_to_id", label: "Assigned to", type: "ref", ref: "employee" },
      { name: "shipment_id", label: "Converted to trip", type: "ref", ref: "shipment", readonly: true },
      { name: "remarks", label: "Notes", type: "textarea", max: 2000, wide: true },
    ],
  },

  // Not in the schema document: complaints raised in the customer and truck
  // captain portals, or added by staff for a phone call
  // (supabase/migrations/005_customer_care.sql defines this table).
  support_ticket: {
    label: "Complaint tickets", singular: "ticket", group: "Customer care", pk: "ticket_id",
    about: "Complaints from the customer portal, the truck captain portal and phone calls, in one list. Take a ticket, reply, then resolve it.",
    title: (r) => r.ticket_no ?? "Ticket",
    columns: [
      { name: "ticket_no", label: "Ticket no.", type: "text", readonly: true, list: true, hint: "Given automatically." },
      { name: "created_at", label: "Raised at", type: "datetime", readonly: true, list: true },
      { name: "raised_from", label: "Raised from", type: "select", required: true, default: "PHONE", list: true,
        options: { CUSTOMER: "Customer portal", CAPTAIN: "Truck captain portal", COMPANY: "Company portal", PHONE: "Phone call" },
        tones: { CUSTOMER: "is-live", CAPTAIN: "is-warn" } },
      { name: "raised_by_name", label: "Raised by", type: "text", required: true, max: 150, list: true },
      { name: "mobile_number", label: "Mobile number", type: "text", required: true, format: "mobile", list: true },
      { name: "party_id", label: "Customer", type: "ref", ref: "party" },
      { name: "transporter_id", label: "Fleet company", type: "ref", ref: "transporter", hint: "For a truck captain's ticket." },
      { name: "shipment_id", label: "About trip", type: "ref", ref: "shipment" },
      { name: "category", label: "Category", type: "select", required: true, list: true, options: TICKET_CATEGORIES },
      { name: "priority", label: "Priority", type: "select", required: true, default: "NORMAL", list: true,
        options: { LOW: "Low", NORMAL: "Normal", HIGH: "High", URGENT: "Urgent" }, tones: { HIGH: "is-warn", URGENT: "is-off" } },
      { name: "subject", label: "Subject", type: "text", required: true, max: 150, list: true, wide: true },
      { name: "description", label: "Complaint", type: "textarea", required: true, max: 2000, wide: true },
      { name: "status", label: "Status", type: "select", required: true, default: "OPEN", list: true, options: TICKET_STATUS, tones: TICKET_TONES },
      { name: "assigned_to_id", label: "Assigned to", type: "ref", ref: "app_user" },
      { name: "resolution", label: "Reply to the person who raised it", type: "textarea", max: 2000, wide: true, hint: "They see this reply in their portal." },
      { name: "resolved_at", label: "Resolved at", type: "datetime", readonly: true },
    ],
    rules: [(r) => (TICKET_DONE.includes(r.status) && !r.resolution ? ["resolution", "Write the reply before resolving or closing the ticket."] : null)],
  },

  shipment_event: {
    label: "Trip events", singular: "trip event", group: "Operations", pk: "event_id",
    about: "Timeline of a trip: loading, dispatch, checkpoints, arrival, unloading and delivery.",
    title: (r) => `${r.event_type} ${r.event_time ?? ""}`,
    columns: [
      { name: "shipment_id", label: "Trip", type: "ref", ref: "shipment", required: true, cascade: true, list: true },
      { name: "event_type", label: "Event", type: "select", required: true, list: true, options: { LOADING_STARTED: "Loading started", LOADING_DONE: "Loading done", DISPATCHED: "Dispatched", CHECKPOINT: "Checkpoint", ARRIVED: "Arrived", UNLOADING_STARTED: "Unloading started", UNLOADING_DONE: "Unloading done", DELIVERED: "Delivered", ISSUE: "Issue" }, tones: { ISSUE: "is-off", DELIVERED: "is-done" } },
      { name: "event_time", label: "Time", type: "datetime", required: true, list: true },
      { name: "location", label: "Location", type: "text", max: 150, list: true },
      { name: "done_by_id", label: "Done by", type: "ref", ref: "employee", list: true },
      { name: "loader_count", label: "Loaders", type: "number", min: 0, max: 200, step: 1 },
      { name: "loading_charges", label: "Loading charges", type: "money", default: 0, min: 0 },
      { name: "remarks", label: "Remarks", type: "text", max: 250, wide: true },
    ],
  },

  vehicle: {
    label: "Trucks", singular: "truck", group: "Fleet", pk: "vehicle_id",
    about: "Own and hired vehicles, with capacity.",
    title: (r) => r.vehicle_number,
    unique: [["vehicle_number"]],
    columns: [
      { name: "vehicle_number", label: "Vehicle number", type: "text", required: true, max: 20, format: "vehicle", list: true, placeholder: "TN-09-AB-1234" },
      { name: "vehicle_type", label: "Type", type: "select", list: true, options: VEHICLE_TYPES },
      { name: "make_model", label: "Make and model", type: "text", max: 100, list: true },
      { name: "ownership", label: "Ownership", type: "select", required: true, default: "OWN", list: true, options: { OWN: "Own", HIRED: "Hired", LEASED: "Leased" }, tones: { OWN: "is-done", HIRED: "is-live" } },
      { name: "transporter_id", label: "Fleet company", type: "ref", ref: "transporter", list: true, hint: "For a hired truck." },
      { name: "home_branch_id", label: "Home branch", type: "ref", ref: "branch" },
      { name: "capacity_kg", label: "Capacity (kg)", type: "number", min: 1, max: 100000, step: 0.01, list: true },
      { name: "chassis_number", label: "Chassis number", type: "text", max: 40, upper: true },
      { name: "engine_number", label: "Engine number", type: "text", max: 40, upper: true },
      { name: "fuel_type", label: "Fuel", type: "select", options: { DIESEL: "Diesel", CNG: "CNG", LNG: "LNG", ELECTRIC: "Electric", PETROL: "Petrol" } },
      { name: "is_active", label: "Active", type: "bool", default: true, list: true },
    ],
    rules: [(r) => (r.ownership === "HIRED" && !r.transporter_id ? ["transporter_id", "Choose the fleet company for a hired truck."] : null)],
  },

  vehicle_document: {
    label: "Truck documents", singular: "truck document", group: "Fleet", pk: "vehicle_doc_id",
    about: "RC book, insurance, fitness, permit, PUC and road tax for each truck, with expiry dates.",
    title: (r) => `${r.doc_type} ${r.doc_number}`,
    unique: [["vehicle_id", "doc_type", "doc_number"]],
    columns: [
      { name: "vehicle_id", label: "Truck", type: "ref", ref: "vehicle", required: true, cascade: true, list: true },
      { name: "doc_type", label: "Document", type: "select", required: true, list: true, options: { RC: "RC book", INSURANCE: "Insurance", FITNESS: "Fitness", PERMIT: "Permit", PUC: "PUC", ROAD_TAX: "Road tax" } },
      { name: "doc_number", label: "Document number", type: "text", required: true, max: 60, upper: true, list: true },
      { name: "issued_by", label: "Issued by", type: "text", max: 150 },
      { name: "issue_date", label: "Issue date", type: "date" },
      { name: "expiry_date", label: "Expiry date", type: "date", list: true, expiry: true },
      { name: "premium_amount", label: "Premium / fee", type: "money", min: 0 },
      { name: "reminder_days", label: "Remind before (days)", type: "number", required: true, default: 30, min: 0, max: 365, step: 1 },
    ],
    rules: [(r) => (r.issue_date && r.expiry_date && r.expiry_date < r.issue_date ? ["expiry_date", "Expiry cannot be before the issue date."] : null)],
  },

  driver: {
    label: "Drivers", singular: "driver", group: "Fleet", pk: "driver_id",
    about: "Own drivers and drivers from fleet companies, with licence number, class and expiry.",
    title: (r) => r.driver_name,
    unique: [["license_number"]],
    columns: [
      { name: "driver_name", label: "Driver name", type: "text", required: true, max: 150, list: true },
      { name: "mobile_number", label: "Mobile number", type: "text", required: true, format: "mobile", list: true },
      { name: "employee_id", label: "Employee", type: "ref", ref: "employee", hint: "For an own driver." },
      { name: "transporter_id", label: "Fleet company", type: "ref", ref: "transporter", list: true, hint: "For a hired driver." },
      { name: "license_number", label: "Licence number", type: "text", required: true, max: 30, upper: true, list: true },
      { name: "license_class", label: "Licence class", type: "select", options: { LMV: "LMV", HGMV: "HGMV", HPMV: "HPMV" }, list: true },
      { name: "license_issue_date", label: "Licence issued", type: "date" },
      { name: "license_expiry", label: "Licence expiry", type: "date", required: true, list: true, expiry: true },
      { name: "address", label: "Address", type: "text", max: 250, wide: true },
      { name: "is_active", label: "Active", type: "bool", default: true },
    ],
    rules: [(r) => (r.license_issue_date && r.license_expiry && r.license_expiry < r.license_issue_date ? ["license_expiry", "Expiry cannot be before the issue date."] : null)],
  },

  transporter: {
    label: "Fleet companies", singular: "fleet company", group: "Fleet", pk: "transporter_id",
    about: "Outside transport companies whose trucks you hire.",
    title: (r) => r.transporter_name,
    columns: [
      { name: "transporter_name", label: "Company name", type: "text", required: true, max: 150, list: true },
      { name: "tax_number", label: "GSTIN", type: "text", format: "gstin", list: true },
      { name: "contact_person", label: "Contact person", type: "text", max: 100, list: true },
      { name: "mobile_number", label: "Mobile number", type: "text", format: "mobile", list: true },
      { name: "address", label: "Address", type: "text", max: 250, list: true, wide: true },
      { name: "party_id", label: "Party (to pay freight bills)", type: "ref", ref: "party" },
      { name: "is_active", label: "Active", type: "bool", default: true, list: true },
    ],
  },

  party: {
    label: "Customers and suppliers", singular: "party", group: "Parties", pk: "party_id",
    about: "Customers and suppliers in one list, with contact, tax number and credit terms.",
    title: (r) => r.party_name,
    unique: [["party_code"]],
    columns: [
      { name: "party_code", label: "Code", type: "text", required: true, max: 30, upper: true, list: true, placeholder: "C0002" },
      { name: "party_type", label: "Type", type: "select", required: true, list: true, options: { CUSTOMER: "Customer", SUPPLIER: "Supplier", BOTH: "Both" } },
      { name: "party_name", label: "Name", type: "text", required: true, max: 200, list: true },
      { name: "contact_person", label: "Contact person", type: "text", max: 150 },
      { name: "mobile_number", label: "Mobile number", type: "text", required: true, format: "mobile", list: true },
      { name: "alt_mobile_number", label: "Alternate mobile", type: "text", format: "mobile" },
      { name: "email", label: "Email", type: "text", max: 150, format: "email" },
      { name: "tax_number", label: "GSTIN", type: "text", format: "gstin", list: true },
      { name: "pan_number", label: "PAN", type: "text", format: "pan" },
      { name: "tax_registration", label: "Tax registration", type: "select", default: "REGULAR", options: { REGULAR: "Regular", COMPOSITION: "Composition", UNREGISTERED: "Unregistered", CONSUMER: "Consumer" } },
      { name: "credit_limit", label: "Credit limit", type: "money", default: 0, min: 0, list: true },
      { name: "credit_days", label: "Credit days", type: "number", default: 0, min: 0, max: 365, step: 1, list: true },
      { name: "home_branch_id", label: "Home branch", type: "ref", ref: "branch" },
      { name: "is_active", label: "Active", type: "bool", default: true },
    ],
  },

  party_address: {
    label: "Addresses", singular: "address", group: "Parties", pk: "address_id",
    about: "Billing and shipping addresses of customers and suppliers.",
    title: (r) => [r.address_line1, r.city].filter(Boolean).join(", "),
    columns: [
      { name: "party_id", label: "Party", type: "ref", ref: "party", required: true, cascade: true, list: true },
      { name: "address_type", label: "Type", type: "select", required: true, default: "BILLING", list: true, options: { BILLING: "Billing", SHIPPING: "Shipping" } },
      { name: "address_line1", label: "Address line 1", type: "text", max: 200, list: true },
      { name: "address_line2", label: "Address line 2", type: "text", max: 200 },
      { name: "area", label: "Area", type: "text", max: 100 },
      { name: "city", label: "City", type: "text", required: true, max: 100, list: true },
      { name: "district", label: "District", type: "text", max: 100 },
      { name: "state", label: "State", type: "text", max: 100, default: STATES, list: true },
      { name: "state_code", label: "State code", type: "text", format: "statecode", hint: "Two digits, e.g. 33." },
      { name: "pincode", label: "PIN code", type: "text", format: "pincode", list: true },
      { name: "is_default", label: "Default address", type: "bool", default: true },
    ],
  },

  employee: {
    label: "Employees", singular: "employee", group: "Organisation", pk: "employee_id",
    about: "Staff of the company, with branch, joining date and bank details.",
    title: (r) => r.full_name,
    unique: [["employee_code"]],
    columns: [
      { name: "employee_code", label: "Code", type: "text", required: true, max: 20, upper: true, list: true, placeholder: "E009" },
      { name: "full_name", label: "Full name", type: "text", required: true, max: 150, list: true },
      { name: "gender", label: "Gender", type: "select", options: { MALE: "Male", FEMALE: "Female", OTHER: "Other" } },
      { name: "date_of_birth", label: "Date of birth", type: "date", notFuture: true },
      { name: "mobile_number", label: "Mobile number", type: "text", required: true, format: "mobile", list: true },
      { name: "email", label: "Email", type: "text", max: 150, format: "email" },
      { name: "branch_id", label: "Branch", type: "ref", ref: "branch", required: true, list: true },
      { name: "employment_type", label: "Employment", type: "select", required: true, default: "PERMANENT", list: true, options: { PERMANENT: "Permanent", CONTRACT: "Contract", PROBATION: "Probation", TRAINEE: "Trainee", PART_TIME: "Part time" } },
      { name: "date_of_joining", label: "Date of joining", type: "date", required: true, list: true },
      { name: "date_of_exit", label: "Date of exit", type: "date" },
      { name: "pan_number", label: "PAN", type: "text", format: "pan" },
      { name: "bank_name", label: "Bank name", type: "text", max: 100 },
      { name: "bank_account_no", label: "Bank account no.", type: "text", max: 40, format: "account" },
      { name: "bank_ifsc", label: "IFSC", type: "text", format: "ifsc" },
      { name: "emergency_contact", label: "Emergency contact", type: "text", max: 100 },
      { name: "address", label: "Address", type: "textarea", max: 500, wide: true },
      { name: "is_active", label: "Active", type: "bool", default: true, list: true },
    ],
    rules: [(r) => (r.date_of_exit && r.date_of_joining && r.date_of_exit < r.date_of_joining ? ["date_of_exit", "Exit cannot be before joining."] : null)],
  },

  branch: {
    label: "Branches", singular: "branch", group: "Organisation", pk: "branch_id",
    about: "Each location of the company.",
    title: (r) => r.branch_name,
    unique: [["branch_code"]],
    columns: [
      { name: "branch_code", label: "Code", type: "text", required: true, max: 20, upper: true, list: true, placeholder: "CBE" },
      { name: "branch_name", label: "Branch name", type: "text", required: true, max: 150, list: true },
      { name: "is_head_office", label: "Head office", type: "bool", default: false, list: true },
      { name: "tax_number", label: "GSTIN", type: "text", format: "gstin" },
      { name: "address_line1", label: "Address line 1", type: "text", max: 200 },
      { name: "address_line2", label: "Address line 2", type: "text", max: 200 },
      { name: "city", label: "City", type: "text", max: 100, list: true },
      { name: "district", label: "District", type: "text", max: 100 },
      { name: "state", label: "State", type: "text", max: 100, default: STATES, list: true },
      { name: "state_code", label: "State code", type: "text", format: "statecode" },
      { name: "pincode", label: "PIN code", type: "text", format: "pincode" },
      { name: "phone", label: "Phone", type: "text", max: 20, format: "phone", list: true },
      { name: "email", label: "Email", type: "text", max: 150, format: "email" },
      { name: "manager_name", label: "Manager", type: "text", max: 150, list: true },
      { name: "is_active", label: "Active", type: "bool", default: true, list: true },
    ],
  },

  company: {
    label: "Company", singular: "company", group: "Organisation", pk: "company_id", single: true,
    about: "Master record of the business: legal name, GSTIN, address and contact.",
    title: (r) => r.company_name,
    columns: [
      { name: "company_code", label: "Code", type: "text", required: true, max: 20, upper: true, list: true },
      { name: "company_name", label: "Company name", type: "text", required: true, max: 200, list: true },
      { name: "legal_name", label: "Legal name", type: "text", max: 200 },
      { name: "tax_number", label: "GSTIN", type: "text", format: "gstin", list: true },
      { name: "pan_number", label: "PAN", type: "text", format: "pan" },
      { name: "cin_number", label: "CIN", type: "text", max: 30, upper: true },
      { name: "address_line1", label: "Address line 1", type: "text", max: 200 },
      { name: "address_line2", label: "Address line 2", type: "text", max: 200 },
      { name: "city", label: "City", type: "text", max: 100, list: true },
      { name: "state", label: "State", type: "text", max: 100, default: STATES },
      { name: "state_code", label: "State code", type: "text", format: "statecode" },
      { name: "pincode", label: "PIN code", type: "text", format: "pincode" },
      { name: "phone", label: "Phone", type: "text", max: 20, format: "phone", list: true },
      { name: "email", label: "Email", type: "text", max: 150, format: "email", list: true },
      { name: "website", label: "Website", type: "text", max: 150 },
      { name: "current_fy", label: "Financial year in use", type: "select", required: true, default: fyLabel(FY_NOW), list: true, options: FY_CHOICES,
        hint: "Finance screens and reports open on this year. You can also change it from the year in the page header." },
      { name: "is_active", label: "Active", type: "bool", default: true },
    ],
  },

  app_user: {
    label: "Users", singular: "user", group: "Admin", pk: "user_id", adminOnly: true,
    about: "Staff who can sign in to this portal, their role and the pages they can open.",
    title: (r) => r.full_name || r.username,
    unique: [["username"], ["email"]],
    columns: [
      { name: "full_name", label: "Full name", type: "text", required: true, max: 150, list: true, extra: true },
      { name: "username", label: "Username", type: "text", required: true, max: 60, format: "username", list: true },
      { name: "email", label: "Work email", type: "text", required: true, max: 150, format: "email", lower: true, list: true, hint: "Used to sign in." },
      { name: "mobile_number", label: "Mobile number", type: "text", format: "mobile" },
      { name: "employee_id", label: "Employee", type: "ref", ref: "employee" },
      { name: "default_branch_id", label: "Default branch", type: "ref", ref: "branch" },
      { name: "role", label: "Role", type: "select", required: true, default: "TRIP_MANAGER", list: true, extra: true, options: Object.fromEntries(Object.entries(ROLES).map(([k, r]) => [k, r.label])), tones: { ADMIN: "is-live" } },
      { name: "pages", label: "Pages this user can open", type: "pages", list: true, wide: true, extra: true },
      { name: "is_active", label: "Can sign in", type: "bool", default: true, list: true },
    ],
  },
};

// Pattern checks used by `format`. Each returns an error message or "".
export const FORMATS = {
  mobile: (v) => (/^[6-9]\d{9}$/.test(v) ? "" : "Enter a 10-digit mobile number starting with 6 to 9."),
  phone: (v) => (/^[0-9+\-\s]{6,20}$/.test(v) ? "" : "Enter a valid phone number."),
  email: (v) => (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? "" : "Enter a valid email address."),
  gstin: (v) => (/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(v) ? "" : "Enter a valid 15-character GSTIN."),
  pan: (v) => (/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(v) ? "" : "Enter a valid 10-character PAN."),
  ifsc: (v) => (/^[A-Z]{4}0[A-Z0-9]{6}$/.test(v) ? "" : "Enter a valid 11-character IFSC."),
  account: (v) => (/^\d{6,20}$/.test(v) ? "" : "Enter the account number in digits only."),
  pincode: (v) => (/^[1-9]\d{5}$/.test(v) ? "" : "Enter a 6-digit PIN code."),
  statecode: (v) => (/^\d{2}$/.test(v) ? "" : "Enter the 2-digit state code."),
  eway: (v) => (/^\d{12}$/.test(v) ? "" : "An e-way bill number has 12 digits."),
  username: (v) => (/^[a-z0-9._-]{3,60}$/.test(v) ? "" : "Use 3 or more lower-case letters, digits, dots or dashes."),
  vehicle: (v) => (/^([A-Z]{2}-\d{2}(-[A-Z]{1,3})?-\d{4}|\d{2}-BH-\d{4}-[A-Z]{1,2})$/.test(v) ? "" : "Enter a valid vehicle number, for example TN-09-AB-1234."),
};
// Formats whose values are stored in capitals.
export const UPPER_FORMATS = new Set(["gstin", "pan", "ifsc", "vehicle"]);
