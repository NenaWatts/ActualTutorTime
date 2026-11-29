
import { initializeApp } from
    "https://www.gstatic.com/firebasejs/12.1.0/firebase-app.js";

import { getAuth } from
    "https://www.gstatic.com/firebasejs/12.1.0/firebase-auth.js";

import { getFirestore } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";

    const firebaseConfig = {
    apiKey: "AIzaSyBijGaKDnZoiZQYKGD5UKNZnF7S7uV4bec",
    authDomain: "tutortime-57c86.firebaseapp.com",
    projectId: "tutortime-57c86",
    storageBucket: "tutortime-57c86.firebasestorage.app",
    messagingSenderId: "253622995844",
    appId: "1:253622995844:web:29b89b795c98a258c4ebd1"
};

const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const db = getFirestore(app);