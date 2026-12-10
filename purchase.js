// purchase.js
// Shared "purchase a bot / subscribe to a plan" checkout flow.
// Mirrors the flow used on the reference site (masked-falcon-pips-ai.base44.app):
//   1. Open checkout from a bot "Subscribe" or plan "Choose" button.
//   2. If not signed in -> "Members only" gate -> create account / log in.
//   3. Signed in -> show payment details (copyable) + payment form.
//   4. "I have paid — submit" -> save a pending request to Firestore.
//   5. Success screen with a WhatsApp "send proof" button.

import { auth, db, authPersistenceReady } from "./firebase.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
  addDoc,
  collection,
  doc,
  getDoc,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

const WHATSAPP_NUMBER = "256708088624";
const WHATSAPP_DISPLAY = "0708088624";
const MODAL_ID = "checkout-modal";
const COLLECTION = "subscriptions";

// Payment methods listed on the reference site (manual verification).
const PAYMENT_METHODS = [
  {
    name: "Binance (ERC20)",
    network: "Ethereum — ERC20",
    value: "0xa2344f4ccf2ec7358cf26cfef6449a7677baa54d",
    holder: "Laasi Ezra",
  },
  {
    name: "Mobile Money",
    network: "MTN / Airtel",
    value: "0708088624",
    holder: "Laasi Ezra",
  },
  {
    name: "Bank Transfer",
    network: "Diamond Trust Bank",
    value: "733204801",
    holder: "Laasi Ezra",
  },
];

let currentUser = null;
let currentPlan = null;
let userProfile = null;
let lastSubmission = null;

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

function injectStyles() {
  if (document.getElementById("fp-purchase-styles")) return;
  const style = document.createElement("style");
  style.id = "fp-purchase-styles";
  style.textContent = [
    "#" + MODAL_ID + "{position:fixed;inset:0;z-index:60;display:none;align-items:center;justify-content:center;padding:1rem;background:rgba(0,0,0,0.78);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);}",
    "#" + MODAL_ID + ".is-open{display:flex;}",
    ".fp-checkout-card{width:100%;max-width:33rem;max-height:90vh;overflow-y:auto;position:relative;}",
    ".field-control{width:100%;border-radius:0.75rem;border:1px solid rgba(255,255,255,0.15);background:rgba(7,29,22,0.8);padding:0.75rem 1rem;color:#fff;font:inherit;font-size:0.875rem;}",
    ".field-control::placeholder{color:rgba(255,255,255,0.32);}",
    ".field-control:focus{outline:none;border-color:rgba(46,125,88,0.65);}",
  ].join("");
  document.head.appendChild(style);
}

function ensureModal() {
  let modal = document.getElementById(MODAL_ID);
  if (modal) return modal;

  injectStyles();

  modal = document.createElement("div");
  modal.id = MODAL_ID;
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.setAttribute("aria-labelledby", "fp-checkout-title");
  modal.innerHTML = [
    '<div class="fp-checkout-card glass-card rounded-2xl border border-white/15 p-6 sm:p-7">',
    '  <button type="button" data-checkout-close aria-label="Close checkout"',
    '    class="absolute top-5 right-5 w-8 h-8 rounded-full bg-white/5 hover:bg-white/15 flex items-center justify-center text-white/75 hover:text-white transition-colors">',
    '    <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 6l12 12M18 6l-12 12"/></svg>',
    "  </button>",
    '  <div data-checkout-body></div>',
    "</div>",
  ].join("");
  document.body.appendChild(modal);

  modal.querySelectorAll("[data-checkout-close]").forEach((button) => {
    button.addEventListener("click", closeCheckout);
  });
  modal.addEventListener("click", (event) => {
    if (event.target === modal) closeCheckout();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && modal.classList.contains("is-open")) closeCheckout();
  });

  return modal;
}

function planLabel(plan) {
  const suffix = plan && plan.period === "monthly" ? " / month" : "";
  return "$" + escapeHtml(plan ? plan.price : "") + suffix;
}

