import { auth, db } from './firebase-config.js';

import {
    onAuthStateChanged,
    signOut
} from 'https://www.gstatic.com/firebasejs/12.1.0/firebase-auth.js';

import {
    doc,
    getDoc,
    setDoc,
    collection,
    getDocs,
    query,
    where,
    addDoc,
    serverTimestamp,
    updateDoc,
    onSnapshot,
    orderBy,
    arrayUnion,
    arrayRemove,
    writeBatch
} from 'https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js';


/* =========================================================
   Helpers
   ========================================================= */

// Capitalize names and other profile information.
function capitalizeWords(text = "") {
    return text
        .toLowerCase()
        .replace(/\b\w/g, letter => letter.toUpperCase());
}

// Profile pictures are stored as small image data URLs on the user's document.
// Returns the picture, or "" when the person has not added one.
function avatarSrc(url) {
    return typeof url === "string" && url.startsWith("data:image/")
        ? url
        : "";
}

// Your own profile card shows the default picture if you haven't added one.
// (Other students' cards in Available Students never show the default.)
const DEFAULT_PROFILE_IMAGE = "profile.jpg";

function setProfileAvatar(url) {
    const image = document.getElementById("profileImage");
    const placeholder = document.getElementById("profilePhotoPlaceholder");

    if (image) {
        image.src = avatarSrc(url) || DEFAULT_PROFILE_IMAGE;
        image.hidden = false;
    }

    if (placeholder) placeholder.hidden = true;
}

// Today's date as YYYY-MM-DD in the user's local time zone.
function todayString() {
    const now = new Date();
    const offsetMs = now.getTimezoneOffset() * 60000;
    return new Date(now - offsetMs).toISOString().split("T")[0];
}

// "2026-12-03" + "14:30" -> "Thu, Dec 3, 2026 at 2:30 PM"
function formatTutoringWhen(dateString, timeString) {
    if (!dateString) return "Date not set";

    const [y, m, d] = dateString.split("-").map(Number);
    const dateText = new Date(y, m - 1, d).toLocaleDateString([], {
        weekday: "short",
        month: "short",
        day: "numeric",
        year: "numeric"
    });

    if (!timeString) return dateText;

    const [hours, minutes] = timeString.split(":").map(Number);
    const timeText = new Date(2000, 0, 1, hours, minutes).toLocaleTimeString([], {
        hour: "numeric",
        minute: "2-digit"
    });

    return `${dateText} at ${timeText}`;
}

// Tutoring repeats weekly, so a Tuesday request means every Tuesday.
// "2026-12-01" + "14:30" -> "Every Tuesday at 2:30 PM · starts Dec 1, 2026"
function formatWeeklySlot(dateString, timeString) {
    if (!dateString) return "Date not set";

    const [y, m, d] = dateString.split("-").map(Number);
    const date = new Date(y, m - 1, d);

    const dayName = date.toLocaleDateString([], { weekday: "long" });
    const startText = date.toLocaleDateString([], {
        month: "short",
        day: "numeric",
        year: "numeric"
    });

    let text = `Every ${dayName}`;

    if (timeString) {
        const [hours, minutes] = timeString.split(":").map(Number);
        const timeText = new Date(2000, 0, 1, hours, minutes)
            .toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
        text += ` at ${timeText}`;
    }

    return `${text} · starts ${startText}`;
}


/* =========================================================
   Element references + shared state
   ========================================================= */

const studyBuddyToggle = document.getElementById("studyBuddyToggle");
const profileStudyBuddyStatus =
    document.getElementById("profileStudyBuddyStatus");
const studyBuddyStatus = document.getElementById("studyBuddyStatus");

const studyRequestForm = document.getElementById("studyRequestForm");
const studyRequestModal = document.getElementById("studyRequestModal");
const cancelStudyRequest = document.getElementById("cancelStudyRequest");

let currentDocRef = null;
let previousPreference = false;

// People the signed-in student has an accepted study buddy connection with.
let acceptedBuddies = [];

// Counts shown on the Requests tab badge.
let pendingBuddyRequests = 0;
let pendingGroupInvites = 0;

function refreshRequestsBadge() {
    const badge = document.getElementById("requestsBadge");
    if (!badge) return;

    const total = pendingBuddyRequests + pendingGroupInvites;
    badge.textContent = String(total);
    badge.hidden = total === 0;
}


/* =========================================================
   Tap the profile picture to change it
   ========================================================= */

const dashboardPhotoInput = document.getElementById("dashboardPhotoInput");
const dashboardPhotoMessage = document.getElementById("dashboardPhotoMessage");

if (!dashboardPhotoInput) {
    console.warn(
        "dashboardPhotoInput not found: add the photo input to dashboard.html."
    );
}

// Crop to a centered square, shrink to 256x256, return a small JPEG data URL.
function resizeImage(file, size = 256) {
    return new Promise((resolve, reject) => {
        const objectUrl = URL.createObjectURL(file);
        const image = new Image();

        image.onload = () => {
            const side = Math.min(image.width, image.height);
            const canvas = document.createElement("canvas");
            canvas.width = size;
            canvas.height = size;

            const ctx = canvas.getContext("2d");
            ctx.fillStyle = "#fff";
            ctx.fillRect(0, 0, size, size);
            ctx.drawImage(
                image,
                (image.width - side) / 2,
                (image.height - side) / 2,
                side,
                side,
                0,
                0,
                size,
                size
            );

            URL.revokeObjectURL(objectUrl);
            resolve(canvas.toDataURL("image/jpeg", 0.8));
        };

        image.onerror = () => {
            URL.revokeObjectURL(objectUrl);
            reject(new Error("Could not read that image."));
        };

        image.src = objectUrl;
    });
}

function setPhotoMessage(text) {
    if (dashboardPhotoMessage) dashboardPhotoMessage.textContent = text;
}

dashboardPhotoInput?.addEventListener("change", async () => {
    const file = dashboardPhotoInput.files[0];
    dashboardPhotoInput.value = "";   // allow re-picking the same file

    if (!file) return;

    const user = auth.currentUser;

    if (!user) {
        setPhotoMessage("Please sign in again.");
        return;
    }

    if (!file.type.startsWith("image/")) {
        setPhotoMessage("Please choose an image file.");
        return;
    }

    if (file.size > 10 * 1024 * 1024) {
        setPhotoMessage("That image is too large (10 MB max).");
        return;
    }

    setPhotoMessage("Saving photo...");

    try {
        const photo = await resizeImage(file);

        await setDoc(
            doc(db, "users", user.uid),
            { photoURL: photo },
            { merge: true }
        );

        setProfileAvatar(photo);

        setPhotoMessage("Photo saved!");
    } catch (error) {
        console.error("Could not save photo:", error);
        setPhotoMessage(
            `Could not save your photo (${error.code || error.message}).`
        );
    }
});


/* =========================================================
   Tabs (Study Buddies / Study Groups / Requests / Tutoring / Faculty)
   ========================================================= */

function setupTabs() {
    // Only buttons with a data-tab are tabs (Logout is not).
    const tabButtons = document.querySelectorAll(".hub-tab[data-tab]");
    const panels = document.querySelectorAll(".hub-panel");
    const layout = document.querySelector(".dashboard-layout");

    function showTab(name) {
        tabButtons.forEach((btn) => {
            const isActive = btn.dataset.tab === name;
            btn.classList.toggle("active", isActive);
            btn.setAttribute("aria-selected", String(isActive));
        });

        panels.forEach((panel) => {
            panel.hidden = panel.id !== `${name}Panel`;
        });

        // The Faculty view uses the full page width.
        layout?.classList.toggle("wide", name === "faculty");
    }

    tabButtons.forEach((btn) => {
        btn.addEventListener("click", () => showTab(btn.dataset.tab));
    });

    showTab("buddies");
}

setupTabs();


/* =========================================================
   Logout + sending signed-out visitors to the login page
   ========================================================= */

const LOGIN_PAGE = "student-login.html";

function goToLogin() {
    // replace() keeps the dashboard out of the Back button history.
    window.location.replace(LOGIN_PAGE);
}

document.getElementById("logoutButton")?.addEventListener("click", async () => {
    const logoutButton = document.getElementById("logoutButton");
    if (logoutButton) logoutButton.disabled = true;

    try {
        // Stop live listeners first so they don't error after sign-out.
        stopBuddyWatchers.forEach((stop) => stop());
        stopBuddyWatchers = [];

        if (stopTutoringWatch) {
            stopTutoringWatch();
            stopTutoringWatch = null;
        }

        if (stopAdminWatch) {
            stopAdminWatch();
            stopAdminWatch = null;
        }

        if (unsubscribeMessages) {
            unsubscribeMessages();
            unsubscribeMessages = null;
        }

        await signOut(auth);
        goToLogin();
    } catch (error) {
        console.error("Could not log out:", error);
        alert("Could not log out. Please try again.");

        if (logoutButton) logoutButton.disabled = false;
    }
});


/* =========================================================
   Study buddy availability
   ========================================================= */

// Update the availability indicator on the profile card.
function updateStudyBuddyStatus(isOpen) {
    if (profileStudyBuddyStatus) {
        profileStudyBuddyStatus.hidden = !isOpen;
    }
}

