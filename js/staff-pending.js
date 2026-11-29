import { auth, db } from "./firebase-config.js";
import { onAuthStateChanged, signOut }
  from "https://www.gstatic.com/firebasejs/12.1.0/firebase-auth.js";
import { doc, getDoc }
  from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";

const statusMessage = document.getElementById("statusMessage");

async function checkApproval(user) {
  if ((await getDoc(doc(db, "faculty", user.uid))).exists()) {
    window.location.href = "dashboard.html";
    return;
  }

  const request = await getDoc(doc(db, "staffRequests", user.uid));

  if (request.exists()) {
    const name = request.data().name;
    if (name) document.getElementById("staffName").textContent = name;
    statusMessage.textContent = "Still waiting for approval. Please check back later.";
  } else {
    window.location.href = "index.html";
  }
}

onAuthStateChanged(auth, (user) => {
  if (!user) {
    window.location.href = "staff-login.html";
    return;
  }

  checkApproval(user);

  document.getElementById("checkAgain").onclick = () => {
    statusMessage.textContent = "Checking...";
    checkApproval(user);
  };
});

document.getElementById("logoutBtn").addEventListener("click", async () => {
  await signOut(auth);
  window.location.href = "staff-login.html";
});