function paymentDetailsHtml() {
  return PAYMENT_METHODS.map((method) => {
    return [
      '<div class="rounded-xl bg-white/[0.03] p-4 border border-white/10">',
      '  <div class="flex items-center justify-between gap-2">',
      '    <p class="text-sm font-semibold text-white">' + escapeHtml(method.name) + "</p>",
      method.network
        ? '    <span class="text-[11px] text-white/55">' + escapeHtml(method.network) + "</span>"
        : "",
      "  </div>",
      '  <div class="flex items-center gap-2 mt-2">',
      '    <code class="text-xs text-white/90 break-all flex-1">' + escapeHtml(method.value) + "</code>",
      '    <button type="button" data-copy="' + escapeHtml(method.value) + '" aria-label="Copy"',
      '      class="shrink-0 grid place-items-center w-7 h-7 rounded-lg border border-white/15 text-white/60 hover:text-brand-lime transition-colors">',
      '      <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
      "    </button>",
      "  </div>",
      method.holder
        ? '  <p class="text-[11px] text-white/55 mt-1">Account name: ' + escapeHtml(method.holder) + "</p>"
        : "",
      "</div>",
    ].join("");
  }).join("");
}

function gateHtml() {
  return [
    '<div class="text-center py-6">',
    '  <h3 id="fp-checkout-title" class="text-xl font-heading font-bold text-white mb-2">Members only</h3>',
    '  <p class="text-sm text-white/60 mb-1"><span class="text-white font-medium">' + escapeHtml(currentPlan.name) + "</span> — " + planLabel(currentPlan) + "</p>",
    '  <p class="text-sm text-white/60 mb-6">Purchases are open to registered members only. Create your account or log in to continue.</p>',
    '  <div class="flex flex-col sm:flex-row gap-3 justify-center">',
    '    <a href="signup.html" class="inline-flex items-center justify-center rounded-full bg-brand-lime hover:bg-[#256547] text-white text-sm font-semibold px-6 py-3 transition-colors">Create account</a>',
    '    <a href="login.html" class="inline-flex items-center justify-center rounded-full border border-white/20 hover:border-brand-lime/50 text-white text-sm font-medium px-6 py-3 transition-colors">Log in</a>',
    "  </div>",
    "</div>",
  ].join("");
}

function prefill() {
  return {
    name:
      (userProfile && userProfile.fullName) ||
      (currentUser && currentUser.displayName) ||
      "",
    email: (currentUser && currentUser.email) || "",
  };
}

function formHtml() {
  const values = prefill();
  return [
    '<h3 id="fp-checkout-title" class="text-xl font-heading font-bold text-white">Complete your subscription</h3>',
    '  <p class="text-sm text-white/60 mt-1 mb-5">' + escapeHtml(currentPlan.name) + " — " + planLabel(currentPlan) + "</p>",
    '  <p class="text-[11px] uppercase tracking-[0.2em] text-brand-lime font-mono mb-2">Payment details</p>',
    '  <div class="space-y-3 mb-5">' + paymentDetailsHtml() + "</div>",
    '  <form data-checkout-form class="space-y-4">',
    '    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">',
    '      <div class="space-y-2">',
    '        <label class="block text-xs font-medium text-white/75" for="co-name">Full name</label>',
    '        <input id="co-name" name="contact_name" required class="field-control" value="' + escapeHtml(values.name) + '" />',
    "      </div>",
    '      <div class="space-y-2">',
    '        <label class="block text-xs font-medium text-white/75" for="co-email">Email</label>',
    '        <input id="co-email" name="contact_email" type="email" required class="field-control" value="' + escapeHtml(values.email) + '" />',
    "      </div>",
    "    </div>",
    '    <div class="space-y-2">',
    '      <label class="block text-xs font-medium text-white/75" for="co-method">Paid with</label>',
    '      <select id="co-method" name="payment_method" class="field-control">',
    PAYMENT_METHODS.map(
      (method) =>
        '        <option value="' + escapeHtml(method.name) + '">' + escapeHtml(method.name) + "</option>",
    ).join(""),
    "      </select>",
    "    </div>",
    '    <div class="space-y-2">',
    '      <label class="block text-xs font-medium text-white/75" for="co-ref">Transaction reference</label>',
    '      <input id="co-ref" name="payment_reference" required placeholder="e.g. TX id, mobile money code" class="field-control" />',
    "    </div>",
    '    <div class="space-y-2">',
    '      <label class="block text-xs font-medium text-white/75" for="co-notes">Notes (optional)</label>',
    '      <textarea id="co-notes" name="notes" rows="2" class="field-control resize-y"></textarea>',
    "    </div>",
    '    <p data-checkout-error class="hidden text-xs text-brand-rose"></p>',
    '    <button type="submit" class="w-full h-12 rounded-xl font-semibold text-white bg-brand-lime hover:bg-[#256547] transition-colors">I have paid — submit</button>',
    "  </form>",
  ].join("");
}

