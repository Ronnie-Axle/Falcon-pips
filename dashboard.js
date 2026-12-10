// dashboard.js
// Member dashboard: shows the customer their payment status and, once an admin
// verifies the payment, unlocks the broker-credentials form ("Apply for management").

import { auth, db, authPersistenceReady } from "./firebase.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
  addDoc,
  collection,
  getDocs,
  query,
  serverTimestamp,
  where,
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import { isAdmin } from "./roles.js";

const subsList = document.getElementById("my-subscriptions");
const brokerSection = document.getElementById("broker-section");
const adminTab = document.getElementById("admin-tab");

let currentUser = null;
let subscriptions = [];
let brokerAccount = null;

const STATUS_STYLES = {
  pending: "text-amber-300 border-amber-400/30 bg-amber-400/10",
  active: "text-emerald-300 border-emerald-500/30 bg-emerald-500/10",
  rejected: "text-brand-rose border-brand-rose/30 bg-brand-rose/10",
  submitted: "text-emerald-300 border-emerald-500/30 bg-emerald-500/10",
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
  return date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function badge(status) {
  const cls = STATUS_STYLES[status] || STATUS_STYLES.pending;
  return (
    '<span class="inline-flex items-center text-[10px] font-mono uppercase tracking-wider rounded-full border px-2.5 py-1 ' +
    cls +
    '">' +
    escapeHtml(status || "pending") +
    "</span>"
  );
}

function renderSubscriptions() {
  if (!subsList) return;
  if (!subscriptions.length) {
    subsList.innerHTML =
      '<p class="text-sm text-white/50 py-6 text-center">You have no subscriptions yet. ' +
      '<a href="pricing.html" class="text-brand-lime hover:underline">Browse plans</a>.</p>';
    return;
  }
  subsList.innerHTML = subscriptions
    .map((item) => {
      return [
        '<div class="flex items-center justify-between gap-3 rounded-xl bg-white/[0.03] border border-white/10 p-4">',
        "  <div>",
        '    <p class="text-sm font-semibold text-white">' + escapeHtml(item.plan_name || "Plan") + "</p>",
        '    <p class="text-xs text-white/50 mt-0.5">$' + escapeHtml(item.plan_price) + (item.plan_period === "monthly" ? " / month" : "") + " · " + escapeHtml(formatDate(item.created_at)) + "</p>",
        "  </div>",
        badge(item.status),
        "</div>",
      ].join("");
    })
    .join("");
}

function lockedHtml() {
  return [
    '<div class="rounded-2xl border border-white/10 bg-white/[0.02] p-6 text-center">',
    '  <div class="w-12 h-12 rounded-full bg-white/[0.04] grid place-items-center mx-auto mb-4" aria-hidden="true">',
    '    <svg class="w-6 h-6 text-white/45" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
    "  </div>",
    '  <h3 class="text-base font-semibold text-white mb-1">Broker connection locked</h3>',
    '  <p class="text-sm text-white/60 max-w-md mx-auto">This form unlocks automatically once our desk verifies your payment. Submit your reference at checkout and we will activate your plan.</p>',
    '  <a href="pricing.html" class="inline-flex mt-5 text-xs font-semibold text-brand-midnight bg-brand-lime hover:bg-[#d3f77a] rounded-full px-5 py-2.5 transition-colors">View plans</a>',
    "</div>",
  ].join("");
}

function submittedHtml() {
  return [
    '<div class="glass-card rounded-2xl p-6 border border-brand-lime/25">',
    '  <div class="flex items-center justify-between gap-3 mb-4">',
    '    <h3 class="text-base font-semibold text-white">Broker account connected</h3>',
    badge("submitted"),
    "  </div>",
    '  <dl class="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 text-sm">',
    '    <div><dt class="text-white/45 text-xs">Broker</dt><dd class="text-white">' + escapeHtml(brokerAccount.broker || "—") + "</dd></div>",
    '    <div><dt class="text-white/45 text-xs">Server</dt><dd class="text-white break-all">' + escapeHtml(brokerAccount.server || "—") + "</dd></div>",
    '    <div><dt class="text-white/45 text-xs">Account login</dt><dd class="text-white break-all">' + escapeHtml(brokerAccount.account_login || "—") + "</dd></div>",
    '    <div><dt class="text-white/45 text-xs">Investor password</dt><dd class="text-white">••••••••</dd></div>',
    "  </dl>",
    brokerAccount.goals
      ? '  <div class="mt-4 rounded-xl bg-white/[0.03] border border-white/10 p-3"><p class="text-[10px] uppercase tracking-wider text-white/45 mb-1">Goals</p><p class="text-sm text-white/70">' + escapeHtml(brokerAccount.goals) + "</p></div>"
      : "",
    '  <p class="text-xs text-white/45 mt-4">Need to change these details? Contact the desk on WhatsApp at 0708088624.</p>',
    "</div>",
  ].join("");
}

function formHtml() {
  return [
    '<form data-broker-form class="glass-card rounded-2xl p-6 border border-white/10 space-y-5">',
    '  <div class="flex items-start gap-3 rounded-xl bg-brand-lime/[0.06] border border-brand-lime/20 p-4">',
    '    <svg class="w-5 h-5 text-brand-lime shrink-0 mt-0.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M15 7a4 4 0 1 1-3.9 5H8l-2 2-2-2 2-2h3.1A4 4 0 0 1 15 7z"/></svg>',
    '    <p class="text-xs text-white/70 leading-relaxed">This is where you connect your broker account. Your login is used only by our desk to place trades on your behalf, and it is visible to nobody else.</p>',
    "  </div>",
    '  <div class="space-y-2">',
    '    <label class="block text-sm font-medium text-white" for="b-broker">Broker</label>',
    '    <input id="b-broker" name="broker" required placeholder="e.g. Exness, XM, Deriv" class="field-control" />',
    "  </div>",
    '  <div class="space-y-2">',
    '    <label class="block text-sm font-medium text-white" for="b-server">Server</label>',
    '    <input id="b-server" name="server" required placeholder="e.g. Exness-MT5Real8" class="field-control" />',
    "  </div>",
    '  <div class="space-y-2">',
    '    <label class="block text-sm font-medium text-white" for="b-login">Account number / login</label>',
    '    <input id="b-login" name="account_login" required class="field-control" />',
    "  </div>",
    '  <div class="space-y-2">',
    '    <label class="block text-sm font-medium text-white" for="b-pass">Investor / master password</label>',
    '    <input id="b-pass" name="investor_password" type="password" required class="field-control" />',
    "  </div>",
    '  <div class="space-y-2">',
    '    <label class="block text-sm font-medium text-white" for="b-goals">Tell us about your goals</label>',
    '    <textarea id="b-goals" name="goals" rows="5" class="field-control resize-y"></textarea>',
    "  </div>",
    '  <p data-broker-error class="hidden text-xs text-brand-rose"></p>',
    '  <button type="submit" class="w-full h-12 rounded-xl font-semibold text-brand-midnight bg-emerald-400 hover:bg-emerald-300 transition-colors">Apply for management</button>',
    "</form>",
  ].join("");
}

function renderBrokerSection() {
  if (!brokerSection) return;
  if (brokerAccount) {
    brokerSection.innerHTML = submittedHtml();
    return;
  }
  const hasActive = subscriptions.some((s) => s.status === "active");
  if (!hasActive) {
    brokerSection.innerHTML = lockedHtml();
    return;
  }
  brokerSection.innerHTML = formHtml();
  bindBrokerForm();
}

function bindBrokerForm() {
  const form = brokerSection.querySelector("[data-broker-form]");
  if (!form) return;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const errorEl = form.querySelector("[data-broker-error]");
    const submit = form.querySelector('button[type="submit"]');
    const values = Object.fromEntries(new FormData(form).entries());

    errorEl.classList.add("hidden");
    if (!values.broker || !values.server || !values.account_login || !values.investor_password) {
      errorEl.textContent = "Please complete the required fields.";
      errorEl.classList.remove("hidden");
      return;
    }

    submit.disabled = true;
    const original = submit.textContent;
    submit.textContent = "Submitting…";

    try {
      await authPersistenceReady;
      const activeSub = subscriptions.find((s) => s.status === "active");
      await addDoc(collection(db, "brokerAccounts"), {
        user_id: currentUser.uid,
        user_email: currentUser.email || "",
        subscription_id: activeSub ? activeSub.id : null,
        plan_name: activeSub ? activeSub.plan_name : "",
        broker: values.broker,
        server: values.server,
        account_login: values.account_login,
        investor_password: values.investor_password,
        goals: values.goals || "",
        status: "submitted",
        created_at: serverTimestamp(),
      });
      brokerAccount = { ...values, created_at: new Date() };
      renderBrokerSection();
    } catch (error) {
      errorEl.textContent = "We could not save your details just now. Please try again.";
      errorEl.classList.remove("hidden");
      submit.disabled = false;
      submit.textContent = original;
    }
  });
}

async function loadData() {
  try {
    const [subsSnap, brokerSnap] = await Promise.all([
      getDocs(query(collection(db, "subscriptions"), where("user_id", "==", currentUser.uid))),
      getDocs(query(collection(db, "brokerAccounts"), where("user_id", "==", currentUser.uid))),
    ]);
    subscriptions = subsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    subscriptions.sort((a, b) => {
      const at = a.created_at && a.created_at.toDate ? a.created_at.toDate().getTime() : 0;
      const bt = b.created_at && b.created_at.toDate ? b.created_at.toDate().getTime() : 0;
      return bt - at;
    });
    brokerAccount = brokerSnap.empty ? null : { id: brokerSnap.docs[0].id, ...brokerSnap.docs[0].data() };
  } catch (error) {
    subscriptions = [];
    brokerAccount = null;
  }
  renderSubscriptions();
  renderBrokerSection();
}

onAuthStateChanged(auth, (user) => {
  currentUser = user;
  if (adminTab) adminTab.hidden = !isAdmin(user);
  if (!user) return;
  loadData();
});