// Save the preference if a toggle exists on this page.
if (studyBuddyToggle) {
    studyBuddyToggle.addEventListener("change", async () => {
        if (!currentDocRef) return;

        const isOpen = studyBuddyToggle.checked;
        studyBuddyToggle.disabled = true;

        updateStudyBuddyStatus(isOpen);

        try {
            await setDoc(
                currentDocRef,
                { openToStudyBuddies: isOpen },
                { merge: true }
            );

            previousPreference = isOpen;

            const user = auth.currentUser;
            if (user) {
                await loadAvailableStudents(user.uid);
            }
        } catch (error) {
            console.error("Could not save preference:", error);

            studyBuddyToggle.checked = previousPreference;
            updateStudyBuddyStatus(previousPreference);

            alert("Your preference could not be saved. Please try again.");
        } finally {
            studyBuddyToggle.disabled = false;
        }
    });
}


/* =========================================================
   Faculty list (used to keep faculty out of student lists)
   ========================================================= */

let facultyIdsCache = null;

async function fetchFacultyIds() {
    if (facultyIdsCache) return facultyIdsCache;

    try {
        const snap = await getDocs(collection(db, "faculty"));
        facultyIdsCache = new Set(snap.docs.map((d) => d.id));
        return facultyIdsCache;
    } catch (error) {
        console.error("Could not load faculty list:", error);
        return new Set();   // don't cache a failure
    }
}


/* =========================================================
   Available students
   ========================================================= */

async function loadAvailableStudents(currentUserId) {
    const list = document.getElementById("studyBuddiesList");

    if (!list) {
        console.error("Could not find studyBuddiesList in the HTML.");
        return;
    }

    list.textContent = "Loading students...";

    try {
        const studentsQuery = query(
            collection(db, "users"),
            where("openToStudyBuddies", "==", true)
        );

        const snapshot = await getDocs(studentsQuery);

        // Hide students who are already your study buddies.
        const buddyIds = new Set(
            (await fetchAcceptedBuddies(currentUserId)).map((b) => b.id)
        );

        // Faculty are never listed as potential study buddies.
        const facultyIds = await fetchFacultyIds();

        // Hide students you already sent a request to that is still pending.
        const sentSnapshot = await getDocs(query(
            collection(db, "studyBuddyRequests"),
            where("senderId", "==", currentUserId)
        ));

        const requestedIds = new Set(
            sentSnapshot.docs
                .filter((d) => (d.data().status || "pending") === "pending")
                .map((d) => d.data().recipientId)
        );

        list.replaceChildren();

        let count = 0;

        snapshot.forEach((studentDoc) => {
            // Do not display the signed-in student, accepted buddies, or faculty.
            if (studentDoc.id === currentUserId) return;
            if (buddyIds.has(studentDoc.id)) return;
            if (facultyIds.has(studentDoc.id)) return;
            if (requestedIds.has(studentDoc.id)) return;

            const student = studentDoc.data();

            const card = document.createElement("div");
            card.className = "study-buddy-card";

            // Only show a picture if the student added one.
            let avatar = null;
            const studentPhoto = avatarSrc(student.photoURL);

            if (studentPhoto) {
                avatar = document.createElement("img");
                avatar.className = "study-buddy-avatar";
                avatar.src = studentPhoto;
                avatar.alt = "";
            }

            const info = document.createElement("div");
            info.className = "study-buddy-info";

            const name = document.createElement("h4");
            name.textContent = capitalizeWords(student.name || "Student");

            const details = document.createElement("p");
            details.textContent =
                `${capitalizeWords(student.sport || "Sport not listed")} · ` +
                `${capitalizeWords(student.major || "Major not listed")}`;

            info.append(name, details);

            const requestButton = document.createElement("button");
            requestButton.type = "button";
            requestButton.className = "request-study-button";
            requestButton.textContent = "Request to Study";

            requestButton.addEventListener("click", () => {
                const recipientLabel =
                    document.getElementById("requestRecipientName");
                const messageField =
                    document.getElementById("studyRequestMessage");
                const errorMessage =
                    document.getElementById("studyRequestError");

                if (
                    !studyRequestModal ||
                    !recipientLabel ||
                    !messageField ||
                    !errorMessage
                ) {
                    console.error("Study request modal elements are missing.");
                    return;
                }

                studyRequestModal.dataset.recipientId = studentDoc.id;
                studyRequestModal.dataset.recipientName =
                    student.name || "Student";

                recipientLabel.textContent =
                    `Send a study request to ${student.name || "Student"}`;

                messageField.value = "";
                errorMessage.textContent = "";
                studyRequestModal.hidden = false;
                messageField.focus();
            });

            if (avatar) card.appendChild(avatar);
            card.append(info, requestButton);
            list.appendChild(card);

            count++;
        });

        if (count === 0) {
            list.textContent =
                "No other students are currently available to study.";
        }
    } catch (error) {
        console.error("Error loading study buddies:", error);
        list.textContent =
            "Unable to load students. Check the browser console.";
    }
}


/* =========================================================
   Sending a study request
   ========================================================= */

async function sendStudyBuddyRequest(
    senderId,
    recipientId,
    recipientName,
    message
) {
    const currentUser = auth.currentUser;

    if (!currentUser || currentUser.uid !== senderId) {
        throw new Error("You must be signed in to send a request.");
    }

    const senderSnapshot = await getDoc(doc(db, "users", senderId));
    const senderData = senderSnapshot.exists() ? senderSnapshot.data() : {};

    await addDoc(collection(db, "studyBuddyRequests"), {
        senderId: senderId,
        senderName:
            senderData.name || currentUser.displayName || "Student",
        recipientId: recipientId,
        recipientName: recipientName,
        message: message,
        status: "pending",
        createdAt: serverTimestamp()
    });
}

function closeStudyRequestModal() {
    if (studyRequestModal) studyRequestModal.hidden = true;
}

cancelStudyRequest?.addEventListener("click", closeStudyRequestModal);

studyRequestModal?.addEventListener("click", (event) => {
    if (event.target === studyRequestModal) closeStudyRequestModal();
});

if (studyRequestForm && studyRequestModal) {
    studyRequestForm.addEventListener("submit", async (event) => {
        event.preventDefault();

        const messageField = document.getElementById("studyRequestMessage");
        const errorMessage = document.getElementById("studyRequestError");
        const sendButton = document.getElementById("sendStudyRequest");

        if (!messageField || !errorMessage || !sendButton) {
            console.error("Study request form elements are missing.");
            return;
        }

        const message = messageField.value.trim();

        if (!message) {
            errorMessage.textContent = "Please enter a message.";
            return;
        }

        const currentUser = auth.currentUser;

        if (!currentUser) {
            errorMessage.textContent = "Please sign in to send a request.";
            return;
        }

        const recipientId = studyRequestModal.dataset.recipientId;
        const recipientName = studyRequestModal.dataset.recipientName;

        if (!recipientId || !recipientName) {
            errorMessage.textContent = "Please select a student to request.";
            return;
        }

        sendButton.disabled = true;
        sendButton.textContent = "Sending...";
        errorMessage.textContent = "";

        try {
            await sendStudyBuddyRequest(
                currentUser.uid,
                recipientId,
                recipientName,
                message
            );

            closeStudyRequestModal();
            studyRequestForm.reset();

            // Show the new request in "My Requests" and take the student
            // off the Available Students list right away.
            await Promise.all([
                loadOutgoingStudyRequests(currentUser.uid),
                loadAvailableStudents(currentUser.uid)
            ]);

            alert(`Your study request was sent to ${recipientName}!`);
        } catch (error) {
            console.error("Could not send request:", error);
            errorMessage.textContent =
                "Could not send your request. Please try again.";
        } finally {
            sendButton.disabled = false;
            sendButton.textContent = "Send Request";
        }
    });
}


/* =========================================================
   Incoming study requests (pending only)
   ========================================================= */

const NO_PENDING_REQUESTS_TEXT =
    "You don't have any pending study requests.";

function buildIncomingRequestCard(requestDoc, currentUserId) {
    const request = requestDoc.data();
    const requestId = requestDoc.id;

    const card = document.createElement("div");
    card.className = "study-request-card";

    const sender = document.createElement("h4");
    sender.textContent = request.senderName || "Student";

    const preview = document.createElement("p");
    preview.textContent = "Study request";

    const viewButton = document.createElement("button");
    viewButton.type = "button";
    viewButton.textContent = "View Request";

    const details = document.createElement("div");
    details.hidden = true;

    const message = document.createElement("p");
    message.textContent = request.message || "No message included.";

    const acceptButton = document.createElement("button");
    acceptButton.type = "button";
    acceptButton.textContent = "Accept";

    const declineButton = document.createElement("button");
    declineButton.type = "button";
    declineButton.textContent = "Decline";

    const feedback = document.createElement("p");
    feedback.setAttribute("role", "status");

    viewButton.addEventListener("click", () => {
        details.hidden = !details.hidden;
        viewButton.textContent = details.hidden
            ? "View Request"
            : "Hide Request";
    });

    async function changeRequestStatus(newStatus) {
        acceptButton.disabled = true;
        declineButton.disabled = true;
        feedback.textContent = "Saving...";

        try {
            await updateDoc(
                doc(db, "studyBuddyRequests", requestId),
                { status: newStatus }
            );

            // The request is answered, so it leaves the incoming list.
            const container = card.parentElement;
            card.remove();

            pendingBuddyRequests = Math.max(0, pendingBuddyRequests - 1);
            refreshRequestsBadge();

            if (container && !container.querySelector(".study-request-card")) {
                container.textContent = NO_PENDING_REQUESTS_TEXT;
            }

            // Accepted requests move to "My Study Buddies" and leave
            // the Available Students list.
            if (newStatus === "accepted") {
                await loadStudyBuddies(currentUserId);
                await loadAvailableStudents(currentUserId);
            }
        } catch (error) {
            console.error(
                "Could not update request:",
                error.code,
                error.message
            );

            feedback.textContent =
                "Could not save your decision. Please try again.";

            acceptButton.disabled = false;
            declineButton.disabled = false;
        }
    }

    acceptButton.addEventListener("click", () => {
        changeRequestStatus("accepted");
    });

    declineButton.addEventListener("click", () => {
        changeRequestStatus("declined");
    });

    details.append(message, acceptButton, declineButton, feedback);
    card.append(sender, preview, viewButton, details);

    return card;
}