function successHtml(values) {
  const lines = [
    "Hello FalconPips, I've just paid for: " + lastSubmission.plan_name + " ($" + lastSubmission.plan_price + (lastSubmission.plan_period === "monthly" ? " / month" : "") + ").",
    "Name: " + values.contact_name,
    "Email: " + values.contact_email,
    lastSubmission.payment_method ? "Method: " + lastSubmission.payment_method : "",
    values.payment_reference ? "Reference: " + values.payment_reference : "",
    values.notes ? "Notes: " + values.notes : "",
  ].filter(Boolean);
  const waHref =
    "https://wa.me/" + WHATSAPP_NUMBER + "?text=" + encodeURIComponent(lines.join("\n"));

  return [
    '<div class="text-center py-4">',
    '  <div class="w-14 h-14 rounded-full bg-brand-lime/10 border border-brand-lime/30 flex items-center justify-center mx-auto mb-4">',
    '    <svg class="w-7 h-7 text-brand-lime" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 6 9 17l-5-5"/></svg>',
    "  </div>",
    '  <h3 id="fp-checkout-title" class="text-xl font-heading font-bold text-white mb-2">Payment submitted</h3>',
    '  <p class="text-sm text-white/60 mb-1">Your <span class="text-white font-medium">' + escapeHtml(lastSubmission.plan_name) + "</span> request has been received.</p>",
    '  <p class="text-sm text-white/60">We verify payments and activate your plan — you\'ll get a confirmation by email.</p>',
    '  <div class="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-4 mt-5 text-left">',
    '    <p class="text-sm font-medium text-emerald-300 mb-1">Confirm via WhatsApp</p>',
    '    <p class="text-[11px] text-white/60 mb-3">Send your payment proof to <span class="text-white font-medium">' + WHATSAPP_DISPLAY + "</span> with what you purchased so we can approve it quickly.</p>",
    '    <a href="' + waHref + '" target="_blank" rel="noopener noreferrer" class="block w-full text-center rounded-xl bg-emerald-600 hover:bg-emerald-600/90 text-white text-sm font-semibold py-3 transition-colors">Send proof to ' + WHATSAPP_DISPLAY + "</a>",
    "  </div>",
    '  <button type="button" data-checkout-close class="mt-4 w-full rounded-xl border border-white/20 text-white text-sm font-medium py-3 hover:border-brand-lime/50 transition-colors">Close</button>',
    "</div>",
  ].join("");
}

function bindCopyButtons(root) {
  root.querySelectorAll("[data-copy]").forEach((button) => {
    button.addEventListener("click", async () => {
      const value = button.getAttribute("data-copy");
      let copied = false;
      // Try modern clipboard API first
      try {
        await navigator.clipboard.writeText(value);
        copied = true;
      } catch (error) {
        // Fallback for iOS Safari Private Browsing and other restricted contexts
        try {
          const ta = document.createElement("textarea");
          ta.value = value;
          ta.style.position = "fixed";
          ta.style.opacity = "0";
          ta.style.left = "-9999px";
          document.body.appendChild(ta);
          ta.select();
          copied = document.execCommand("copy");
          document.body.removeChild(ta);
        } catch (fallbackError) {
          copied = false;
        }
      }
      const previous = button.innerHTML;
      button.innerHTML = copied
        ? '<svg class="w-3.5 h-3.5 text-brand-lime" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 6 9 17l-5-5"/></svg>'
        : '<svg class="w-3.5 h-3.5 text-brand-rose" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 6l12 12M18 6l-12 12"/></svg>';
      window.setTimeout(() => {
        button.innerHTML = previous;
      }, 1600);
    });
  });
}

