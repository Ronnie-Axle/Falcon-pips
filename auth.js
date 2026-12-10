import { auth, db, authPersistenceReady } from "./firebase.js";
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  getRedirectResult,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

const loginForm = document.getElementById("login-form");
const signupForm = document.getElementById("signup-form");
const isAuthPage = document.body.dataset.authPage === "true";
const isProtectedPage = document.body.dataset.authProtected === "true";
let authRequestInProgress = false;

/**
 * Detect iOS Safari (including iPadOS) where popup-based auth is unreliable.
 * Returns true for iOS Safari, false for other browsers including Chrome on iOS.
 */
function isIOSSafari() {
  const ua = navigator.userAgent;
  const isIOS = /iPad|iPhone|iPod/.test(ua);
  const isSafari = /^((?!chrome|android).)*safari/i.test(ua); // Safari but not Chrome on iOS
  return isIOS && isSafari;
}

/**
 * Handle the redirect result from signInWithRedirect.
 * This must be called on page load to complete the OAuth flow.
 */
async function handleRedirectResult() {
  try {
    const result = await getRedirectResult(auth);
    if (result) {
      // User signed in via redirect - ensure profile exists
      await ensureUserProfile(result.user);
      // Redirect to home page (or intended destination)
      window.location.assign("index.html");
    }
  } catch (error) {
    // Don't show error for user-cancelled redirects
    if (error.code !== "auth/cancelled-popup-request" && error.code !== "auth/popup-closed-by-user") {
      const notice = getMessageTarget();
      showMessage(notice, getErrorMessage(error), "error");
    }
  }
}

// Handle redirect result immediately on page load (before other auth logic)
handleRedirectResult();

const errorMessages = {
  "auth/account-exists-with-different-credential":
    "An account already exists with this email using a different sign-in method. Try the provider you originally used.",
  "auth/email-already-in-use":
    "An account with this email already exists. Log in instead or use password recovery.",
  "auth/invalid-credential": "The email or password is incorrect.",
  "auth/invalid-login-credentials": "The email or password is incorrect.",
  "auth/invalid-email": "Enter a valid email address.",
  "auth/network-request-failed":
    "Could not reach Firebase. Check your connection and try again.",
  "auth/operation-not-allowed":
    "This sign-in method is not enabled in Firebase Authentication.",
  "auth/popup-blocked": "Allow pop-ups for this site and try Google Sign-In again.",
  "auth/popup-closed-by-user": "Google Sign-In was closed before it finished.",
  "auth/too-many-requests":
    "Too many attempts. Wait a little while before trying again.",
  "auth/unauthorized-domain":
    "This website domain is not authorized in Firebase Authentication settings.",
  "auth/user-disabled": "This account has been disabled. Contact support.",
  "auth/user-not-found": "No account was found for this email. Check it or create an account.",
  "auth/weak-password": "Choose a stronger password with at least 8 characters.",
  "auth/wrong-password": "The email or password is incorrect.",
  "failed-precondition":
    "Firestore is not ready to save your profile. Check the Firebase project configuration.",
  "permission-denied":
    "You signed in, but Firestore rules prevented your profile from being saved. Contact support.",
  unavailable:
    "Could not reach Firestore to save your profile. Check your connection and try again.",
};

function getErrorMessage(error) {
  if (error && typeof error.code === "string" && errorMessages[error.code]) {
    return errorMessages[error.code];
  }
  return "Authentication could not be completed. Please try again.";
}

function getMessageTarget() {
  const targets = document.querySelectorAll("[data-auth-message]");
  return Array.from(targets).find((element) => !element.closest("[hidden]")) || targets[0];
}

function showMessage(element, message, type) {
  if (!element) return;
  element.textContent = message;
  element.setAttribute("role", type === "error" ? "alert" : "status");
  element.classList.remove("hidden", "border-brand-rose/30", "bg-brand-rose/10", "text-brand-rose");
  if (type === "error") {
    element.classList.add("border-brand-rose/30", "bg-brand-rose/10", "text-brand-rose");
  }
}