async function loadIncomingStudyRequests(currentUserId) {
    const container = document.getElementById("incomingStudyRequests");

    if (!container) {
        console.error("Incoming requests container not found.");
        return;
    }

    container.replaceChildren();

    try {
        const requestsQuery = query(
            collection(db, "studyBuddyRequests"),
            where("recipientId", "==", currentUserId)
        );

        const snapshot = await getDocs(requestsQuery);

        const pending = snapshot.docs.filter(
            (d) => (d.data().status || "pending") === "pending"
        );

        pendingBuddyRequests = pending.length;
        refreshRequestsBadge();

        if (pending.length === 0) {
            container.textContent = NO_PENDING_REQUESTS_TEXT;
            return;
        }

        pending.forEach((requestDoc) => {
            container.appendChild(
                buildIncomingRequestCard(requestDoc, currentUserId)
            );
        });
    } catch (error) {
        console.error(
            "Error loading incoming requests:",
            error.code,
            error.message
        );

        container.textContent = "Unable to load study requests.";
    }
}


/* =========================================================
   My study buddies (accepted connections, both directions)
   ========================================================= */

// Returns [{ id, name }] for everyone you have an accepted connection with.
async function fetchAcceptedBuddies(currentUserId) {
    const [receivedSnap, sentSnap] = await Promise.all([
        getDocs(query(
            collection(db, "studyBuddyRequests"),
            where("recipientId", "==", currentUserId)
        )),
        getDocs(query(
            collection(db, "studyBuddyRequests"),
            where("senderId", "==", currentUserId)
        ))
    ]);

    const buddies = new Map();

    receivedSnap.forEach((d) => {
        const r = d.data();
        if (r.status === "accepted") {
            buddies.set(r.senderId, r.senderName || "Study Buddy");
        }
    });

    sentSnap.forEach((d) => {
        const r = d.data();
        if (r.status === "accepted") {
            buddies.set(r.recipientId, r.recipientName || "Study Buddy");
        }
    });

    acceptedBuddies = [...buddies].map(([id, name]) => ({ id, name }));
    return acceptedBuddies;
}

async function loadStudyBuddies(currentUserId) {
    const container = document.getElementById("myStudyBuddies");

    if (!container) return;

    try {
        const buddies = await fetchAcceptedBuddies(currentUserId);

        container.replaceChildren();

        if (buddies.length === 0) {
            container.textContent =
                "No study buddies yet. Accepted requests show up here.";
            return;
        }

        buddies.forEach((buddy) => {
            const card = document.createElement("div");
            card.className = "study-request-card";

            const name = document.createElement("h4");
            name.textContent = capitalizeWords(buddy.name);

            const chatButton = document.createElement("button");
            chatButton.type = "button";
            chatButton.textContent = "Open Chat";
            chatButton.addEventListener("click", () => {
                openChat(buddy.id, buddy.name);
            });

            card.append(name, chatButton);
            container.appendChild(card);
        });
    } catch (error) {
        console.error("Could not load study buddies:", error);
        container.textContent = "Unable to load your study buddies.";
    }
}


/* =========================================================
   Outgoing requests (pending and declined; accepted ones
   appear under "My Study Buddies")
   ========================================================= */

async function loadOutgoingStudyRequests(currentUserId) {
    const container = document.getElementById("outgoingStudyRequests");

    if (!container) return;

    container.textContent = "Loading your requests...";

    try {
        const requestsQuery = query(
            collection(db, "studyBuddyRequests"),
            where("senderId", "==", currentUserId)
        );

        const snapshot = await getDocs(requestsQuery);

        container.replaceChildren();

        const requests = snapshot.docs
            .map((d) => d.data())
            .filter((r) => r.status !== "accepted");

        if (requests.length === 0) {
            container.textContent = "You have no pending study requests.";
            return;
        }

        requests.forEach((request) => {
            const card = document.createElement("div");
            card.className = "study-request-card";

            const name = document.createElement("h4");
            name.textContent = request.recipientName || "Study Buddy";

            const status = document.createElement("p");
            status.textContent = "Status: " + (request.status || "pending");

            card.append(name, status);
            container.appendChild(card);
        });
    } catch (error) {
        console.error("Could not load outgoing requests:", error);
        container.textContent = "Unable to load your requests.";
    }
}


/* =========================================================
   Group invitations (received)
   ========================================================= */

const NO_GROUP_INVITES_TEXT = "No group invitations right now.";

function buildInviteCard(inviteDoc, currentUserId) {
    const invite = inviteDoc.data();

    const card = document.createElement("div");
    card.className = "study-request-card";

    const title = document.createElement("h4");
    title.textContent = invite.groupName || "Study Group";

    const text = document.createElement("p");
    text.textContent =
        `${invite.inviterName || "A student"} invited you to join this group.`;

    const acceptButton = document.createElement("button");
    acceptButton.type = "button";
    acceptButton.textContent = "Accept";

    const declineButton = document.createElement("button");
    declineButton.type = "button";
    declineButton.textContent = "Decline";

    const feedback = document.createElement("p");
    feedback.setAttribute("role", "status");

    function removeCard() {
        const container = card.parentElement;
        card.remove();

        pendingGroupInvites = Math.max(0, pendingGroupInvites - 1);
        refreshRequestsBadge();

        if (container && !container.querySelector(".study-request-card")) {
            container.textContent = NO_GROUP_INVITES_TEXT;
        }
    }

    async function respond(newStatus) {
        acceptButton.disabled = true;
        declineButton.disabled = true;
        feedback.textContent = "Saving...";

        try {
            if (newStatus === "accepted") {
                // Mark the invite accepted and join the group together.
                const batch = writeBatch(db);

                batch.update(doc(db, "groupInvites", inviteDoc.id), {
                    status: "accepted"
                });

                batch.update(doc(db, "studyGroups", invite.groupId), {
                    memberIds: arrayUnion(currentUserId)
                });

                await batch.commit();
                removeCard();
                await loadStudyGroups(currentUserId);
            } else {
                await updateDoc(doc(db, "groupInvites", inviteDoc.id), {
                    status: "declined"
                });

                removeCard();
            }
        } catch (error) {
            console.error("Could not respond to invite:", error);

            feedback.textContent =
                "Could not save your decision. Please try again.";

            acceptButton.disabled = false;
            declineButton.disabled = false;
        }
    }

    acceptButton.addEventListener("click", () => respond("accepted"));
    declineButton.addEventListener("click", () => respond("declined"));

    card.append(title, text, acceptButton, declineButton, feedback);
    return card;
}

async function loadGroupInvites(currentUserId) {
    const container = document.getElementById("incomingGroupInvites");

    if (!container) return;

    container.replaceChildren();

    try {
        const invitesQuery = query(
            collection(db, "groupInvites"),
            where("inviteeId", "==", currentUserId)
        );

        const snapshot = await getDocs(invitesQuery);

        const pending = snapshot.docs.filter(
            (d) => (d.data().status || "pending") === "pending"
        );

        pendingGroupInvites = pending.length;
        refreshRequestsBadge();

        if (pending.length === 0) {
            container.textContent = NO_GROUP_INVITES_TEXT;
            return;
        }

        pending.forEach((inviteDoc) => {
            container.appendChild(buildInviteCard(inviteDoc, currentUserId));
        });
    } catch (error) {
        console.error("Could not load group invites:", error);
        container.textContent = "Unable to load group invitations.";
    }
}


/* =========================================================
   Tutoring request (Mon-Thu, 9:00 AM - 5:00 PM)
   ========================================================= */

const tutoringForm = document.getElementById("tutoringRequestForm");
const tutoringMsg = document.getElementById("tutoringFormMessage");
const tutoringSubmit = document.getElementById("submitTutoringRequest");
const tutoringDateInput = document.getElementById("tutoringDate");
const tutoringTimeInput = document.getElementById("tutoringTime");

const TUTORING_DAYS = [1, 2, 3, 4];   // Mon-Thu (Sunday is 0)
const TUTORING_OPEN = "09:00";
const TUTORING_LAST_START = "16:00";  // last start so a 1-hour session ends by 5:00

const TUTOR_EMAIL = "acwatts5@go.olemiss.edu";

// Don't allow past dates.
if (tutoringDateInput) {
    tutoringDateInput.min = todayString();
}

// Check that the chosen day and time fall inside tutoring hours.
function validateTutoringSlot() {
    if (!tutoringDateInput || !tutoringTimeInput) return;

    tutoringDateInput.setCustomValidity("");
    tutoringTimeInput.setCustomValidity("");

    if (tutoringDateInput.value) {
        const [y, m, d] = tutoringDateInput.value.split("-").map(Number);
        const weekday = new Date(y, m - 1, d).getDay();

        if (!TUTORING_DAYS.includes(weekday)) {
            tutoringDateInput.setCustomValidity(
                "Tutoring is only available Monday through Thursday."
            );
        }
    }

    if (
        tutoringTimeInput.value &&
        (tutoringTimeInput.value < TUTORING_OPEN ||
         tutoringTimeInput.value > TUTORING_LAST_START)
    ) {
        tutoringTimeInput.setCustomValidity(
            "Please choose a start time between 9:00 AM and 4:00 PM."
        );
    }
}