function bindForm(root) {
  bindCopyButtons(root);
  const form = root.querySelector("[data-checkout-form]");
  if (!form) return;

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const errorEl = form.querySelector("[data-checkout-error]");
    const submit = form.querySelector('button[type="submit"]');
    const values = Object.fromEntries(new FormData(form).entries());

    errorEl.classList.add("hidden");

    if (!values.contact_name || !values.contact_email || !values.payment_reference) {
      errorEl.textContent = "Please complete the required fields.";
      errorEl.classList.remove("hidden");
      return;
    }

    submit.disabled = true;
    const original = submit.textContent;
    submit.textContent = "Submitting…";

    lastSubmission = {
      plan_name: currentPlan.name,
      plan_price: Number(currentPlan.price) || currentPlan.price,
      plan_period: currentPlan.period || "monthly",
      payment_method: values.payment_method || "",
    };

    try {
      await authPersistenceReady;
      await addDoc(collection(db, COLLECTION), {
        kind: currentPlan.kind || "platform",
        plan_name: currentPlan.name,
        plan_price: lastSubmission.plan_price,
        plan_period: lastSubmission.plan_period,
        contact_name: values.contact_name,
        contact_email: values.contact_email,
        payment_method: lastSubmission.payment_method,
        payment_reference: values.payment_reference,
        notes: values.notes || "",
        status: "pending",
        user_id: currentUser ? currentUser.uid : null,
        user_email: currentUser ? currentUser.email || "" : values.contact_email,
        created_at: serverTimestamp(),
      });
      showSuccess(values);
    } catch (error) {
      errorEl.textContent =
        "We could not submit your payment just now. Please try again, or send your proof via WhatsApp.";
      errorEl.classList.remove("hidden");
      submit.disabled = false;
      submit.textContent = original;
    }
  });
}

function showSuccess(values) {
  const modal = document.getElementById(MODAL_ID);
  const body = modal.querySelector("[data-checkout-body]");
  body.innerHTML = successHtml(values);
  body.querySelectorAll("[data-checkout-close]").forEach((button) => {
    button.addEventListener("click", closeCheckout);
  });
}

function render() {
  const modal = document.getElementById(MODAL_ID);
  if (!modal || !currentPlan) return;
  const body = modal.querySelector("[data-checkout-body]");

  if (!currentUser) {
    body.innerHTML = gateHtml();
    return;
  }
  body.innerHTML = formHtml();
  bindForm(body);
}

async function loadProfile() {
  if (!currentUser) return;
  try {
    const snapshot = await getDoc(doc(db, "users", currentUser.uid));
    if (snapshot.exists()) userProfile = snapshot.data();
  } catch (error) {
    /* profile lookup is best-effort */
  }
}

async function openCheckout(plan) {
  if (!plan || !plan.name) return;
  currentPlan = plan;
  const modal = ensureModal();
  modal.classList.add("is-open");
  document.body.style.overflow = "hidden";
  render();

  if (currentUser && !userProfile) {
    await loadProfile();
    render();
  }
}

function closeCheckout() {
  const modal = document.getElementById(MODAL_ID);
  if (!modal) return;
  modal.classList.remove("is-open");
  document.body.style.overflow = "";
}

// Open checkout when a [data-subscribe] button is clicked.
document.addEventListener("click", (event) => {
  const trigger = event.target.closest("[data-subscribe]");
  if (!trigger) return;
  event.preventDefault();
  openCheckout({
    name: trigger.getAttribute("data-plan-name") || "Plan",
    price: trigger.getAttribute("data-plan-price") || "",
    period: trigger.getAttribute("data-plan-period") || "monthly",
    kind: trigger.getAttribute("data-plan-kind") || "platform",
  });
});

// Generic copy-to-clipboard for standalone pages (skips index.html's own handler).
document.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-copy]");
  if (!button || button.classList.contains("copy-payment-btn")) return;
  if (button.closest("#" + MODAL_ID)) return; // handled inside the modal
  const value = button.getAttribute("data-copy");
  try {
    await navigator.clipboard.writeText(value);
  } catch (error) {
    return;
  }
  const label = button.getAttribute("data-copy-label") || "Copied";
  const previous = button.textContent;
  button.textContent = label;
  window.setTimeout(() => {
    button.textContent = previous;
  }, 1600);
});

onAuthStateChanged(auth, (user) => {
  currentUser = user;
  if (!user) userProfile = null;
  const modal = document.getElementById(MODAL_ID);
  if (modal && modal.classList.contains("is-open")) render();
});

window.FalconPipsPurchase = { open: openCheckout, close: closeCheckout };
