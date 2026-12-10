// admin.js
// Admin dashboard: review payment requests, verify a customer has paid,
// and view the broker credentials customers submit after verification.

import { auth, db, authPersistenceReady } from "./firebase.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
  collection,
  doc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import { isAdmin } from "./roles.js";

const gate = document.getElementById("admin-gate");
const gateMessage = document.getElementById("admin-gate-message");
const content = document.getElementById("admin-content");

const subscriptionsList = document.getElementById("admin-subscriptions");
const brokersList = document.getElementById("admin-brokers");
const statPending = document.getElementById("stat-pending");
const statActive = document.getElementById("stat-active");
const statBrokers = document.getElementById("stat-brokers");

let subscriptions = [];
let brokerAccounts = [];
let activeFilter = "pending";

const STATUS_STYLES = {
  pending: "text-amber-300 border-amber-400/30 bg-amber-400/10",
  active: "text-emerald-300 border-emerald-500/30 bg-emerald-500/10",
  rejected: "text-brand-rose border-brand-rose/30 bg-brand-rose/10",
};

function escapeHtml(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, (char) => {
    switch (char) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      case "'":
        return "&#39;";
      default:
        return char;
    }
  });
}

function formatDate(value) {
  if (!value) return "—";
  const date = typeof value.toDate === "function" ? value.toDate() : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function showGate(message) {
  if (content) content.hidden = true;
  if (gate) gate.hidden = false;
  if (gateMessage) gateMessage.textContent = message;
}

function showContent() {
  if (gate) gate.hidden = true;
  if (content) content.hidden = false;
}

function statusBadge(status) {
  const cls = STATUS_STYLES[status] || STATUS_STYLES.pending;
  return (
    '<span class="inline-flex items-center text-[10px] font-mono uppercase tracking-wider rounded-full border px-2.5 py-1 ' +
    cls +
    '">' +
    escapeHtml(status || "pending") +
    "</span>"
  );
}

function subscriptionCard(item) {
  const actions =
    item.status === "pending"
      ? [
          '<div class="flex flex-wrap gap-2 mt-4">',
          '  <button type="button" data-verify="' + escapeHtml(item.id) + '" class="text-xs font-semibold text-brand-midnight bg-brand-lime hover:bg-[#d3f77a] rounded-full px-4 py-2 transition-colors">Verify payment</button>',
          '  <button type="button" data-reject="' + escapeHtml(item.id) + '" class="text-xs font-medium text-brand-rose border border-brand-rose/30 hover:bg-brand-rose/10 rounded-full px-4 py-2 transition-colors">Reject</button>',
          "</div>",
        ].join("")
      : "";

  return [
    '<article class="glass-card rounded-2xl p-5 border border-white/10">',
    '  <div class="flex items-start justify-between gap-3 mb-3">',
    "    <div>",
    '      <p class="text-sm font-semibold text-white">' + escapeHtml(item.plan_name || "Plan") + "</p>",
    '      <p class="text-xs text-white/55 mt-0.5">' + escapeHtml(item.contact_name || "—") + " · " + escapeHtml(item.contact_email || "—") + "</p>",
    "    </div>",
    statusBadge(item.status),
    "  </div>",
    '  <dl class="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">',
    '    <div><dt class="text-white/45">Amount</dt><dd class="text-white">$' + escapeHtml(item.plan_price) + (item.plan_period === "monthly" ? " / month" : "") + "</dd></div>",
    '    <div><dt class="text-white/45">Type</dt><dd class="text-white">' + escapeHtml(item.kind || "platform") + "</dd></div>",
    '    <div><dt class="text-white/45">Paid with</dt><dd class="text-white">' + escapeHtml(item.payment_method || "—") + "</dd></div>",
    '    <div><dt class="text-white/45">Submitted</dt><dd class="text-white">' + escapeHtml(formatDate(item.created_at)) + "</dd></div>",
    "  </dl>",
    '  <div class="mt-3 rounded-xl bg-white/[0.03] border border-white/10 p-3">',
    '    <p class="text-[10px] uppercase tracking-wider text-white/45 mb-1">Transaction reference</p>',
    '    <code class="text-xs text-brand-lime break-all">' + escapeHtml(item.payment_reference || "—") + "</code>",
    item.notes
      ? '    <p class="text-[11px] text-white/55 mt-2">Notes: ' + escapeHtml(item.notes) + "</p>"
      : "",
    "  </div>",
    actions,
    "</article>",
  ].join("");
}

function brokerCard(item) {
  const masked = "••••••••";
  return [
    '<article class="glass-card rounded-2xl p-5 border border-white/10">',
    '  <div class="flex items-start justify-between gap-3 mb-3">',
    "    <div>",
    '      <p class="text-sm font-semibold text-white">' + escapeHtml(item.broker || "Broker") + "</p>",
    '      <p class="text-xs text-white/55 mt-0.5">' + escapeHtml(item.user_email || "—") + "</p>",
    "    </div>",
    '    <span class="inline-flex items-center text-[10px] font-mono uppercase tracking-wider rounded-full border px-2.5 py-1 ' + (STATUS_STYLES.active) + '">' + escapeHtml(item.status || "submitted") + "</span>",
    "  </div>",
    '  <dl class="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">',
    '    <div><dt class="text-white/45">Server</dt><dd class="text-white break-all">' + escapeHtml(item.server || "—") + "</dd></div>",
    '    <div><dt class="text-white/45">Account login</dt><dd class="text-white break-all">' + escapeHtml(item.account_login || "—") + "</dd></div>",
    '    <div><dt class="text-white/45">Investor password</dt><dd class="text-white break-all"><span data-secret>' + masked + '</span> <button type="button" data-reveal class="text-[10px] text-brand-lime ml-1" data-value="' + escapeHtml(item.investor_password || "") + '">Show</button></dd></div>',
    '    <div><dt class="text-white/45">Submitted</dt><dd class="text-white">' + escapeHtml(formatDate(item.created_at)) + "</dd></div>",
    "  </dl>",
    item.goals
      ? '  <div class="mt-3 rounded-xl bg-white/[0.03] border border-white/10 p-3"><p class="text-[10px] uppercase tracking-wider text-white/45 mb-1">Goals</p><p class="text-xs text-white/70">' + escapeHtml(item.goals) + "</p></div>"
      : "",
    "</article>",
  ].join("");
}

function render() {
  if (statPending) statPending.textContent = String(subscriptions.filter((s) => s.status === "pending").length);
  if (statActive) statActive.textContent = String(subscriptions.filter((s) => s.status === "active").length);
  if (statBrokers) statBrokers.textContent = String(brokerAccounts.length);

  const filtered =
    activeFilter === "all" ? subscriptions : subscriptions.filter((s) => (s.status || "pending") === activeFilter);

  if (subscriptionsList) {
    subscriptionsList.innerHTML = filtered.length
      ? filtered.map(subscriptionCard).join("")
      : '<p class="text-sm text-white/50 py-8 text-center">No ' + escapeHtml(activeFilter) + " requests.</p>";
  }

  if (brokersList) {
    brokersList.innerHTML = brokerAccounts.length
      ? brokerAccounts.map(brokerCard).join("")
      : '<p class="text-sm text-white/50 py-8 text-center">No broker accounts submitted yet.</p>';
  }
}

async function loadData() {
  try {
    const [subsSnap, brokersSnap] = await Promise.all([
      getDocs(query(collection(db, "subscriptions"), orderBy("created_at", "desc"))),
      getDocs(query(collection(db, "brokerAccounts"), orderBy("created_at", "desc"))),
    ]);
    subscriptions = subsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    brokerAccounts = brokersSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    render();
  } catch (error) {
    if (subscriptionsList) {
      subscriptionsList.innerHTML =
        '<p class="text-sm text-brand-rose py-8 text-center">Could not load data (' +
        escapeHtml(error && error.code ? error.code : "error") +
        "). Check your Firestore rules.</p>";
    }
  }
}

document.addEventListener("click", async (event) => {
  const reveal = event.target.closest("[data-reveal]");
  if (reveal) {
    const secret = reveal.parentElement.querySelector("[data-secret]");
    const shown = reveal.getAttribute("data-revealed") === "true";
    if (secret) secret.textContent = shown ? "••••••••" : reveal.getAttribute("data-value") || "";
    reveal.textContent = shown ? "Show" : "Hide";
    reveal.setAttribute("data-revealed", shown ? "false" : "true");
    return;
  }

  const filter = event.target.closest("[data-filter]");
  if (filter) {
    activeFilter = filter.getAttribute("data-filter");
    document.querySelectorAll("[data-filter]").forEach((button) => {
      button.classList.toggle("is-active", button === filter);
    });
    render();
    return;
  }

  const verify = event.target.closest("[data-verify]");
  if (verify) {
    await setStatus(verify.getAttribute("data-verify"), "active", verify);
    return;
  }

  const reject = event.target.closest("[data-reject]");
  if (reject) {
    await setStatus(reject.getAttribute("data-reject"), "rejected", reject);
  }
});

async function setStatus(id, status, button) {
  const previous = button.textContent;
  button.disabled = true;
  button.textContent = "Saving…";
  try {
    await updateDoc(doc(db, "subscriptions", id), {
      status,
      verified_at: serverTimestamp(),
      verified_by: auth.currentUser ? auth.currentUser.email : null,
    });
    const item = subscriptions.find((s) => s.id === id);
    if (item) item.status = status;
    render();
  } catch (error) {
    button.disabled = false;
    button.textContent = previous;
    window.alert("Could not update this request. Check your Firestore rules.");
  }
}

onAuthStateChanged(auth, (user) => {
  if (!user) {
    showGate("Sign in with an admin account to open the dashboard.");
    return;
  }
  if (!isAdmin(user)) {
    showGate("This account is not authorised to view the admin dashboard.");
    return;
  }
  showContent();
  if (content && content.getAttribute("data-loaded") !== "true") {
    content.setAttribute("data-loaded", "true");
    loadData();
  }
});