[tutoringDateInput, tutoringTimeInput].forEach((input) => {
    input?.addEventListener("change", () => {
        validateTutoringSlot();

        if (tutoringMsg) {
            tutoringMsg.className = "form-message";
            tutoringMsg.textContent =
                tutoringDateInput.validationMessage ||
                tutoringTimeInput.validationMessage ||
                "";
        }
    });
});

const tutoringRepeatHint = document.getElementById("tutoringRepeatHint");
const DEFAULT_REPEAT_HINT = "Sessions repeat every week on this day.";

function updateRepeatHint() {
    if (!tutoringRepeatHint) return;

    if (!tutoringDateInput?.value) {
        tutoringRepeatHint.textContent = DEFAULT_REPEAT_HINT;
        return;
    }

    const [y, m, d] = tutoringDateInput.value.split("-").map(Number);
    const dayName = new Date(y, m - 1, d)
        .toLocaleDateString([], { weekday: "long" });

    tutoringRepeatHint.textContent = `Repeats every ${dayName}.`;
}

tutoringDateInput?.addEventListener("change", updateRepeatHint);

const tutoringIdInput = document.getElementById("tutoringStudentId");

// Student ID: digits only.
function validateStudentId() {
    if (!tutoringIdInput) return;

    tutoringIdInput.setCustomValidity("");

    const value = tutoringIdInput.value.trim();

    if (value && !/^\d{6,12}$/.test(value)) {
        tutoringIdInput.setCustomValidity(
            "Enter your student ID number using digits only."
        );
    }
}

tutoringIdInput?.addEventListener("input", validateStudentId);

function buildTutoringEmailText(request, studentEmail) {
    const lines = [`New tutoring request from ${request.studentName}`];

    if (studentEmail) lines.push(`Student email: ${studentEmail}`);

    if (request.studentIdNumber) {
        lines.push(`Student ID: ${request.studentIdNumber}`);
    }

    lines.push(
        "",
        `Course: ${request.course}`,
        `Requested time: ${formatWeeklySlot(
            request.preferredDate,
            request.preferredTime
        )}`
    );

    if (request.alternateTimes) {
        lines.push(`Other times that work: ${request.alternateTimes}`);
    }

    return lines.join("\n");
}

async function saveTutoringRequest(data) {
    const user = auth.currentUser;

    if (!user) {
        throw new Error("You must be signed in to request a tutor.");
    }

    const userSnapshot = await getDoc(doc(db, "users", user.uid));
    const userData = userSnapshot.exists() ? userSnapshot.data() : {};

    const request = {
        studentId: user.uid,
        studentName: userData.name || user.displayName || "Student",
        studentIdNumber: String(data.studentIdNumber || "").trim(),
        course: String(data.course || "").trim(),
        preferredDate: data.date,
        preferredTime: data.time,
        alternateTimes: String(data.details || "").trim(),
        repeatsWeekly: true,
        status: "pending",
        createdAt: serverTimestamp()
    };

    // Save the request first. This is the record that matters.
    await addDoc(collection(db, "tutoringRequests"), request);

    // Then queue the email. A failed email shouldn't undo the saved request.
    try {
        await addDoc(collection(db, "mail"), {
            to: TUTOR_EMAIL,
            message: {
                subject: `New tutoring request: ${request.course}`,
                text: buildTutoringEmailText(request, user.email)
            }
        });
    } catch (error) {
        console.error("Could not queue the tutoring email:", error);
    }
}

const DECLINE_DEFAULT =
    "None of the times you requested work. Please go in and talk to your advisor.";

let stopTutoringWatch = null;

function buildStudentTutoringCard(request) {
    const card = document.createElement("div");
    card.className = "tutoring-card";

    const info = document.createElement("div");

    const course = document.createElement("p");
    course.className = "tutoring-course";
    course.textContent = request.course || "Tutoring session";

    const when = document.createElement("p");
    when.className = "tutoring-when";
    when.textContent =
        "Requested: " +
        formatWeeklySlot(request.preferredDate, request.preferredTime);

    info.append(course, when);

    const statusText = request.status || "pending";

    if (statusText === "accepted") {
        const result = document.createElement("p");
        result.className = "tutoring-result";
        result.textContent =
            `Confirmed: ${formatWeeklySlot(
                request.scheduledDate,
                request.scheduledTime
            )} with ${request.tutorName || "your tutor"}`;
        info.appendChild(result);
    } else if (statusText === "declined") {
        const result = document.createElement("p");
        result.className = "tutoring-result";
        result.textContent = request.adminMessage || DECLINE_DEFAULT;
        info.appendChild(result);
    }

    const status = document.createElement("span");
    status.className = `status-pill ${statusText}`;
    status.textContent = statusText;

    card.append(info, status);
    return card;
}

function watchTutoringRequests(currentUserId) {
    const container = document.getElementById("tutoringRequestsList");

    if (!container) return;

    if (stopTutoringWatch) stopTutoringWatch();

    container.textContent = "Loading your tutoring requests...";

    stopTutoringWatch = onSnapshot(
        query(
            collection(db, "tutoringRequests"),
            where("studentId", "==", currentUserId)
        ),
        (snapshot) => {
            container.replaceChildren();

            if (snapshot.empty) {
                container.textContent = "You haven't requested a tutor yet.";
                return;
            }

            snapshot.docs
                .map((d) => d.data())
                .sort((a, b) => {
                    const aTime = a.createdAt?.toMillis?.() ?? Date.now();
                    const bTime = b.createdAt?.toMillis?.() ?? Date.now();
                    return bTime - aTime;
                })
                .forEach((request) => {
                    container.appendChild(buildStudentTutoringCard(request));
                });
        },
        (error) => {
            console.error("Could not load tutoring requests:", error);
            container.textContent = "Unable to load your tutoring requests.";
        }
    );
}

if (tutoringForm && tutoringMsg && tutoringSubmit) {
    tutoringForm.addEventListener("submit", async (event) => {
        event.preventDefault();

        tutoringMsg.className = "form-message";
        tutoringMsg.textContent = "";

        validateTutoringSlot();
        validateStudentId();

        if (!tutoringForm.checkValidity()) {
            tutoringMsg.textContent =
                tutoringForm.querySelector(":invalid")?.validationMessage ||
                "Please fill in all required fields.";
            tutoringForm.reportValidity();
            return;
        }

        if (!auth.currentUser) {
            tutoringMsg.textContent = "Please sign in to request a tutor.";
            return;
        }

        const data = Object.fromEntries(new FormData(tutoringForm).entries());

        tutoringSubmit.disabled = true;
        tutoringSubmit.textContent = "Submitting...";

        try {
            await saveTutoringRequest(data);

            tutoringForm.reset();
            updateRepeatHint();
            tutoringMsg.classList.add("success");
            tutoringMsg.textContent =
                "Request submitted! A tutor will be in touch.";

            // The live listener (watchTutoringRequests) shows the new request.
        } catch (error) {
            console.error("Could not submit tutoring request:", error);
            tutoringMsg.textContent =
                "Something went wrong. Please try again.";
        } finally {
            tutoringSubmit.disabled = false;
            tutoringSubmit.textContent = "Submit Request";
        }
    });
}


/* =========================================================
   Tutoring admin (accept with time + tutor, or decline)
   ========================================================= */

// Returns an error message, or "" if the slot is valid.
function tutoringSlotError(dateValue, timeValue) {
    if (!dateValue || !timeValue) return "Choose a date and time.";

    const [y, m, d] = dateValue.split("-").map(Number);

    if (!TUTORING_DAYS.includes(new Date(y, m - 1, d).getDay())) {
        return "Tutoring is only Monday through Thursday.";
    }

    if (timeValue < TUTORING_OPEN || timeValue > TUTORING_LAST_START) {
        return "Start time must be between 9:00 AM and 4:00 PM.";
    }

    return "";
}

function makeField(labelText, input) {
    const wrap = document.createElement("div");
    wrap.className = "form-field";

    const label = document.createElement("label");
    label.textContent = labelText;

    wrap.append(label, input);
    return wrap;
}

