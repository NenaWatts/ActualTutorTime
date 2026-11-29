import {auth, db} from './firebase-config.js';

import {
    onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/12.1.0/firebase-auth.js';

import {
    doc,
    getDoc,
    setDoc
} from 'https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js';

const editProfileForm = document.getElementById('editProfileForm');
const editProfileMessage = document.getElementById('editProfileMessage');
const photoInput = document.getElementById('profilePhoto');
const photoPreview = document.getElementById('photoPreview');
const removePhotoButton = document.getElementById('removePhoto');

const PHOTO_SIZE = 256;                    // saved as a 256x256 square
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // reject originals over 10 MB

let currentUser = null;

// undefined = leave photo alone, "" = remove it, "data:image/..." = new photo
let newPhoto = undefined;

// Show the picture, or hide the preview if there is no photo.
function showPhoto(url) {
    if (!photoPreview) return;

    const hasPhoto = typeof url === 'string' && url.startsWith('data:image/');

    if (hasPhoto) {
        photoPreview.src = url;
    } else {
        photoPreview.removeAttribute('src');
    }

    photoPreview.hidden = !hasPhoto;
}

// Crop to a centered square, shrink, and return a small JPEG data URL.
function resizeImage(file) {
    return new Promise((resolve, reject) => {
        const objectUrl = URL.createObjectURL(file);
        const image = new Image();

        image.onload = () => {
            const side = Math.min(image.width, image.height);
            const sx = (image.width - side) / 2;
            const sy = (image.height - side) / 2;

            const canvas = document.createElement('canvas');
            canvas.width = PHOTO_SIZE;
            canvas.height = PHOTO_SIZE;

            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#fff';
            ctx.fillRect(0, 0, PHOTO_SIZE, PHOTO_SIZE);
            ctx.drawImage(image, sx, sy, side, side, 0, 0, PHOTO_SIZE, PHOTO_SIZE);

            URL.revokeObjectURL(objectUrl);
            resolve(canvas.toDataURL('image/jpeg', 0.8));
        };

        image.onerror = () => {
            URL.revokeObjectURL(objectUrl);
            reject(new Error('Could not read that image.'));
        };

        image.src = objectUrl;
    });
}

// Save the photo right away so students don't have to remember to hit Save.
async function savePhotoNow(value) {
    if (!currentUser) return false;

    try {
        await setDoc(
            doc(db, 'users', currentUser.uid),
            { photoURL: value },
            { merge: true }
        );
        newPhoto = undefined;   // already saved
        return true;
    } catch (error) {
        console.error('Could not save photo:', error);
        return false;           // newPhoto stays set; "Save Changes" retries
    }
}

// Handles a file from the picker, drag-and-drop, or paste.
async function handlePhotoFile(file) {
    if (!file) return;

    if (!file.type.startsWith('image/')) {
        editProfileMessage.textContent = 'Please choose an image file.';
        return;
    }

    if (file.size > MAX_UPLOAD_BYTES) {
        editProfileMessage.textContent = 'That image is too large (10 MB max).';
        return;
    }

    try {
        newPhoto = await resizeImage(file);
        showPhoto(newPhoto);
        editProfileMessage.textContent = 'Saving photo...';

        const saved = await savePhotoNow(newPhoto);

        editProfileMessage.textContent = saved
            ? 'Photo saved!'
            : 'Photo not saved yet. Click Save Changes to try again.';
    } catch (error) {
        console.error('Could not process image:', error);
        editProfileMessage.textContent =
            'Could not use that image. Try a JPG or PNG.';
    } finally {
        if (photoInput) photoInput.value = '';   // allow re-picking the same file
    }
}

photoInput?.addEventListener('change', () => {
    handlePhotoFile(photoInput.files[0]);
});

// Drag a picture onto the photo area.
const photoDrop = document.getElementById('photoDrop');

if (photoDrop) {
    ['dragenter', 'dragover'].forEach((type) => {
        photoDrop.addEventListener(type, (event) => {
            event.preventDefault();
            photoDrop.classList.add('dragging');
        });
    });

    ['dragleave', 'drop'].forEach((type) => {
        photoDrop.addEventListener(type, (event) => {
            event.preventDefault();
            photoDrop.classList.remove('dragging');
        });
    });

    photoDrop.addEventListener('drop', (event) => {
        handlePhotoFile(event.dataTransfer.files[0]);
    });

    // Enter or Space opens the file picker for keyboard users.
    photoDrop.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            photoInput?.click();
        }
    });
}

// Paste a copied image (Ctrl/Cmd+V) anywhere on the page.
document.addEventListener('paste', (event) => {
    const item = [...(event.clipboardData?.items || [])]
        .find((i) => i.type.startsWith('image/'));

    if (item) handlePhotoFile(item.getAsFile());
});

removePhotoButton?.addEventListener('click', async () => {
    newPhoto = '';
    showPhoto('');
    editProfileMessage.textContent = 'Removing photo...';

    const saved = await savePhotoNow('');

    editProfileMessage.textContent = saved
        ? 'Photo removed.'
        : 'Photo not removed yet. Click Save Changes to try again.';
});

// Check that the student is signed in and load their profile.
onAuthStateChanged(auth, async (user) => {
    if (!user) {
        window.location.href = 'student-login.html';
        return;
    }

    currentUser = user;

    try {
        const profileRef = doc(db, 'users', user.uid);
        const profileSnap = await getDoc(profileRef);

        if (profileSnap.exists()) {
            const profile = profileSnap.data();

            document.getElementById('name').value = profile.name || '';
            document.getElementById('sport').value = profile.sport || '';
            document.getElementById('year').value = profile.year || '';
            document.getElementById('major').value = profile.major || '';

            document.getElementById('studyBuddyChoice').value =
                profile.openToStudyBuddies === true ? 'yes' :
                profile.openToStudyBuddies === false ? 'no' : '';

            showPhoto(profile.photoURL);
        } else {
            editProfileMessage.textContent =
                'Profile not found. Please check your account.';
        }
    } catch (error) {
        console.error('Error loading profile:', error);
        editProfileMessage.textContent = 'Could not load your profile.';
    }
});

// Save changes when the student submits the form.
editProfileForm.addEventListener('submit', async (event) => {
    event.preventDefault();

    if (!currentUser) {
        editProfileMessage.textContent =
            'Please wait for your profile to load, or sign in again.';
        return;
    }

    const studyBuddyChoice =
        document.getElementById('studyBuddyChoice').value;

    try {
        editProfileMessage.textContent = 'Saving changes...';

        const profileRef = doc(db, 'users', currentUser.uid);

        const updates = {
            name: document.getElementById('name').value.trim(),
            sport: document.getElementById('sport').value.trim(),
            year: document.getElementById('year').value,
            major: document.getElementById('major').value.trim(),
            openToStudyBuddies: studyBuddyChoice === 'yes'
        };

        // Only touch the photo if the student changed or removed it.
        if (newPhoto !== undefined) {
            updates.photoURL = newPhoto;
        }

        await setDoc(profileRef, updates, { merge: true });

        editProfileMessage.textContent =
            'Profile updated successfully!';
        window.location.href = 'dashboard.html';

    } catch (error) {
        console.error('Error saving profile:', error);
        editProfileMessage.textContent =
            'Could not save your changes. Check the console for details.';
    }
});
