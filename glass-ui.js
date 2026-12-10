// glass-ui.js
// Progressive enhancement for the Vitra-style water-glass cards used on
// bots.html and pricing.html: cursor tilt + glare, and the rolling price
// odometer. Everything degrades gracefully — cards are fully readable
// without this script.

const DIGITS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];
const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

/* ───────────────────────── odometer ───────────────────────── */

function buildOdometer(el) {
  const value = Number(el.getAttribute("data-price"));
  const currency = el.getAttribute("data-currency") || "$";
  const per = el.getAttribute("data-per") || "";

  if (!Number.isFinite(value)) return;
  if (value === 0) {
    el.innerHTML = '<span class="vt-price">Free</span>';
    return;
  }

  const target = Number.isInteger(value) ? String(value) : value.toFixed(2);
  let wheel = 0;
  const chars = target.split("").map((char) => {
    if (char === ".")
      return '<span class="vt-odo"><span class="vt-odo-col"><span>.</span></span></span>';
    const delay = (0.06 * wheel++).toFixed(2);
    return (
      '<span class="vt-odo"><span class="vt-odo-col" data-digit="' +
      Number(char) +
      '" style="transition-delay:' +
      delay +
      's">' +
      DIGITS.map((n) => "<span>" + n + "</span>").join("") +
      "</span></span>"
    );
  });

  el.innerHTML =
    '<span class="vt-price"><span>' +
    currency +
    "</span>" +
    chars.join("") +
    (per ? '<span class="vt-per">' + per + "</span>" : "") +
    "</span>";
}

function initOdometers(root) {
  const units = [];
  root.querySelectorAll("[data-price]").forEach((el) => {
    buildOdometer(el);
    el.querySelectorAll(".vt-odo-col[data-digit]").forEach((col) => units.push(col));
  });

  // Roll each digit from 0 to its target on the next frame.
  requestAnimationFrame(() => {
    units.forEach((col) => {
      col.style.transform = "translateY(-" + Number(col.getAttribute("data-digit")) * 10 + "%)";
    });
  });
}

/* ───────────────────────── tilt + glare ───────────────────────── */

function initTilt(slot) {
  const card = slot.querySelector(".vt-card");
  if (!card) return;
  const glare = slot.querySelector(".vt-glare");

  const damp = 0.12;
  const maxTilt = 9;
  let rx = 0;
  let ry = 0;
  let glareX = 0;
  let glareY = 0;
  let targetX = 0;
  let targetY = 0;
  let targetGlareX = 0;
  let targetGlareY = 0;
  let raf = null;

  function frame() {
    rx += (targetX - rx) * damp;
    ry += (targetY - ry) * damp;
    glareX += (targetGlareX - glareX) * damp;
    glareY += (targetGlareY - glareY) * damp;

    card.style.transform =
      "perspective(1100px) rotateX(" + rx.toFixed(3) + "deg) rotateY(" + ry.toFixed(3) + "deg)";
    if (glare) glare.style.transform = "translate(" + glareX.toFixed(1) + "px," + glareY.toFixed(1) + "px)";

    const settled =
      Math.abs(targetX - rx) < 0.01 &&
      Math.abs(targetY - ry) < 0.01 &&
      Math.abs(targetGlareX - glareX) < 0.3 &&
      Math.abs(targetGlareY - glareY) < 0.3;

    raf = settled ? null : requestAnimationFrame(frame);
  }

  function start() {
    if (raf == null) raf = requestAnimationFrame(frame);
  }

  function onMove(event) {
    const rect = slot.getBoundingClientRect();
    const px = (event.clientX - rect.left) / rect.width;
    const py = (event.clientY - rect.top) / rect.height;

    targetY = (px - 0.5) * maxTilt * 2;
    targetX = (0.5 - py) * maxTilt * 2 * 0.82;
    targetGlareX = event.clientX - rect.left;
    targetGlareY = event.clientY - rect.top;
    if (glare) glare.style.opacity = "1";
    start();
  }

  function onLeave() {
    targetX = 0;
    targetY = 0;
    if (glare) glare.style.opacity = "0";
    start();
  }

  slot.addEventListener("pointermove", onMove);
  slot.addEventListener("pointerleave", onLeave);

  slot.dataset.tiltBound = "1";
}

function init() {
  const slots = Array.from(document.querySelectorAll(".vt-slot"));

  // Stagger the entrance per card.
  slots.forEach((slot, index) => {
    slot.querySelectorAll(".vt-lift").forEach((lift) => {
      lift.style.setProperty("--vt-d", (0.28 + index * 0.13).toFixed(2) + "s");
    });
  });

  initOdometers(document);

  function applyTilt() {
    const enable = finePointer.matches && !reduceMotion.matches;
    slots.forEach((slot) => {
      if (enable && !slot.dataset.tiltBound) {
        initTilt(slot);
      } else if (!enable && slot.dataset.tiltBound) {
        const card = slot.querySelector(".vt-card");
        if (card) card.style.transform = "";
        delete slot.dataset.tiltBound;
      }
    });
  }

  applyTilt();
  finePointer.addEventListener("change", applyTilt);
  reduceMotion.addEventListener("change", applyTilt);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