// Only pending requests get a card with controls. Once a request is
// accepted or declined its card is removed and it appears in the
// Tutoring Sessions table instead.
function buildAdminRequestCard(requestDoc) {
    const request = requestDoc.data();
    const requestId = requestDoc.id;

    const card = document.createElement("div");
    card.className = "tutoring-card admin-tutoring-card";

    /* ----- Top row: who asked, for what, and when ----- */
    const header = document.createElement("div");
    header.className = "admin-card-header";

    const info = document.createElement("div");

    const title = document.createElement("p");
    title.className = "tutoring-course";
    title.textContent =
        `${capitalizeWords(request.studentName || "Student")} · ` +
        `${request.course || "Course"}`;

    const when = document.createElement("p");
    when.className = "tutoring-when";
    when.textContent =
        "Requested: " +
        formatWeeklySlot(request.preferredDate, request.preferredTime);

    info.append(title, when);

    if (request.studentIdNumber) {
        const idLine = document.createElement("p");
        idLine.className = "tutoring-when";
        idLine.textContent = `Student ID: ${request.studentIdNumber}`;
        info.appendChild(idLine);
    }

    if (request.alternateTimes) {
        const alt = document.createElement("p");
        alt.className = "tutoring-when";
        alt.textContent = `Other times: ${request.alternateTimes}`;
        info.appendChild(alt);
    }

    const pill = document.createElement("span");
    pill.className = "status-pill pending";
    pill.textContent = "pending";

    header.append(info, pill);

    /* ----- Inputs ----- */
    const dateInput = document.createElement("input");
    dateInput.type = "date";
    dateInput.value = request.preferredDate || "";
    dateInput.min = todayString();

    const timeInput = document.createElement("input");
    timeInput.type = "time";
    timeInput.value = request.preferredTime || "";
    timeInput.min = TUTORING_OPEN;
    timeInput.max = TUTORING_LAST_START;
    timeInput.step = 1800;

    const tutorInput = document.createElement("input");
    tutorInput.type = "text";
    tutorInput.maxLength = 80;
    tutorInput.placeholder = "Tutor name";

    const messageInput = document.createElement("textarea");
    messageInput.rows = 4;
    messageInput.maxLength = 500;
    messageInput.value = DECLINE_DEFAULT;

    const acceptButton = document.createElement("button");
    acceptButton.type = "button";
    acceptButton.className = "primary-button";
    acceptButton.textContent = "Accept Request";

    const declineButton = document.createElement("button");
    declineButton.type = "button";
    declineButton.className = "decline-button";
    declineButton.textContent = "Decline Request";

    const feedback = document.createElement("p");
    feedback.className = "form-message";
    feedback.setAttribute("role", "status");

    /* ----- Saving ----- */
    async function respond(update) {
        acceptButton.disabled = true;
        declineButton.disabled = true;
        feedback.textContent = "Saving...";

        try {
            await updateDoc(doc(db, "tutoringRequests", requestId), {
                ...update,
                respondedAt: serverTimestamp(),
                respondedBy: auth.currentUser.uid
            });
            // The live listener removes this card and adds the request
            // to the Tutoring Sessions table once the status changes.
        } catch (error) {
            console.error("Could not respond to request:", error);
            feedback.textContent = "Could not save. Please try again.";
            acceptButton.disabled = false;
            declineButton.disabled = false;
        }
    }

    acceptButton.addEventListener("click", () => {
        const slotError = tutoringSlotError(dateInput.value, timeInput.value);
        const tutorName = tutorInput.value.trim();

        if (slotError) {
            feedback.textContent = slotError;
            return;
        }

        if (!tutorName) {
            feedback.textContent = "Enter the tutor's name.";
            return;
        }

        respond({
            status: "accepted",
            repeatsWeekly: true,
            scheduledDate: dateInput.value,
            scheduledTime: timeInput.value,
            tutorName,
            adminMessage: ""
        });
    });

    declineButton.addEventListener("click", () => {
        respond({
            status: "declined",
            adminMessage: messageInput.value.trim() || DECLINE_DEFAULT
        });
    });

    /* ----- Accept section (date, time, tutor, then the button) ----- */
    const acceptSection = document.createElement("div");
    acceptSection.className = "admin-action admin-action-accept";

    const acceptHeading = document.createElement("h4");
    acceptHeading.textContent = "Accept";

    const acceptFields = document.createElement("div");
    acceptFields.className = "admin-fields";
    acceptFields.append(
        makeField("First session date", dateInput),
        makeField("Confirmed start time", timeInput),
        makeField("Tutor", tutorInput)
    );

    acceptSection.append(acceptHeading, acceptFields, acceptButton);

    /* ----- Decline section (message, then the button) ----- */
    const declineSection = document.createElement("div");
    declineSection.className = "admin-action admin-action-decline";

    const declineHeading = document.createElement("h4");
    declineHeading.textContent = "Decline";

    const declineHint = document.createElement("p");
    declineHint.className = "admin-hint";
    declineHint.textContent =
        "The student will see this message on their request.";

    declineSection.append(
        declineHeading,
        declineHint,
        makeField("Message to student", messageInput),
        declineButton
    );

    const controls = document.createElement("div");
    controls.className = "admin-tutoring-controls";
    controls.append(acceptSection, declineSection);

    card.append(header, controls, feedback);
    return card;
}

let stopAdminWatch = null;

// Pending-request count shown on the Tutoring Requests button
// in the Faculty View.
function updateAdminBadges(count) {
    const badge = document.getElementById("facultyRequestsBadge");
    if (!badge) return;

    badge.textContent = String(count);
    badge.hidden = count === 0;
}

// Answered (accepted or declined) requests, shown in the Tutoring Sessions table.
let adminSessions = [];

function renderAdminSessions() {
    const body = document.getElementById("adminSessionsBody");
    const count = document.getElementById("adminSessionsCount");
    const filter =
        document.getElementById("adminSessionFilter")?.value || "all";

    if (!body) return;

    const rows = adminSessions.filter(
        (item) => filter === "all" || item.status === filter
    );

    if (count) {
        count.textContent =
            `${rows.length} session${rows.length === 1 ? "" : "s"}`;
    }

    if (rows.length === 0) {
        showTableMessage(body, 8, "No tutoring sessions to show yet.");
        return;
    }

    body.replaceChildren();

    rows.forEach((item) => {
        const isAccepted = item.status === "accepted";
        const isDeclined = item.status === "declined";
        const row = document.createElement("tr");

        addCell(row, capitalizeWords(item.studentName || "Student"));
        addCell(row, item.studentIdNumber || "—");
        addCell(row, item.course || "N/A");
        addCell(
            row,
            formatWeeklySlot(item.preferredDate, item.preferredTime)
        );

        const statusCell = document.createElement("td");
        const pill = document.createElement("span");
        pill.className = `status-pill ${item.status}`;
        pill.textContent = item.status;
        statusCell.appendChild(pill);
        row.appendChild(statusCell);

        addCell(
            row,
            isAccepted
                ? formatWeeklySlot(item.scheduledDate, item.scheduledTime)
                : "—"
        );
        addCell(row, isAccepted ? (item.tutorName || "—") : "—");
        addCell(
            row,
            isDeclined ? (item.adminMessage || DECLINE_DEFAULT) : "—",
            "wrap"
        );

        body.appendChild(row);
    });
}

document
    .getElementById("adminSessionFilter")
    ?.addEventListener("change", renderAdminSessions);

function watchAdminTutoring() {
    const container = document.getElementById("adminTutoringList");

    if (!container) return;

    if (stopAdminWatch) stopAdminWatch();

    // Pending cards are kept by id so typing in one isn't wiped by an
    // unrelated update.
    const cards = new Map();

    container.textContent = "Loading tutoring requests...";

    stopAdminWatch = onSnapshot(
        collection(db, "tutoringRequests"),
        (snapshot) => {
            const isPending = (d) =>
                (d.data().status || "pending") === "pending";

            const pendingDocs = snapshot.docs.filter(isPending);

            updateAdminBadges(pendingDocs.length);

            // Pending requests get cards. Once a request is accepted or
            // declined its card is dropped and it moves to the sessions table.
            snapshot.docChanges().forEach((change) => {
                const id = change.doc.id;

                if (change.type === "removed" || !isPending(change.doc)) {
                    cards.delete(id);
                } else if (change.type === "added" || !cards.has(id)) {
                    cards.set(id, buildAdminRequestCard(change.doc));
                }
            });

            const byNewest = (a, b) => {
                const aTime = a.data().createdAt?.toMillis?.() ?? Date.now();
                const bTime = b.data().createdAt?.toMillis?.() ?? Date.now();
                return bTime - aTime;
            };

            if (pendingDocs.length === 0) {
                container.textContent = "No pending tutoring requests.";
            } else {
                container.replaceChildren(
                    ...[...pendingDocs]
                        .sort(byNewest)
                        .map((d) => cards.get(d.id))
                );
            }

            // Everything already answered goes in the sessions table.
            const answerTime = (item) =>
                item.respondedAt?.toMillis?.() ??
                item.createdAt?.toMillis?.() ??
                Date.now();

            adminSessions = snapshot.docs
                .filter((d) => !isPending(d))
                .map((d) => ({ id: d.id, ...d.data() }))
                .sort((a, b) => answerTime(b) - answerTime(a));

            renderAdminSessions();
        },
        (error) => {
            console.error("Could not load tutoring requests:", error);
            container.textContent = "Unable to load tutoring requests.";
            showTableMessage(
                document.getElementById("adminSessionsBody"),
                8,
                "Unable to load tutoring sessions."
            );
        }
    );
}


/* =========================================================
   Study groups (any size)
   ========================================================= */

const MEETING_LABELS = {
    "in-person": "In person",
    "online": "Online",
    "either": "In person or online"
};

let allGroups = [];

const groupSearch = document.getElementById("groupSearch");
const findStudyGroups = document.getElementById("findStudyGroups");
const createStudyGroup = document.getElementById("createStudyGroup");
const createGroupModal = document.getElementById("createGroupModal");
const createGroupForm = document.getElementById("createGroupForm");
const createGroupError = document.getElementById("createGroupError");
const cancelCreateGroup = document.getElementById("cancelCreateGroup");
const submitCreateGroup = document.getElementById("submitCreateGroup");

function memberCountText(count) {
    return `${count} member${count === 1 ? "" : "s"}`;
}

async function loadStudyGroups(currentUserId) {
    const mine = document.getElementById("myStudyGroups");
    const available = document.getElementById("studyGroupsList");

    if (!mine || !available) return;

    try {
        const snapshot = await getDocs(collection(db, "studyGroups"));

        allGroups = snapshot.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .sort((a, b) => {
                const aTime = a.createdAt?.toMillis?.() ?? Date.now();
                const bTime = b.createdAt?.toMillis?.() ?? Date.now();
                return bTime - aTime;
            });

        renderGroups(currentUserId);
    } catch (error) {
        console.error("Could not load study groups:", error);
        mine.textContent = "Unable to load your groups.";
        available.textContent = "Unable to load study groups.";
    }
}

