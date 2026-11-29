import { auth, db } from "./firebase-config.js";

import {
    createUserWithEmailAndPassword
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-auth.js";

import { doc, setDoc } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";

const signupForm = document.getElementById("signupForm");

signupForm.addEventListener("submit", async (e) => {
    e.preventDefault();

    const email = document.getElementById("email").value;
    const password = document.getElementById("password").value;
    const confirmPassword = document.getElementById("confirmPassword").value;

    const name = document.getElementById("name").value;
    const sport = document.getElementById("sport").value;
    const year = document.getElementById("year").value;
    const major = document.getElementById("major").value;

    if (!email.endsWith("@go.olemiss.edu")) {
        alert("Please use your Ole Miss affiliated email address to sign up.");
        return;
    }

    // Check passwords
    if (password !== confirmPassword) {
        alert("Passwords do not match.");
        return;
    }

    try{
        const userCredential = await createUserWithEmailAndPassword(auth, email, password);
        const user = userCredential.user;

            await setDoc(doc(db, "users", user.uid), { 
                name: name, 
                sport: sport, 
                year: year, 
                major: major, 
                email: email 
            });
            
            console.log("User signed up and data saved:", user);

            //go to dashboard after successful signup
            window.location.href = "dashboard.html"; // Redirect to dashboard after successful signup
       
        }
        catch(error) {
            console.error("Error signing up:", error);
            alert("Error signing up: " + error.message); // Show an alert with the error message
        }
});