import { auth, db } from "./firebase-config.js";
import { signInWithEmailAndPassword, signOut }
  from "https://www.gstatic.com/firebasejs/12.1.0/firebase-auth.js";
import { doc, getDoc, setDoc, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";

document.getElementById("staffLoginForm").addEventListener("submit", async (e) => {
  e.preventDefault();

  const email = document.getElementById("email").value.trim().toLowerCase();
  const password = document.getElementById("password").value;

  try {
    const cred = await signInWithEmailAndPassword(auth, email, password);
    const uid = cred.user.uid;

    // Approved faculty go straight to the dashboard (Faculty View).
    if ((await getDoc(doc(db, "faculty", uid))).exists()) {
      window.location.href = "dashboard.html";
      return;
    }

    // Students have a "users" profile. They belong on the student login.
    if ((await getDoc(doc(db, "users", uid))).exists()) {
      await signOut(auth);
      alert("This is a student account. Please use the Student Login page.");
      return;
    }

    // Everyone else is staff waiting for approval. Create their request
    // if it's missing, then send them to the waiting page.
    const requestRef = doc(db, "staffRequests", uid);
    if (!(await getDoc(requestRef)).exists()) {
      await setDoc(requestRef, {
        name: cred.user.displayName || email,
        email,
        createdAt: serverTimestamp()
      });
    }

    window.location.href = "staff-pending.html";
  } catch (err) {
    console.error("Staff login failed:", err);
    alert("Login failed: " + (err.code || err.message));
  }
});