function renderGroups(currentUserId) {
    const mine = document.getElementById("myStudyGroups");
    const available = document.getElementById("studyGroupsList");

    if (!mine || !available) return;

    const term = (groupSearch?.value || "").trim().toLowerCase();

    mine.replaceChildren();
    available.replaceChildren();

    const myGroups = allGroups.filter((g) =>
        (g.memberIds || []).includes(currentUserId)
    );

    const otherGroups = allGroups.filter((g) => {
        if ((g.memberIds || []).includes(currentUserId)) return false;
        if (!term) return true;

        return (
            (g.name || "").toLowerCase().includes(term) ||
            (g.course || "").toLowerCase().includes(term)
        );
    });

    if (myGroups.length === 0) {
        mine.textContent = "You haven't joined any groups yet.";
    } else {
        myGroups.forEach((g) =>
            mine.appendChild(buildGroupCard(g, currentUserId))
        );
    }

    if (otherGroups.length === 0) {
        available.textContent = term
            ? "No groups match your search."
            : "No groups available right now. Create one!";
    } else {
        otherGroups.forEach((g) =>
            available.appendChild(buildGroupCard(g, currentUserId))
        );
    }
}

function makeGroupChatButton(group) {
    const chatButton = document.createElement("button");
    chatButton.type = "button";
    chatButton.textContent = "Open Group Chat";
    chatButton.addEventListener("click", () => openGroupChat(group));
    return chatButton;
}

function buildGroupCard(group, currentUserId) {
    const members = group.memberIds || [];
    const isMember = members.includes(currentUserId);
    const isCreator = group.creatorId === currentUserId;

    const card = document.createElement("div");
    card.className = "study-request-card group-card";

    const title = document.createElement("h4");
    title.textContent = group.name;

    const course = document.createElement("p");
    course.className = "group-meta";
    course.textContent =
        `${group.course} · ${MEETING_LABELS[group.meetingPreference] || ""}`;

    const description = document.createElement("p");
    description.textContent = group.description || "No description provided.";

    const count = document.createElement("p");
    count.className = "group-meta";
    count.textContent =
        `${memberCountText(members.length)} · ` +
        `Created by ${group.creatorName || "a student"}`;

    card.append(title, course, description, count);

    // The creator stays in their own group and can invite people.
    if (isMember && isCreator) {
        const note = document.createElement("p");
        note.className = "group-note";
        note.textContent = "You created this group";
        card.appendChild(note);

        card.appendChild(makeGroupChatButton(group));

        const inviteButton = document.createElement("button");
        inviteButton.type = "button";
        inviteButton.textContent = "Invite People";
        inviteButton.addEventListener("click", () => {
            openInviteModal(group);
        });
        card.appendChild(inviteButton);

        return card;
    }

    const button = document.createElement("button");
    button.type = "button";
    button.textContent = isMember ? "Leave Group" : "Join Group";
    if (isMember) button.classList.add("leave-button");

    const feedback = document.createElement("p");
    feedback.setAttribute("role", "status");

    button.addEventListener("click", async () => {
        button.disabled = true;
        feedback.textContent = "Saving...";

        try {
            await updateDoc(doc(db, "studyGroups", group.id), {
                memberIds: isMember
                    ? arrayRemove(currentUserId)
                    : arrayUnion(currentUserId)
            });

            await loadStudyGroups(currentUserId);
        } catch (error) {
            console.error("Could not update group:", error);
            feedback.textContent =
                "Could not update the group. Please try again.";
            button.disabled = false;
        }
    });

    if (isMember) card.appendChild(makeGroupChatButton(group));

    card.append(button, feedback);
    return card;
}

// Search / filter
function runGroupSearch() {
    const user = auth.currentUser;
    if (user) renderGroups(user.uid);
}

findStudyGroups?.addEventListener("click", runGroupSearch);
groupSearch?.addEventListener("input", runGroupSearch);

// Create group modal
function closeCreateGroupModal() {
    if (createGroupModal) createGroupModal.hidden = true;
}

createStudyGroup?.addEventListener("click", () => {
    if (!createGroupModal || !createGroupForm) return;

    createGroupForm.reset();
    createGroupError.textContent = "";
    createGroupModal.hidden = false;
    document.getElementById("groupName")?.focus();
});

cancelCreateGroup?.addEventListener("click", closeCreateGroupModal);

createGroupModal?.addEventListener("click", (event) => {
    if (event.target === createGroupModal) closeCreateGroupModal();
});

createGroupForm?.addEventListener("submit", async (event) => {
    event.preventDefault();

    const user = auth.currentUser;

    if (!user) {
        createGroupError.textContent = "Please sign in to create a group.";
        return;
    }

    const name = document.getElementById("groupName").value.trim();
    const course = document.getElementById("groupCourse").value.trim();
    const description =
        document.getElementById("groupDescription").value.trim();
    const meetingPreference = document.getElementById("groupMeeting").value;

    if (!name || !course) {
        createGroupError.textContent = "Please enter a group name and course.";
        return;
    }

    submitCreateGroup.disabled = true;
    submitCreateGroup.textContent = "Creating...";
    createGroupError.textContent = "";

    try {
        const userSnapshot = await getDoc(doc(db, "users", user.uid));
        const userData = userSnapshot.exists() ? userSnapshot.data() : {};
        const creatorName = userData.name || user.displayName || "Student";

        const groupRef = await addDoc(collection(db, "studyGroups"), {
            name,
            course,
            description,
            meetingPreference,
            creatorId: user.uid,
            creatorName,
            memberIds: [user.uid],
            createdAt: serverTimestamp()
        });

        closeCreateGroupModal();
        await loadStudyGroups(user.uid);

        // Right after creating, offer to invite people.
        openInviteModal({
            id: groupRef.id,
            name,
            creatorId: user.uid,
            creatorName,
            memberIds: [user.uid]
        });
    } catch (error) {
        console.error("Could not create group:", error);
        createGroupError.textContent =
            "Could not create the group. Please try again.";
    } finally {
        submitCreateGroup.disabled = false;
        submitCreateGroup.textContent = "Create Group";
    }
});


/* =========================================================
   Inviting people to a group (creator only)
   ========================================================= */

const inviteGroupModal = document.getElementById("inviteGroupModal");
const inviteGroupName = document.getElementById("inviteGroupName");
const inviteSpots = document.getElementById("inviteSpots");
const inviteCandidates = document.getElementById("inviteCandidates");
const inviteGroupError = document.getElementById("inviteGroupError");
const sendGroupInvitesButton = document.getElementById("sendGroupInvites");
const cancelInviteGroup = document.getElementById("cancelInviteGroup");

let inviteTargetGroup = null;

function closeInviteModal() {
    if (inviteGroupModal) inviteGroupModal.hidden = true;
    inviteTargetGroup = null;
}

async function openInviteModal(group) {
    const user = auth.currentUser;

    if (!user || !inviteGroupModal) return;

    inviteTargetGroup = group;

    inviteGroupName.textContent = group.name;
    inviteSpots.textContent =
        `${memberCountText((group.memberIds || []).length)} so far`;
    inviteGroupError.textContent = "";
    inviteCandidates.textContent = "Loading students...";
    sendGroupInvitesButton.disabled = true;
    inviteGroupModal.hidden = false;

    try {
        const [studentsSnap, sentSnap] = await Promise.all([
            getDocs(query(
                collection(db, "users"),
                where("openToStudyBuddies", "==", true)
            )),
            getDocs(query(
                collection(db, "groupInvites"),
                where("inviterId", "==", user.uid)
            ))
        ]);

        // Students open to study buddies, plus your accepted study buddies.
        const candidates = new Map();

        studentsSnap.forEach((d) => {
            candidates.set(d.id, d.data().name || "Student");
        });

        acceptedBuddies.forEach((buddy) => {
            candidates.set(buddy.id, buddy.name);
        });

        // Leave out yourself, current members, faculty, and people
        // who were already invited.
        const exclude = new Set([
            user.uid,
            ...(group.memberIds || []),
            ...(await fetchFacultyIds())
        ]);

        sentSnap.forEach((d) => {
            const invite = d.data();
            if (invite.groupId === group.id && invite.status === "pending") {
                exclude.add(invite.inviteeId);
            }
        });

        exclude.forEach((id) => candidates.delete(id));

        inviteCandidates.replaceChildren();

        if (candidates.size === 0) {
            inviteCandidates.textContent =
                "No students are available to invite right now.";
            return;
        }

        candidates.forEach((name, id) => {
            const label = document.createElement("label");
            label.className = "invite-option";

            const checkbox = document.createElement("input");
            checkbox.type = "checkbox";
            checkbox.value = id;
            checkbox.dataset.name = name;

            const text = document.createElement("span");
            text.textContent = capitalizeWords(name);

            label.append(checkbox, text);
            inviteCandidates.appendChild(label);
        });

        sendGroupInvitesButton.disabled = false;
    } catch (error) {
        console.error("Could not load students to invite:", error);
        inviteCandidates.textContent = "Unable to load students.";
    }
}

