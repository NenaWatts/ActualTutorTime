import { auth, db } from "./firebase-config.js";
import {
  createUserWithEmailAndPassword,
  sendEmailVerification
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-auth.js";
import { doc, setDoc, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";

// Set to true later to require @olemiss.edu emails for staff.
const REQUIRE_OLEMISS_EMAIL = false;

document.getElementById("staffSignupForm").addEventListener("submit", async (e) => {
  e.preventDefault();

  const name = document.getElementById("name").value.trim();
  const email = document.getElementById("email").value.trim().toLowerCase();
  const password = document.getElementById("password").value;
  const confirm = document.getElementById("confirmPassword").value;

  if (REQUIRE_OLEMISS_EMAIL && !email.endsWith("@olemiss.edu")) {
    return alert("Staff must sign up with an @olemiss.edu email.");
  }
  if (password !== confirm) {
    return alert("Passwords do not match.");
  }

  try {
    const cred = await createUserWithEmailAndPassword(auth, email, password);

    // Not in "users" (that list is treated as students) and not in "faculty"
    // (an admin adds them there by hand to approve them).
    await setDoc(doc(db, "staffRequests", cred.user.uid), {
      name,
      email,
      createdAt: serverTimestamp()
    });

    await sendEmailVerification(cred.user);
    alert("Account created. Your email will be verified and approved before you can sign in faculty view.");
    window.location.href = "staff-login.html";
  } catch (err) {
    alert(err.message);
  }
});