"use strict";

document.addEventListener("DOMContentLoaded", () => {
    const isSettingsPage = window.location.pathname.startsWith("/settings");

    let currentUser = null;
    let currentAvatarUrl = null;
    let selectedImage = null;
    let zoom = 1;
    let panX = 0;
    let panY = 0;
    let isDragging = false;
    let lastPointerX = 0;
    let lastPointerY = 0;

    const avatarCache = new Map();
    const createdObjectUrls = new Set();

    function createObjectUrl(blob) {
        const url = URL.createObjectURL(blob);
        createdObjectUrls.add(url);
        return url;
    }

    function revokeObjectUrl(url) {
        if (!url || !createdObjectUrls.has(url)) {
            return;
        }

        URL.revokeObjectURL(url);
        createdObjectUrls.delete(url);
    }

    function getImageDimensions(image) {
        return {
            width: image.width || image.naturalWidth,
            height: image.height || image.naturalHeight
        };
    }

    function setAvatarElement(element, imageUrl, username = "") {
        if (!element) return;

        if (element instanceof HTMLImageElement) {
            if (imageUrl) {
                element.src = imageUrl;
                element.alt = `${username || "User"} profile picture`;
            } else {
                element.removeAttribute("src");
                element.alt = "";
            }

            return;
        }

        if (imageUrl) {
            const image = document.createElement("img");
            image.className = "durr-avatar-image";
            image.src = imageUrl;
            image.alt = `${username || "User"} profile picture`;

            element.replaceChildren(image);
        } else {
            const initial = username.trim().charAt(0).toUpperCase() || "?";
            element.textContent = initial;
        }
    }

    async function fetchAvatar(url) {
        try {
            const response = await fetch(url, {
                credentials: "same-origin",
                cache: "no-store"
            });

            if (!response.ok) {
                return null;
            }

            const blob = await response.blob();
            return createObjectUrl(blob);
        } catch (error) {
            console.warn("Could not load profile picture:", error);
            return null;
        }
    }

    async function loadCurrentUser() {
        try {
            const response = await fetch("/api/me", {
                credentials: "same-origin",
                headers: {
                    Accept: "application/json"
                }
            });

            if (!response.ok) {
                return;
            }

            const result = await response.json();

            if (!result.authenticated || !result.user) {
                return;
            }

            currentUser = result.user;

            const userAvatar = document.getElementById("userAvatar");
            setAvatarElement(userAvatar, null, currentUser.username);

            const avatarPath =
                `/api/profile/avatar/${encodeURIComponent(currentUser.id)}?v=${Date.now()}`;

            currentAvatarUrl = await fetchAvatar(avatarPath);

            if (currentAvatarUrl) {
                setAvatarElement(userAvatar, currentAvatarUrl, currentUser.username);
            }

            const settingsPreview = document.getElementById("durrAvatarPreview");

            if (settingsPreview) {
                setAvatarElement(
                    settingsPreview,
                    currentAvatarUrl,
                    currentUser.username
                );
            }

            updateRemoveButton();
        } catch (error) {
            console.error("Could not load the current account:", error);
        }
    }

    // -------------------------------------------------------
    // Settings interface
    // -------------------------------------------------------

    function createAvatarSettings() {
        if (!isSettingsPage) return;

        if (document.getElementById("durrAvatarSettings")) {
            return;
        }

        const mountPoint = document.querySelector(
            "[data-settings-content], .settings-content, .settings-main, main"
        );

        if (!mountPoint) {
            console.warn("Durr could not find the Settings page content area.");
            return;
        }

        const section = document.createElement("section");
        section.id = "durrAvatarSettings";
        section.className = "durr-avatar-settings";

        section.innerHTML = `
            <div class="durr-avatar-card">
                <div class="durr-avatar-card-heading">
                    <div>
                        <p class="durr-avatar-eyebrow">YOUR ACCOUNT</p>
                        <h2>Profile picture</h2>
                        <p class="durr-avatar-description">
                            Choose an image that represents you on Durr.
                        </p>
                    </div>
                </div>

                <div class="durr-avatar-card-content">
                    <div
                        class="durr-avatar-preview"
                        id="durrAvatarPreview"
                        aria-label="Current profile picture"
                    >?</div>

                    <div class="durr-avatar-controls">
                        <button
                            type="button"
                            class="durr-avatar-button durr-avatar-primary"
                            id="durrChooseAvatar"
                        >
                            Choose image
                        </button>

                        <button
                            type="button"
                            class="durr-avatar-button durr-avatar-secondary"
                            id="durrRemoveAvatar"
                            hidden
                        >
                            Remove picture
                        </button>

                        <p class="durr-avatar-hint">
                            JPG, PNG, and WebP. Maximum original file size: 8 MB.
                        </p>

                        <p
                            class="durr-avatar-status"
                            id="durrAvatarStatus"
                            role="status"
                            aria-live="polite"
                        ></p>
                    </div>
                </div>
            </div>

            <input
                type="file"
                id="durrAvatarFile"
                accept="image/jpeg,image/png,image/webp"
                hidden
            >

            <div
                class="durr-avatar-editor-overlay"
                id="durrAvatarEditor"
                hidden
                role="dialog"
                aria-modal="true"
                aria-labelledby="durrAvatarEditorTitle"
            >
                <div class="durr-avatar-editor">
                    <div class="durr-avatar-editor-heading">
                        <div>
                            <p class="durr-avatar-eyebrow">IMAGE EDITOR</p>
                            <h2 id="durrAvatarEditorTitle">Crop your picture</h2>
                        </div>

                        <button
                            type="button"
                            class="durr-avatar-close"
                            id="durrAvatarClose"
                            aria-label="Close editor"
                        >
                            &times;
                        </button>
                    </div>

                    <p class="durr-avatar-editor-description">
                        Drag the image to position it. Use the slider to zoom.
                    </p>

                    <div class="durr-avatar-crop-frame">
                        <canvas
                            id="durrAvatarCanvas"
                            width="320"
                            height="320"
                            aria-label="Profile picture crop preview"
                        ></canvas>
                    </div>

                    <div class="durr-avatar-zoom">
                        <label for="durrAvatarZoom">
                            <span>Zoom</span>
                            <span id="durrAvatarZoomValue">100%</span>
                        </label>

                        <input
                            type="range"
                            id="durrAvatarZoom"
                            min="1"
                            max="3"
                            step="0.01"
                            value="1"
                        >
                    </div>

                    <div class="durr-avatar-editor-actions">
                        <button
                            type="button"
                            class="durr-avatar-button durr-avatar-secondary"
                            id="durrAvatarCancel"
                        >
                            Cancel
                        </button>

                        <button
                            type="button"
                            class="durr-avatar-button durr-avatar-primary"
                            id="durrAvatarSave"
                        >
                            Save picture
                        </button>
                    </div>

                    <p
                        class="durr-avatar-status"
                        id="durrAvatarEditorStatus"
                        role="status"
                    ></p>
                </div>
            </div>
        `;

        mountPoint.insertBefore(section, mountPoint.firstChild);

        connectAvatarEditor();
    }

    function setStatus(message, type = "") {
        const status = document.getElementById("durrAvatarStatus");

        if (!status) return;

        status.textContent = message;
        status.classList.remove("success", "error");

        if (type) {
            status.classList.add(type);
        }
    }

    function setEditorStatus(message, type = "") {
        const status = document.getElementById("durrAvatarEditorStatus");

        if (!status) return;

        status.textContent = message;
        status.classList.remove("success", "error");

        if (type) {
            status.classList.add(type);
        }
    }

    function updateRemoveButton() {
        const button = document.getElementById("durrRemoveAvatar");

        if (button) {
            button.hidden = !currentAvatarUrl;
        }
    }

    // -------------------------------------------------------
    // Image loading and crop preview
    // -------------------------------------------------------

    async function loadSelectedImage(file) {
        if (typeof createImageBitmap === "function") {
            return createImageBitmap(file);
        }

        return new Promise((resolve, reject) => {
            const objectUrl = URL.createObjectURL(file);
            const image = new Image();

            image.onload = () => {
                image._durrObjectUrl = objectUrl;
                resolve(image);
            };

            image.onerror = () => {
                URL.revokeObjectURL(objectUrl);
                reject(new Error("That image could not be opened."));
            };

            image.src = objectUrl;
        });
    }

    function cleanupSelectedImage() {
        if (!selectedImage) return;

        if (typeof selectedImage.close === "function") {
            selectedImage.close();
        }

        if (selectedImage._durrObjectUrl) {
            URL.revokeObjectURL(selectedImage._durrObjectUrl);
        }

        selectedImage = null;
    }

    function clampPan() {
        if (!selectedImage) return;

        const { width, height } = getImageDimensions(selectedImage);
        const scale = 320 / Math.min(width, height) * zoom;

        const renderedWidth = width * scale;
        const renderedHeight = height * scale;

        const maximumX = Math.max(0, (renderedWidth - 320) / 2);
        const maximumY = Math.max(0, (renderedHeight - 320) / 2);

        panX = Math.max(-maximumX, Math.min(maximumX, panX));
        panY = Math.max(-maximumY, Math.min(maximumY, panY));
    }

    function renderCropPreview() {
        if (!selectedImage) return;

        const canvas = document.getElementById("durrAvatarCanvas");
        const zoomLabel = document.getElementById("durrAvatarZoomValue");

        if (!canvas) return;

        const context = canvas.getContext("2d");
        const { width, height } = getImageDimensions(selectedImage);

        if (!width || !height) return;

        clampPan();

        const scale = 320 / Math.min(width, height) * zoom;
        const renderedWidth = width * scale;
        const renderedHeight = height * scale;

        const x = (320 - renderedWidth) / 2 + panX;
        const y = (320 - renderedHeight) / 2 + panY;

        context.clearRect(0, 0, 320, 320);
        context.fillStyle = "#20212a";
        context.fillRect(0, 0, 320, 320);
        context.drawImage(
            selectedImage,
            x,
            y,
            renderedWidth,
            renderedHeight
        );

        if (zoomLabel) {
            zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
        }
    }

    function openEditor() {
        const editor = document.getElementById("durrAvatarEditor");

        if (!editor) return;

        editor.hidden = false;
        document.body.classList.add("durr-avatar-editor-open");

        setEditorStatus("");
        renderCropPreview();

        document.getElementById("durrAvatarZoom")?.focus();
    }

    function closeEditor() {
        const editor = document.getElementById("durrAvatarEditor");
        const fileInput = document.getElementById("durrAvatarFile");

        if (editor) {
            editor.hidden = true;
        }

        document.body.classList.remove("durr-avatar-editor-open");

        cleanupSelectedImage();

        if (fileInput) {
            fileInput.value = "";
        }

        zoom = 1;
        panX = 0;
        panY = 0;
    }

    function canvasToBlob(canvas, quality) {
        return new Promise((resolve, reject) => {
            canvas.toBlob((blob) => {
                if (!blob) {
                    reject(new Error("Durr could not create the cropped image."));
                    return;
                }

                resolve(blob);
            }, "image/jpeg", quality);
        });
    }

    async function createCroppedImage() {
        const { width, height } = getImageDimensions(selectedImage);

        if (!width || !height) {
            throw new Error("The selected image is not valid.");
        }

        const outputSize = 512;
        const output = document.createElement("canvas");

        output.width = outputSize;
        output.height = outputSize;

        const context = output.getContext("2d");

        const scale = outputSize / Math.min(width, height) * zoom;
        const renderedWidth = width * scale;
        const renderedHeight = height * scale;

        const outputPanX = panX * (outputSize / 320);
        const outputPanY = panY * (outputSize / 320);

        const x = (outputSize - renderedWidth) / 2 + outputPanX;
        const y = (outputSize - renderedHeight) / 2 + outputPanY;

        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, outputSize, outputSize);

        context.drawImage(
            selectedImage,
            x,
            y,
            renderedWidth,
            renderedHeight
        );

        const blob = await canvasToBlob(output, 0.86);

        if (blob.size > 512 * 1024) {
            throw new Error(
                "The cropped image is still too large. Try zooming in less or using a smaller image."
            );
        }

        return blob;
    }

    // -------------------------------------------------------
    // Save and remove
    // -------------------------------------------------------

    async function saveAvatar() {
        const saveButton = document.getElementById("durrAvatarSave");

        if (!selectedImage || !currentUser || !saveButton) {
            return;
        }

        saveButton.disabled = true;
        saveButton.textContent = "Saving...";
        setEditorStatus("");

        try {
            const croppedImage = await createCroppedImage();

            const response = await fetch("/api/profile/avatar", {
                method: "POST",
                credentials: "same-origin",
                headers: {
                    "Content-Type": "image/jpeg",
                    Accept: "application/json"
                },
                body: croppedImage
            });

            const result = await response.json().catch(() => ({}));

            if (!response.ok) {
                throw new Error(
                    result.error || `Upload failed (${response.status}).`
                );
            }

            const oldAvatarUrl = currentAvatarUrl;

            currentAvatarUrl = await fetchAvatar(
                `/api/profile/avatar/${encodeURIComponent(currentUser.id)}?v=${Date.now()}`
            );

            if (!currentAvatarUrl) {
                throw new Error(
                    "The picture was saved, but Durr couldn't load the new preview."
                );
            }

            revokeObjectUrl(oldAvatarUrl);

            setAvatarElement(
                document.getElementById("durrAvatarPreview"),
                currentAvatarUrl,
                currentUser.username
            );

            setAvatarElement(
                document.getElementById("userAvatar"),
                currentAvatarUrl,
                currentUser.username
            );

            avatarCache.clear();
            updateRemoveButton();

            setStatus("Your profile picture has been updated.", "success");
            closeEditor();
        } catch (error) {
            console.error("Avatar upload failed:", error);
            setEditorStatus(error.message || "Could not save your picture.", "error");
        } finally {
            saveButton.disabled = false;
            saveButton.textContent = "Save picture";
        }
    }

    async function removeAvatar() {
        const button = document.getElementById("durrRemoveAvatar");

        if (!button || !currentAvatarUrl) return;

        const confirmed = window.confirm(
            "Are you sure you want to remove your profile picture?"
        );

        if (!confirmed) return;

        button.disabled = true;
        button.textContent = "Removing...";

        try {
            const response = await fetch("/api/profile/avatar", {
                method: "DELETE",
                credentials: "same-origin",
                headers: {
                    Accept: "application/json"
                }
            });

            const result = await response.json().catch(() => ({}));

            if (!response.ok) {
                throw new Error(
                    result.error || `Removal failed (${response.status}).`
                );
            }

            revokeObjectUrl(currentAvatarUrl);
            currentAvatarUrl = null;

            setAvatarElement(
                document.getElementById("durrAvatarPreview"),
                null,
                currentUser?.username || ""
            );

            setAvatarElement(
                document.getElementById("userAvatar"),
                null,
                currentUser?.username || ""
            );

            avatarCache.clear();
            updateRemoveButton();

            setStatus("Your profile picture has been removed.", "success");
        } catch (error) {
            setStatus(error.message || "Could not remove your picture.", "error");
        } finally {
            button.disabled = false;
            button.textContent = "Remove picture";
        }
    }

    // -------------------------------------------------------
    // Connect all editor controls
    // -------------------------------------------------------

    function connectAvatarEditor() {
        const chooseButton = document.getElementById("durrChooseAvatar");
        const removeButton = document.getElementById("durrRemoveAvatar");
        const fileInput = document.getElementById("durrAvatarFile");
        const zoomSlider = document.getElementById("durrAvatarZoom");
        const canvas = document.getElementById("durrAvatarCanvas");

        chooseButton?.addEventListener("click", () => {
            fileInput?.click();
        });

        removeButton?.addEventListener("click", removeAvatar);

        fileInput?.addEventListener("change", async () => {
            const file = fileInput.files?.[0];

            if (!file) return;

            const allowedTypes = [
                "image/jpeg",
                "image/png",
                "image/webp"
            ];

            if (!allowedTypes.includes(file.type)) {
                setStatus("Choose a JPG, PNG, or WebP image.", "error");
                fileInput.value = "";
                return;
            }

            if (file.size > 8 * 1024 * 1024) {
                setStatus("The original image must be 8 MB or smaller.", "error");
                fileInput.value = "";
                return;
            }

            setStatus("Preparing your image...");

            try {
                cleanupSelectedImage();

                selectedImage = await loadSelectedImage(file);

                const dimensions = getImageDimensions(selectedImage);
                const totalPixels = dimensions.width * dimensions.height;

                if (
                    dimensions.width > 12000 ||
                    dimensions.height > 12000 ||
                    totalPixels > 50000000
                ) {
                    cleanupSelectedImage();

                    throw new Error(
                        "That image is too large to edit. Try a smaller image."
                    );
                }

                zoom = 1;
                panX = 0;
                panY = 0;

                if (zoomSlider) {
                    zoomSlider.value = "1";
                }

                setStatus("");
                openEditor();
            } catch (error) {
                cleanupSelectedImage();
                setStatus(error.message || "Could not open that image.", "error");
            }
        });

        zoomSlider?.addEventListener("input", () => {
            zoom = Number(zoomSlider.value) || 1;
            renderCropPreview();
        });

        canvas?.addEventListener("pointerdown", (event) => {
            if (!selectedImage) return;

            isDragging = true;
            lastPointerX = event.clientX;
            lastPointerY = event.clientY;

            canvas.setPointerCapture(event.pointerId);
            canvas.classList.add("dragging");
        });

        canvas?.addEventListener("pointermove", (event) => {
            if (!isDragging) return;

            const bounds = canvas.getBoundingClientRect();
            const factor = 320 / bounds.width;

            panX += (event.clientX - lastPointerX) * factor;
            panY += (event.clientY - lastPointerY) * factor;

            lastPointerX = event.clientX;
            lastPointerY = event.clientY;

            renderCropPreview();
        });

        function stopDragging() {
            isDragging = false;
            canvas?.classList.remove("dragging");
        }

        canvas?.addEventListener("pointerup", stopDragging);
        canvas?.addEventListener("pointercancel", stopDragging);
        canvas?.addEventListener("lostpointercapture", stopDragging);

        document.getElementById("durrAvatarSave")
            ?.addEventListener("click", saveAvatar);

        document.getElementById("durrAvatarCancel")
            ?.addEventListener("click", closeEditor);

        document.getElementById("durrAvatarClose")
            ?.addEventListener("click", closeEditor);

        document.getElementById("durrAvatarEditor")
            ?.addEventListener("click", (event) => {
                if (event.target.id === "durrAvatarEditor") {
                    closeEditor();
                }
            });

        document.addEventListener("keydown", (event) => {
            const editor = document.getElementById("durrAvatarEditor");

            if (event.key === "Escape" && editor && !editor.hidden) {
                closeEditor();
            }
        });
    }

    // -------------------------------------------------------
    // Chat message avatars
    // -------------------------------------------------------

    async function getMessageAvatar(username) {
        const normalized = username.toLowerCase();

        if (avatarCache.has(normalized)) {
            return avatarCache.get(normalized);
        }

        const request = fetchAvatar(
            `/api/profile/avatar/by-username/${encodeURIComponent(username)}`
        );

        avatarCache.set(normalized, request);

        return request;
    }

    async function updateMessageAvatar(messageElement) {
        if (!(messageElement instanceof HTMLElement)) return;

        const avatarElement = messageElement.querySelector(
            "[data-message-avatar], .message-avatar, .message-user-avatar"
        );

        const authorElement = messageElement.querySelector(
            "[data-message-author], .message-author, .message-username"
        );

        if (!avatarElement || !authorElement) return;

        const username = authorElement.textContent.trim();

        if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) {
            return;
        }

        if (messageElement.dataset.durrAvatarChecked === "true") {
            return;
        }

        messageElement.dataset.durrAvatarChecked = "true";

        const imageUrl = await getMessageAvatar(username);

        if (!imageUrl || !avatarElement.isConnected) {
            return;
        }

        setAvatarElement(avatarElement, imageUrl, username);
    }

    function observeChatMessages() {
        const messageList = document.getElementById("messageList");

        if (!messageList) return;

        function scanMessages(root) {
            if (
                root instanceof HTMLElement &&
                root.matches(".message-item")
            ) {
                updateMessageAvatar(root);
            }

            root.querySelectorAll?.(".message-item").forEach((message) => {
                updateMessageAvatar(message);
            });
        }

        scanMessages(messageList);

        const observer = new MutationObserver((mutations) => {
            for (const mutation of mutations) {
                mutation.addedNodes.forEach((node) => {
                    if (node instanceof HTMLElement) {
                        scanMessages(node);
                    }
                });
            }
        });

        observer.observe(messageList, {
            childList: true,
            subtree: true
        });
    }

    // Start everything.
    createAvatarSettings();
    loadCurrentUser();
    observeChatMessages();
});