sendGroupInvitesButton?.addEventListener("click", async () => {
    const user = auth.currentUser;

    if (!user || !inviteTargetGroup) return;

    const checked = [
        ...inviteCandidates.querySelectorAll("input[type='checkbox']:checked")
    ];

    if (checked.length === 0) {
        inviteGroupError.textContent = "Select at least one student.";
        return;
    }

    sendGroupInvitesButton.disabled = true;
    sendGroupInvitesButton.textContent = "Sending...";
    inviteGroupError.textContent = "";

    try {
        const batch = writeBatch(db);

        checked.forEach((box) => {
            batch.set(doc(collection(db, "groupInvites")), {
                groupId: inviteTargetGroup.id,
                groupName: inviteTargetGroup.name,
                inviterId: user.uid,
                inviterName: inviteTargetGroup.creatorName || "A student",
                inviteeId: box.value,
                inviteeName: box.dataset.name || "Student",
                status: "pending",
                createdAt: serverTimestamp()
            });
        });

        await batch.commit();

        const sentCount = checked.length;
        closeInviteModal();

        alert(`Invitation${sentCount === 1 ? "" : "s"} sent!`);
    } catch (error) {
        console.error("Could not send invites:", error);
        inviteGroupError.textContent =
            "Could not send the invitations. Please try again.";
        sendGroupInvitesButton.disabled = false;
    } finally {
        sendGroupInvitesButton.textContent = "Send Invites";
    }
});

cancelInviteGroup?.addEventListener("click", closeInviteModal);

inviteGroupModal?.addEventListener("click", (event) => {
    if (event.target === inviteGroupModal) closeInviteModal();
});


/* =========================================================
   Faculty view (all users + all study groups)
   ========================================================= */

let facultyUsers = [];

async function checkIsFaculty(user) {
    try {
        const snap = await getDoc(doc(db, "faculty", user.uid));
        return snap.exists();
    } catch (error) {
        console.error("Could not check faculty status:", error);
        return false;
    }
}

async function checkIsPendingStaff(user) {
    try {
        const snap = await getDoc(doc(db, "staffRequests", user.uid));
        return snap.exists();
    } catch (error) {
        console.error("Could not check staff request:", error);
        return false;
    }
}

function addCell(row, text, className) {
    const cell = document.createElement("td");
    cell.textContent = text;
    if (className) cell.className = className;
    row.appendChild(cell);
}

function addPillCell(row, isYes) {
    const cell = document.createElement("td");
    const pill = document.createElement("span");
    pill.className = "pill " + (isYes ? "yes" : "no");
    pill.textContent = isYes ? "Yes" : "No";
    cell.appendChild(pill);
    row.appendChild(cell);
}

function showTableMessage(body, columns, text) {
    if (!body) return;

    body.replaceChildren();

    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = columns;
    cell.textContent = text;
    row.appendChild(cell);
    body.appendChild(row);
}

function renderFacultyStudents() {
    const body = document.getElementById("facultyStudentsBody");
    const count = document.getElementById("facultyStudentCount");
    const term = (
        document.getElementById("facultySearch")?.value || ""
    ).trim().toLowerCase();

    if (!body) return;

    const matches = facultyUsers.filter((u) =>
        [u.name, u.year, u.major, u.sport]
            .join(" ")
            .toLowerCase()
            .includes(term)
    );

    if (matches.length === 0) {
        showTableMessage(body, 5, "No students found.");
    } else {
        body.replaceChildren();

        matches.forEach((u) => {
            const row = document.createElement("tr");
            addCell(row, capitalizeWords(u.name || "N/A"));
            addCell(row, capitalizeWords(u.year || "N/A"));
            addCell(row, capitalizeWords(u.major || "N/A"));
            addCell(row, capitalizeWords(u.sport || "N/A"));
            addPillCell(row, u.openToStudyBuddies === true);
            body.appendChild(row);
        });
    }

    if (count) {
        count.textContent =
            `${matches.length} of ${facultyUsers.length} users`;
    }
}

function renderFacultyGroups(groups, nameById) {
    const body = document.getElementById("facultyGroupsBody");
    const count = document.getElementById("facultyGroupCount");

    if (!body) return;

    if (count) {
        count.textContent =
            `${groups.length} study group${groups.length === 1 ? "" : "s"}`;
    }

    if (groups.length === 0) {
        showTableMessage(body, 6, "No study groups have been created yet.");
        return;
    }

    body.replaceChildren();

    groups.forEach((group) => {
        const members = group.memberIds || [];
        const row = document.createElement("tr");

        addCell(row, group.name || "Untitled");
        addCell(row, group.course || "N/A");
        addCell(row, MEETING_LABELS[group.meetingPreference] || "N/A");
        addCell(row, String(members.length));
        addCell(row, capitalizeWords(group.creatorName || "N/A"));
        addCell(
            row,
            members
                .map((id) => capitalizeWords(nameById.get(id) || "Student"))
                .join(", "),
            "wrap"
        );

        body.appendChild(row);
    });
}

async function loadFacultyView() {
    try {
        const [usersSnap, groupsSnap] = await Promise.all([
            getDocs(collection(db, "users")),
            getDocs(collection(db, "studyGroups"))
        ]);

        facultyUsers = usersSnap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .sort((a, b) => (a.name || "").localeCompare(b.name || ""));

        const nameById = new Map(
            facultyUsers.map((u) => [u.id, u.name || "Student"])
        );

        const groups = groupsSnap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .sort((a, b) => (a.name || "").localeCompare(b.name || ""));

        renderFacultyStudents();
        renderFacultyGroups(groups, nameById);
    } catch (error) {
        console.error("Could not load faculty view:", error);

        showTableMessage(
            document.getElementById("facultyStudentsBody"),
            5,
            "Unable to load students."
        );
        showTableMessage(
            document.getElementById("facultyGroupsBody"),
            6,
            "Unable to load groups."
        );
    }
}

document
    .getElementById("facultySearch")
    ?.addEventListener("input", renderFacultyStudents);

// The Tutoring Requests button in the Faculty View shows or hides the list.
const requestsToggle = document.getElementById("openTutoringRequests");
const facultyRequestsBody = document.getElementById("facultyRequestsBody");

requestsToggle?.addEventListener("click", () => {
    if (!facultyRequestsBody) return;

    const willShow = facultyRequestsBody.hidden;
    facultyRequestsBody.hidden = !willShow;
    requestsToggle.setAttribute("aria-expanded", String(willShow));
});


/* =========================================================
   Live updates for study buddy requests
   ========================================================= */

let stopBuddyWatchers = [];

async function refreshBuddyLists(currentUserId) {
    await Promise.all([
        loadIncomingStudyRequests(currentUserId),
        loadOutgoingStudyRequests(currentUserId),
        loadStudyBuddies(currentUserId),
        loadAvailableStudents(currentUserId)
    ]);
}

function watchStudyBuddyRequests(currentUserId) {
    stopBuddyWatchers.forEach((stop) => stop());
    stopBuddyWatchers = [];

    ["recipientId", "senderId"].forEach((field) => {
        let isFirstSnapshot = true;

        const stop = onSnapshot(
            query(
                collection(db, "studyBuddyRequests"),
                where(field, "==", currentUserId)
            ),
            () => {
                // The first snapshot is just the initial load.
                if (isFirstSnapshot) {
                    isFirstSnapshot = false;
                    return;
                }
                refreshBuddyLists(currentUserId);
            },
            (error) => console.error("Request listener error:", error)
        );

        stopBuddyWatchers.push(stop);
    });
}


/* =========================================================
   Authentication + initial data load
   ========================================================= */

onAuthStateChanged(auth, async (user) => {
    if (!user) {
        console.log("User is signed out");

        currentDocRef = null;
        document.body.classList.remove("faculty-mode");

        stopBuddyWatchers.forEach((stop) => stop());
        stopBuddyWatchers = [];

        if (stopTutoringWatch) {
            stopTutoringWatch();
            stopTutoringWatch = null;
        }

        if (stopAdminWatch) {
            stopAdminWatch();
            stopAdminWatch = null;
        }

        if (studyBuddyToggle) {
            studyBuddyToggle.checked = false;
            studyBuddyToggle.disabled = true;
        }

        // The dashboard is only for signed-in users.
        goToLogin();
        return;
    }

    try {
        const docRef = doc(db, "users", user.uid);
        currentDocRef = docRef;

        // Faculty (who are also the tutoring admins) get a dashboard with
        // no study buddies, groups, requests, or tutoring requests of their own.
        if (await checkIsFaculty(user)) {
            document.body.classList.add("faculty-mode");

            const facultyTab = document.getElementById("facultyTab");

            if (facultyTab) facultyTab.hidden = false;

            // Faculty land on the Faculty View, where the tutoring
            // requests are.
            facultyTab?.click();

            watchAdminTutoring();

            const ownSnap = await getDoc(docRef).catch(() => null);
            if (ownSnap?.exists()) setProfileAvatar(ownSnap.data().photoURL);

            await loadFacultyView();
            return;
        }
           // Signed up as staff but not approved yet: send to the waiting page.
        if (await checkIsPendingStaff(user)) {
            window.location.replace("staff-pending.html");
            return;
        }

        document.body.classList.remove("faculty-mode");

        const docSnap = await getDoc(docRef);

        if (docSnap.exists()) {
            const userData = docSnap.data();

            const fields = {
                profileName: userData.name,
                profileSport: userData.sport,
                profileYear: userData.year,
                profileMajor: userData.major
            };

            setProfileAvatar(userData.photoURL);

            Object.entries(fields).forEach(([id, value]) => {
                const element = document.getElementById(id);
                if (element) {
                    element.textContent = capitalizeWords(value || "N/A");
                }
            });
        } else {
            console.log("No profile document found for this user.");
        }

        // Restore the saved availability preference.
        const savedPreference =
            docSnap.exists() && docSnap.data().openToStudyBuddies === true;

        previousPreference = savedPreference;

        if (studyBuddyToggle) {
            studyBuddyToggle.checked = savedPreference;
            studyBuddyToggle.disabled = false;
        }

        updateStudyBuddyStatus(savedPreference);

        // Load every tab's data up front so each tab is ready when clicked.
        await Promise.all([
            loadAvailableStudents(user.uid),
            loadIncomingStudyRequests(user.uid),
            loadGroupInvites(user.uid),
            loadStudyBuddies(user.uid),
            loadOutgoingStudyRequests(user.uid),
            loadStudyGroups(user.uid)
        ]);

        // Live list of this student's tutoring requests and responses.
        watchTutoringRequests(user.uid);

        // Keep the request lists in sync when something changes.
        watchStudyBuddyRequests(user.uid);
    } catch (error) {
        console.error("Error loading profile:", error);

        if (studyBuddyStatus) {
            studyBuddyStatus.textContent =
                "Could not load your profile. Please refresh the page.";
        }
    }
});