function setAuthVisibility(user) {
  document.querySelectorAll("[data-auth-anonymous]").forEach((element) => {
    const hide = Boolean(user);
    element.hidden = hide;
    element.classList.toggle("hidden", hide);
  });
  document.querySelectorAll("[data-authenticated]").forEach((element) => {
    const hide = !user;
    element.hidden = hide;
    element.classList.toggle("hidden", hide);
  });

  if (!user) return;

  const providerIds = user.providerData.map((provider) => provider.providerId);
  const providerLabel = providerIds.includes("google.com")
    ? "Google"
    : providerIds.includes("password")
      ? "Email and password"
      : providerIds.join(", ") || "Firebase Authentication";
  const createdAt = user.metadata.creationTime
    ? new Date(user.metadata.creationTime).toLocaleDateString()
    : "Not available";

  document.querySelectorAll("[data-auth-email]").forEach((element) => {
    element.textContent = user.email || "Email not available";
  });
  document.querySelectorAll("[data-auth-name]").forEach((element) => {
    element.textContent = user.displayName || user.email || "FalconPips member";
  });
  document.querySelectorAll("[data-auth-provider]").forEach((element) => {
    element.textContent = providerLabel;
  });
  document.querySelectorAll("[data-auth-created]").forEach((element) => {
    element.textContent = createdAt;
  });
}

function finishProtectedPageSetup(user) {
  const gate = document.getElementById("auth-gate");
  const content = document.getElementById("protected-content");
  if (!isProtectedPage || !gate || !content) return;

  if (!user) {
    window.location.replace("login.html");
    return;
  }

  gate.hidden = true;
  gate.classList.add("hidden");
  content.hidden = false;
  content.classList.remove("hidden");
}

async function waitForAuthReady() {
  await authPersistenceReady;
}

