//FireStore Connection
// Import the functions you need from the SDKs you need
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
import { getFirestore,
    collection,
    addDoc,
    getDocs,
    doc,
} from "https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js";
// TODO: Add SDKs for Firebase products that you want to use
// https://firebase.google.com/docs/web/setup#available-libraries

// Your web app's Firebase configuration
// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
  apiKey: "AIzaSyBijGaKDnZoiZQYKGD5UKNZnF7S7uV4bec",
  authDomain: "tutortime-57c86.firebaseapp.com",
  projectId: "tutortime-57c86",
  storageBucket: "tutortime-57c86.firebasestorage.app",
  messagingSenderId: "253622995844",
  appId: "1:253622995844:web:29b89b795c98a258c4ebd1",
  measurementId: "G-FT7YZZP89K"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

document.getElementById('myButton').addEventListener('click', function(event) {

    event.preventDefault();

const tutorRequest = {
    name: document.getElementById('nameInput').value,   
    email: document.getElementById('emailInput').value, 
    course: document.getElementById('commentInput').value,
    section: document.getElementById('sectionInput').value,
    subject: document.getElementById('subjectInput').value
    }

    console.log(tutorRequest);
    addDoc(collection(db, "tutorRequests"), tutorRequest)
        .then(() => {
            alert('Your request has been submitted!');
        })
        .catch((error) => {
            console.error("Error adding document: ", error);
        });
});