/* =========================================================
   Chat
   ========================================================= */

const chatModal = document.getElementById("chatModal");
const chatMessages = document.getElementById("chatMessages");
const chatForm = document.getElementById("chatForm");
const chatInput = document.getElementById("chatMessageInput");
const chatError = document.getElementById("chatError");
const chatPartnerName = document.getElementById("chatPartnerName");
const sendChatMessage = document.getElementById("sendChatMessage");
const closeChatButton = document.getElementById("closeChat");
const chatSubtitle = document.getElementById("chatSubtitle");

let activeChatId = null;
let activePartnerId = null;
let activePartnerDisplayName = "";
let activeGroupId = null;      // set when the open chat is a study group chat
let unsubscribeMessages = null;

const DIRECT_CHAT_SUBTITLE = "Chat with your study partner";

// Generate the same chat ID for both students.
function getChatId(uid1, uid2) {
    return [uid1, uid2].sort().join("_");
}

// Create the conversation if it does not exist.
async function ensureChat(partnerId, partnerName) {
    const user = auth.currentUser;

    if (!user) {
        throw new Error("Please sign in to chat.");
    }

    const chatId = getChatId(user.uid, partnerId);
    const chatRef = doc(db, "chats", chatId);
    const chatSnapshot = await getDoc(chatRef);

    if (!chatSnapshot.exists()) {
        const currentUserSnapshot = await getDoc(doc(db, "users", user.uid));

        const currentUserData = currentUserSnapshot.exists()
            ? currentUserSnapshot.data()
            : {};

        await setDoc(chatRef, {
            participants: [user.uid, partnerId].sort(),
            participantNames: {
                [user.uid]:
                    currentUserData.name || user.displayName || "Student",
                [partnerId]: partnerName || "Student"
            },
            createdAt: serverTimestamp()
        });
    }

    return chatId;
}

// Draw the messages (shared by one-on-one chats and group chats).
function renderChatMessages(snapshot, user) {
    chatMessages.replaceChildren();

    if (snapshot.empty) {
        const emptyMessage = document.createElement("p");
        emptyMessage.textContent = activeGroupId
            ? "No messages yet. Say hello to your study group!"
            : "No messages yet. Say hello to your study buddy!";
        chatMessages.appendChild(emptyMessage);
        return;
    }

    snapshot.forEach((messageDoc) => {
        const message = messageDoc.data();
        const isMine = message.senderId === user.uid;

        const bubble = document.createElement("div");
        bubble.className = "chat-message " + (isMine ? "sent" : "received");

        const sender = document.createElement("div");
        sender.className = "chat-sender";
        sender.textContent = isMine
            ? "You"
            : capitalizeWords(
                  message.senderName || activePartnerDisplayName || "Student"
              );

        const body = document.createElement("p");
        body.textContent = message.text || "";

        bubble.append(sender, body);

        if (message.createdAt?.toDate) {
            const time = document.createElement("div");
            time.className = "chat-time";
            time.textContent = message.createdAt
                .toDate()
                .toLocaleString([], {
                    hour: "numeric",
                    minute: "2-digit"
                });
            bubble.appendChild(time);
        }

        chatMessages.appendChild(bubble);
    });

    chatMessages.scrollTop = chatMessages.scrollHeight;
}

// Listen to a messages collection and keep the chat window up to date.
function listenToMessages(messagesCollection, chatId, user) {
    // Stop listening to the previous conversation.
    if (unsubscribeMessages) {
        unsubscribeMessages();
    }

    unsubscribeMessages = onSnapshot(
        query(messagesCollection, orderBy("createdAt", "asc")),
        (snapshot) => {
            if (activeChatId !== chatId) return;
            renderChatMessages(snapshot, user);
        },
        (error) => {
            console.error("Could not load chat:", error);
            chatError.textContent =
                "Could not load messages. Check your connection.";
        }
    );
}

// Open a one-on-one conversation and listen for messages.
async function openChat(partnerId, partnerName) {
    const user = auth.currentUser;

    if (!user || !partnerId || partnerId === user.uid) {
        return;
    }

    try {
        chatError.textContent = "";
        chatMessages.replaceChildren();

        chatPartnerName.textContent = partnerName || "Study Buddy";
        if (chatSubtitle) chatSubtitle.textContent = DIRECT_CHAT_SUBTITLE;
        chatModal.hidden = false;

        activeGroupId = null;
        activePartnerId = partnerId;
        activePartnerDisplayName = partnerName || "Study Buddy";

        const chatId = await ensureChat(partnerId, activePartnerDisplayName);

        // Ignore an older request if the user switched conversations.
        if (activePartnerId !== partnerId) return;

        activeChatId = chatId;

        listenToMessages(
            collection(db, "chats", chatId, "messages"),
            chatId,
            user
        );

        chatInput.focus();
    } catch (error) {
        console.error("Could not open chat:", error);
        chatError.textContent = "Could not open this chat. Please try again.";
    }
}

// Open the chat for a study group. Only members can open it.
async function openGroupChat(group) {
    const user = auth.currentUser;

    if (!user || !group?.id) return;

    if (!(group.memberIds || []).includes(user.uid)) return;

    try {
        chatError.textContent = "";
        chatMessages.replaceChildren();

        chatPartnerName.textContent = group.name || "Study Group";
        if (chatSubtitle) chatSubtitle.textContent = "Loading members...";
        chatModal.hidden = false;

        const chatId = `group_${group.id}`;

        activeGroupId = group.id;
        activePartnerId = null;
        activePartnerDisplayName = "";
        activeChatId = chatId;

        listenToMessages(
            collection(db, "studyGroups", group.id, "messages"),
            chatId,
            user
        );

        chatInput.focus();

        // Show everyone who is in the group.
        const memberIds = group.memberIds || [];

        const names = await Promise.all(
            memberIds.map(async (id) => {
                try {
                    const snap = await getDoc(doc(db, "users", id));
                    return snap.exists() && snap.data().name
                        ? capitalizeWords(snap.data().name)
                        : "Student";
                } catch {
                    return "Student";
                }
            })
        );

        // Ignore this if the person switched to another chat meanwhile.
        if (activeGroupId !== group.id) return;

        if (chatSubtitle) {
            chatSubtitle.textContent =
                `${memberCountText(memberIds.length)}: ${names.join(", ")}`;
        }
    } catch (error) {
        console.error("Could not open group chat:", error);
        chatError.textContent = "Could not open this chat. Please try again.";
    }
}

// Send a message (to a study buddy or to the whole study group).
if (chatForm) {
    chatForm.addEventListener("submit", async (event) => {
        event.preventDefault();

        const user = auth.currentUser;
        const messageText = chatInput.value.trim();

        if (!user || !activeChatId || (!activePartnerId && !activeGroupId)) {
            chatError.textContent = "Open a conversation first.";
            return;
        }

        if (!messageText) return;

        sendChatMessage.disabled = true;
        chatError.textContent = "";

        try {
            const senderSnapshot = await getDoc(doc(db, "users", user.uid));

            const senderData = senderSnapshot.exists()
                ? senderSnapshot.data()
                : {};

            const messagesCollection = activeGroupId
                ? collection(db, "studyGroups", activeGroupId, "messages")
                : collection(db, "chats", activeChatId, "messages");

            await addDoc(messagesCollection, {
                senderId: user.uid,
                senderName: senderData.name || user.displayName || "Student",
                text: messageText,
                createdAt: serverTimestamp()
            });

            chatInput.value = "";
            chatInput.focus();
        } catch (error) {
            console.error("Could not send message:", error);
            chatError.textContent =
                "Message could not be sent. Please try again.";
        } finally {
            sendChatMessage.disabled = false;
        }
    });
}

// Close the chat without deleting the conversation.
function closeChat() {
    chatModal.hidden = true;

    if (unsubscribeMessages) {
        unsubscribeMessages();
        unsubscribeMessages = null;
    }

    activeChatId = null;
    activePartnerId = null;
    activeGroupId = null;
}

closeChatButton?.addEventListener("click", closeChat);

chatModal?.addEventListener("click", (event) => {
    if (event.target === chatModal) {
        closeChat();
    }
});


/* =========================================================
   Escape key closes the topmost popup
   ========================================================= */

document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;

    if (chatModal && !chatModal.hidden) {
        closeChat();
    } else if (inviteGroupModal && !inviteGroupModal.hidden) {
        closeInviteModal();
    } else if (createGroupModal && !createGroupModal.hidden) {
        closeCreateGroupModal();
    } else if (studyRequestModal && !studyRequestModal.hidden) {
        closeStudyRequestModal();
    }
});