async function ensureUserProfile(user, preferredName = "") {
  if (!user || !user.uid) {
    throw new Error("A valid authenticated user is required.");
  }

  const userRef = doc(db, "users", user.uid);
  const userSnapshot = await getDoc(userRef);

  if (userSnapshot.exists()) {
    return userSnapshot.data();
  }

  const profile = {
    fullName:
      preferredName ||
      user.displayName ||
      user.email?.split("@")[0] ||
      "FalconPips Member",
    email: user.email || "",
    phone: "",
    country: "",
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  await setDoc(userRef, profile);

  return profile;
}

async function handleLogin(event) {
  event.preventDefault();
  const notice = getMessageTarget();
  const email = document.getElementById("login-email").value.trim();
  const password = document.getElementById("login-password").value;

  showMessage(notice, "", "info");
  notice.classList.add("hidden");

  try {
    await waitForAuthReady();
    authRequestInProgress = true;
    const credential = await signInWithEmailAndPassword(auth, email, password);
    await ensureUserProfile(credential.user);
    window.location.assign("index.html");
  } catch (error) {
    authRequestInProgress = false;
    showMessage(notice, getErrorMessage(error), "error");
  }
}

async function handleSignup(event) {
  event.preventDefault();
  const notice = getMessageTarget();
  const email = document.getElementById("signup-email").value.trim();
  const password = document.getElementById("signup-password").value;
  const confirmation = document.getElementById("signup-confirm-password").value;
  const name = document.getElementById("signup-name").value.trim();

  showMessage(notice, "", "info");
  notice.classList.add("hidden");
  if (password.length < 8) {
    showMessage(notice, "Choose a password with at least 8 characters.", "error");
    return;
  }
  if (password !== confirmation) {
    showMessage(notice, "The passwords do not match.", "error");
    return;
  }

  try {
    await waitForAuthReady();
    authRequestInProgress = true;
    const credential = await createUserWithEmailAndPassword(auth, email, password);
    if (name) {
      try {
        await updateProfile(credential.user, { displayName: name });
      } catch (error) {
        showMessage(
          notice,
          `Your account was created and you are signed in, but your display name could not be saved. ${getErrorMessage(error)}`,
          "error",
        );
        window.setTimeout(() => window.location.assign("index.html"), 2500);
        return;
      }
    }
    await ensureUserProfile(credential.user, name);
    window.location.assign("index.html");
  } catch (error) {
    authRequestInProgress = false;
    showMessage(notice, getErrorMessage(error), "error");
  }
}

async function handleGoogleSignIn() {
  const notice = getMessageTarget();
  showMessage(notice, "", "info");
  if (notice) notice.classList.add("hidden");

  try {
    await waitForAuthReady();
    authRequestInProgress = true;

    const provider = new GoogleAuthProvider();
    // Add recommended OAuth scopes
    provider.addScope("email");
    provider.addScope("profile");

    if (isIOSSafari()) {
      // On iOS Safari, use redirect flow to avoid popup blocking
      await signInWithRedirect(auth, provider);
      // Page will unload; handleRedirectResult() on reload completes the flow
      return;
    } else {
      // On desktop and other mobile browsers, use popup
      const credential = await signInWithPopup(auth, provider);
      await ensureUserProfile(credential.user);
      window.location.assign("index.html");
    }
  } catch (error) {
    authRequestInProgress = false;
    // Don't show error for user-cancelled popups/redirects
    if (error.code === "auth/popup-closed-by-user" || error.code === "auth/cancelled-popup-request") {
      return;
    }
    showMessage(notice, getErrorMessage(error), "error");
  }
}

async function handlePasswordReset() {
  const notice = getMessageTarget();
  const emailInput = document.getElementById("login-email");
  const email = emailInput ? emailInput.value.trim() : "";

  if (!email) {
    showMessage(notice, "Enter your email address first, then choose password recovery.", "error");
    if (emailInput) emailInput.focus();
    return;
  }

  try {
    await waitForAuthReady();
    await sendPasswordResetEmail(auth, email);
    showMessage(
      notice,
      "If an account exists for that address, Firebase has sent a password reset email.",
      "info",
    );
  } catch (error) {
    if (error && error.code === "auth/user-not-found") {
      showMessage(
        notice,
        "If an account exists for that address, Firebase has sent a password reset email.",
        "info",
      );
      return;
    }
    showMessage(notice, getErrorMessage(error), "error");
  }
}

async function handleLogout(button) {
  const notice = getMessageTarget();
  button.disabled = true;
  try {
    await waitForAuthReady();
    await signOut(auth);
    window.location.replace("login.html");
  } catch (error) {
    button.disabled = false;
    showMessage(notice, getErrorMessage(error), "error");
  }
}

if (loginForm) {
  loginForm.addEventListener("submit", handleLogin);
}
if (signupForm) {
  signupForm.addEventListener("submit", handleSignup);
}

document.querySelectorAll("[data-google-sign-in]").forEach((button) => {
  button.addEventListener("click", handleGoogleSignIn);
});
document.querySelectorAll("[data-password-reset]").forEach((button) => {
  button.addEventListener("click", handlePasswordReset);
});
document.querySelectorAll("[data-auth-logout]").forEach((button) => {
  button.addEventListener("click", () => handleLogout(button));
});

onAuthStateChanged(
  auth,
  async (user) => {
    try {
      await waitForAuthReady();
      setAuthVisibility(user);

      if (user && isAuthPage && !authRequestInProgress) {
        window.location.replace("index.html");
        return;
      }

      finishProtectedPageSetup(user);
    } catch (error) {
      const notice = getMessageTarget();
      showMessage(notice, getErrorMessage(error), "error");
    }
  },
  (error) => {
    const notice = getMessageTarget();
    showMessage(notice, getErrorMessage(error), "error");
  },
);
