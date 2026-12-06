
"use strict";

document.addEventListener("DOMContentLoaded", () => {

    // ==========================================
    // CHAT ELEMENTS
    // ==========================================

    const messageForm = document.getElementById("messageForm");
    const messageInput = document.getElementById("messageInput");
    const messageList = document.getElementById("messageList");
    const chatContent = document.getElementById("chatContent");

    const sendButton = document.getElementById("sendMessageButton");
    const connectionStatus = document.querySelector(".header-status");
    const channelName = document.getElementById("currentChannelName");

    const channelButtons = document.querySelectorAll("[data-channel]");
    const composerContainer = document.querySelector(".chat-composer-container");

    let activeChannel = "main-chat";
    let currentUser = null;
    let isAdmin = false;
    let historyLoaded = false;
    let replyTarget = null;

    const pendingMessages = [];
    const renderedMessageIds = new Set();

    const MAX_MESSAGE_LENGTH = 2000;

    const durrSocket =
        typeof window.io === "function"
            ? window.io()
            : null;


    // ==========================================
    // PROFILE AVATAR ELEMENTS
    // ==========================================

    const userAvatar = document.getElementById("userAvatar");

    const avatarModal = document.getElementById("avatarModal");
    const avatarModalBackdrop = document.getElementById("avatarModalBackdrop");
    const avatarCloseButton = document.getElementById("avatarCloseButton");
    const avatarCancelButton = document.getElementById("avatarCancelButton");

    const avatarFileInput = document.getElementById("avatarFileInput");
    const avatarCropCanvas = document.getElementById("avatarCropCanvas");
    const avatarCropPlaceholder = document.getElementById("avatarCropPlaceholder");

    const avatarZoom = document.getElementById("avatarZoom");
    const avatarSaveButton = document.getElementById("avatarSaveButton");
    const avatarRemoveButton = document.getElementById("avatarRemoveButton");
    const avatarError = document.getElementById("avatarError");

    const cropContext = avatarCropCanvas
        ? avatarCropCanvas.getContext("2d")
        : null;

    let cropImage = null;
    let cropScale = 1;
    let cropX = 0;
    let cropY = 0;
    let cropBaseScale = 1;
    let pointerPosition = null;
    let avatarSaving = false;

    const AVATAR_SIZE = 256;
    const MAX_SOURCE_SIZE = 10 * 1024 * 1024;


    // ==========================================
    // ICONS
    // ==========================================

    function refreshIcons() {
        if (window.lucide) {
            window.lucide.createIcons();
        }
    }


    // ==========================================
    // PROFILE AVATAR DISPLAY
    // ==========================================

    function makeAvatarUrl(userId) {
        if (!userId) return null;
        return `/api/profile/avatar/${encodeURIComponent(userId)}`;
    }

    function setAvatarImage(element, url, fallback) {
        if (!element) return;

        element.replaceChildren();

        if (url) {
            const image = document.createElement("img");

            image.src = `${url}?v=${Date.now()}`;
            image.alt = "";
            image.draggable = false;

            image.addEventListener("error", () => {
                image.remove();
                element.textContent = fallback || "?";
            }, { once: true });

            element.appendChild(image);
        } else {
            element.textContent = fallback || "?";
        }
    }

    function updateOwnAvatar(url) {
        if (!currentUser || !userAvatar) return;

        currentUser.avatarUrl = url || null;

        setAvatarImage(
            userAvatar,
            url,
            currentUser.username.charAt(0).toUpperCase()
        );
    }


    // ==========================================
    // ACCOUNT AND ADMIN STATUS
    // ==========================================

   async function loadCurrentUser() {
    try {
        const response = await fetch("/api/me", {
            credentials: "same-origin",
            cache: "no-store",
            headers: {
                Accept: "application/json"
            }
        });

        const data = await response.json();

        // Only redirect when the server explicitly says
        // the current session is unauthenticated.
        if (data.authenticated === false || !data.user) {
            console.warn("[Durr Auth] No authenticated user found.");
            window.location.replace("/");
            return null;
        }

        // A server error should not automatically log someone out.
        if (!response.ok) {
            throw new Error(
                data.message || `Account request failed (${response.status}).`
            );
        }

        currentUser = data.user;
        isAdmin = Number(currentUser.id) === 1;

        if (isAdmin) {
            addAdminNavigationLink();
        }

        if (userAvatar) {
            setAvatarImage(
                userAvatar,
                makeAvatarUrl(currentUser.id),
                currentUser.username.charAt(0).toUpperCase()
            );
        }

        const usernameElement =
            document.getElementById("currentUsername");

        if (usernameElement) {
            usernameElement.textContent = currentUser.username;
        }

        return currentUser;

    } catch (error) {
        console.error("[Durr Auth] Account verification failed:", error);

        addSystemNotice(
            "Couldn't verify your account. Check your connection and refresh."
        );

        return null;
    }
}

    function addAdminNavigationLink() {
        const dropdown = document.getElementById("appDropdown");

        if (!dropdown || document.getElementById("adminPanelLink")) {
            return;
        }

        const divider = document.createElement("div");
        divider.className = "dropdown-divider";

        const link = document.createElement("a");
        link.href = "/admin/";
        link.id = "adminPanelLink";
        link.className = "app-dropdown-item";

        const icon = document.createElement("i");
        icon.setAttribute("data-lucide", "shield-check");

        const label = document.createElement("span");
        label.textContent = "Admin Panel";

        link.append(icon, label);
        dropdown.append(divider, link);

        refreshIcons();
    }

    const userReady = loadCurrentUser();


    // ==========================================
    // AVATAR CROP EDITOR
    // ==========================================

    function showAvatarError(message) {
        if (avatarError) {
            avatarError.textContent = message || "";
        }
    }

    function openAvatarModal() {
        if (!avatarModal) return;

        showAvatarError("");
        avatarModal.classList.remove("hidden");
        document.body.style.overflow = "hidden";

        refreshIcons();
    }

    function closeAvatarModal() {
        if (!avatarModal || avatarSaving) return;

        avatarModal.classList.add("hidden");
        document.body.style.overflow = "";

        if (avatarFileInput) {
            avatarFileInput.value = "";
        }

        cropImage = null;
        pointerPosition = null;

        if (avatarCropPlaceholder) {
            avatarCropPlaceholder.classList.remove("hidden");
        }

        if (avatarCropCanvas && cropContext) {
            cropContext.clearRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
        }

        if (avatarZoom) {
            avatarZoom.value = "1";
            avatarZoom.disabled = true;
        }

        if (avatarSaveButton) {
            avatarSaveButton.disabled = true;
        }

        showAvatarError("");
    }

    function drawCrop() {
        if (!cropContext || !cropImage) return;

        cropContext.clearRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);

        const width = cropImage.naturalWidth;
        const height = cropImage.naturalHeight;

        const drawnWidth = width * cropScale;
        const drawnHeight = height * cropScale;

        cropContext.save();

        cropContext.fillStyle = "#171820";
        cropContext.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);

        cropContext.beginPath();
        cropContext.rect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
        cropContext.clip();

        cropContext.drawImage(
            cropImage,
            cropX,
            cropY,
            drawnWidth,
            drawnHeight
        );

        cropContext.restore();
    }

    function constrainCropPosition() {
        if (!cropImage) return;

        const drawnWidth = cropImage.naturalWidth * cropScale;
        const drawnHeight = cropImage.naturalHeight * cropScale;

        cropX = Math.min(0, Math.max(AVATAR_SIZE - drawnWidth, cropX));
        cropY = Math.min(0, Math.max(AVATAR_SIZE - drawnHeight, cropY));
    }

    function setCropZoom(value) {
        if (!cropImage) return;

        const oldScale = cropScale;
        const nextScale = cropBaseScale * Number(value);

        const centerX = AVATAR_SIZE / 2;
        const centerY = AVATAR_SIZE / 2;

        const imageX = (centerX - cropX) / oldScale;
        const imageY = (centerY - cropY) / oldScale;

        cropScale = nextScale;

        cropX = centerX - imageX * cropScale;
        cropY = centerY - imageY * cropScale;

        constrainCropPosition();
        drawCrop();
    }

    function loadCropImage(file) {
        if (!file) return;

        showAvatarError("");

        const allowedTypes = [
            "image/png",
            "image/jpeg",
            "image/webp"
        ];

        if (!allowedTypes.includes(file.type)) {
            showAvatarError("Please choose a PNG, JPG, or WebP image.");
            return;
        }

        if (file.size > MAX_SOURCE_SIZE) {
            showAvatarError("That image is too large. Choose an image under 10 MB.");
            return;
        }

        const objectUrl = URL.createObjectURL(file);
        const image = new Image();

        image.onload = () => {
            URL.revokeObjectURL(objectUrl);

            if (!image.naturalWidth || !image.naturalHeight) {
                showAvatarError("Couldn't read that image.");
                return;
            }

            cropImage = image;

            cropBaseScale = AVATAR_SIZE / Math.min(
                image.naturalWidth,
                image.naturalHeight
            );

            cropScale = cropBaseScale;

            const drawnWidth = image.naturalWidth * cropScale;
            const drawnHeight = image.naturalHeight * cropScale;

            cropX = (AVATAR_SIZE - drawnWidth) / 2;
            cropY = (AVATAR_SIZE - drawnHeight) / 2;

            if (avatarZoom) {
                avatarZoom.value = "1";
                avatarZoom.disabled = false;
            }

            if (avatarSaveButton) {
                avatarSaveButton.disabled = false;
            }

            if (avatarCropPlaceholder) {
                avatarCropPlaceholder.classList.add("hidden");
            }

            drawCrop();
        };

        image.onerror = () => {
            URL.revokeObjectURL(objectUrl);
            showAvatarError("Couldn't open that image.");
        };

        image.src = objectUrl;
    }


    // ==========================================
    // AVATAR DRAGGING
    // ==========================================

    if (avatarCropCanvas) {

        avatarCropCanvas.addEventListener("pointerdown", (event) => {
            if (!cropImage) return;

            pointerPosition = {
                x: event.clientX,
                y: event.clientY
            };

            avatarCropCanvas.setPointerCapture(event.pointerId);
        });

        avatarCropCanvas.addEventListener("pointermove", (event) => {
            if (!pointerPosition || !cropImage) return;

            const bounds = avatarCropCanvas.getBoundingClientRect();

            const scaleX = AVATAR_SIZE / bounds.width;
            const scaleY = AVATAR_SIZE / bounds.height;

            cropX += (event.clientX - pointerPosition.x) * scaleX;
            cropY += (event.clientY - pointerPosition.y) * scaleY;

            pointerPosition = {
                x: event.clientX,
                y: event.clientY
            };

            constrainCropPosition();
            drawCrop();
        });

        function stopDragging() {
            pointerPosition = null;
        }

        avatarCropCanvas.addEventListener("pointerup", stopDragging);
        avatarCropCanvas.addEventListener("pointercancel", stopDragging);
        avatarCropCanvas.addEventListener("lostpointercapture", stopDragging);
    }

    if (avatarZoom) {
        avatarZoom.addEventListener("input", () => {
            setCropZoom(avatarZoom.value);
        });
    }

    if (userAvatar) {
        userAvatar.addEventListener("click", openAvatarModal);
    }

    if (avatarFileInput) {
        avatarFileInput.addEventListener("change", () => {
            loadCropImage(avatarFileInput.files?.[0]);
        });
    }

    if (avatarCropPlaceholder) {
        avatarCropPlaceholder.addEventListener("click", () => {
            avatarFileInput?.click();
        });

        avatarCropPlaceholder.style.pointerEvents = "auto";
        avatarCropPlaceholder.style.cursor = "pointer";
    }

    if (avatarCropCanvas) {
        avatarCropCanvas.addEventListener("dblclick", () => {
            avatarFileInput?.click();
        });
    }

    if (avatarCloseButton) {
        avatarCloseButton.addEventListener("click", closeAvatarModal);
    }

    if (avatarCancelButton) {
        avatarCancelButton.addEventListener("click", closeAvatarModal);
    }

    if (avatarModalBackdrop) {
        avatarModalBackdrop.addEventListener("click", closeAvatarModal);
    }


    // ==========================================
    // SAVE PROFILE PICTURE
    // ==========================================

    if (avatarSaveButton) {
        avatarSaveButton.addEventListener("click", async () => {

            if (!cropImage || avatarSaving) return;

            avatarSaving = true;
            avatarSaveButton.disabled = true;
            avatarSaveButton.textContent = "Saving...";

            showAvatarError("");

            try {
                const blob = await new Promise((resolve, reject) => {
                    avatarCropCanvas.toBlob(
                        (result) => {
                            if (result) resolve(result);
                            else reject(new Error("Couldn't process that image."));
                        },
                        "image/webp",
                        0.88
                    );
                });

                if (blob.size > 512 * 1024) {
                    throw new Error("The cropped image is too large. Try zooming or choosing another image.");
                }

                const response = await fetch("/api/profile/avatar", {
                    method: "PUT",
                    credentials: "same-origin",
                    headers: {
                        "Content-Type": "image/webp",
                        Accept: "application/json"
                    },
                    body: blob
                });

                const result = await response.json();

                if (!response.ok) {
                    throw new Error(
                        result.message || "Couldn't save your profile picture."
                    );
                }

                updateOwnAvatar(result.avatarUrl);
                closeAvatarModal();

            } catch (error) {
                console.error("Avatar upload failed:", error);
                showAvatarError(error.message);
            } finally {
                avatarSaving = false;

                if (avatarSaveButton) {
                    avatarSaveButton.disabled = !cropImage;
                    avatarSaveButton.textContent = "Save picture";
                }
            }
        });
    }


    // ==========================================
    // REMOVE PROFILE PICTURE
    // ==========================================

    if (avatarRemoveButton) {
        avatarRemoveButton.addEventListener("click", async () => {

            if (!currentUser || avatarSaving) return;

            const confirmed = window.confirm(
                "Remove your current profile picture?"
            );

            if (!confirmed) return;

            avatarSaving = true;
            avatarRemoveButton.disabled = true;

            try {
                const response = await fetch("/api/profile/avatar", {
                    method: "DELETE",
                    credentials: "same-origin",
                    headers: {
                        Accept: "application/json"
                    }
                });

                const result = await response.json();

                if (!response.ok) {
                    throw new Error(
                        result.message || "Couldn't remove your profile picture."
                    );
                }

                updateOwnAvatar(null);
                closeAvatarModal();

            } catch (error) {
                console.error("Avatar removal failed:", error);
                showAvatarError(error.message);
            } finally {
                avatarSaving = false;

                if (avatarRemoveButton) {
                    avatarRemoveButton.disabled = false;
                }
            }
        });
    }


    // ==========================================
    // CONNECTION STATUS
    // ==========================================

    function setConnectionStatus(status, message) {
        if (!connectionStatus) return;

        connectionStatus.classList.remove(
            "connected",
            "connecting",
            "disconnected"
        );

        connectionStatus.classList.add(status);

        const label = connectionStatus.querySelector("span:last-child");

        if (label) {
            label.textContent = message;
        }
    }


    // ==========================================
    // TIME FORMATTING
    // ==========================================

    function formatMessageTime(timestamp) {
        const date = timestamp ? new Date(timestamp) : new Date();

        if (Number.isNaN(date.getTime())) {
            return "Just now";
        }

        return date.toLocaleTimeString([], {
            hour: "numeric",
            minute: "2-digit"
        });
    }


    // ==========================================
    // SYSTEM NOTICES
    // ==========================================

    function addSystemNotice(message) {
        if (!messageList) return;

        const notice = document.createElement("div");
        notice.className = "chat-system-notice";
        notice.textContent = message;

        messageList.appendChild(notice);

        scrollToBottom();
    }


    // ==========================================
    // SCROLLING
    // ==========================================

    function scrollToBottom() {
        if (!chatContent) return;

        requestAnimationFrame(() => {
            chatContent.scrollTop = chatContent.scrollHeight;
        });
    }

    function scrollToMessage(id) {
        const target = messageList.querySelector(
            `[data-message-id="${Number(id)}"]`
        );

        if (!target) {
            addSystemNotice("That original message isn't currently loaded.");
            return;
        }

        target.scrollIntoView({
            behavior: "smooth",
            block: "center"
        });

        target.classList.add("message-highlight");

        setTimeout(() => {
            target.classList.remove("message-highlight");
        }, 1200);
    }


    // ==========================================
    // REPLY COMPOSER
    // ==========================================

    let replyPreview = document.getElementById("replyPreview");

    if (!replyPreview && composerContainer && messageForm) {
        replyPreview = document.createElement("div");
        replyPreview.id = "replyPreview";
        replyPreview.className = "reply-preview hidden";

        composerContainer.insertBefore(replyPreview, messageForm);
    }

    function clearReply() {
        replyTarget = null;

        if (replyPreview) {
            replyPreview.classList.add("hidden");
            replyPreview.replaceChildren();
        }

        if (messageInput) {
            messageInput.placeholder = `Message #${activeChannel}`;
        }
    }

    function setReplyTarget(message) {
        if (!message || !message.id) {
            addSystemNotice("This message cannot be replied to.");
            return;
        }

        replyTarget = {
            id: Number(message.id),
            author: message.author,
            text: message.text
        };

        if (!replyPreview) return;

        replyPreview.replaceChildren();

        const information = document.createElement("div");
        information.className = "reply-preview-information";

        const heading = document.createElement("span");
        heading.className = "reply-preview-heading";
        heading.textContent = `Replying to ${message.author}`;

        const content = document.createElement("span");
        content.className = "reply-preview-text";
        content.textContent = message.text;

        information.append(heading, content);

        const cancelButton = document.createElement("button");
        cancelButton.type = "button";
        cancelButton.className = "reply-cancel-button";
        cancelButton.setAttribute("aria-label", "Cancel reply");
        cancelButton.title = "Cancel reply";

        const cancelIcon = document.createElement("i");
        cancelIcon.setAttribute("data-lucide", "x");

        cancelButton.appendChild(cancelIcon);
        cancelButton.addEventListener("click", clearReply);

        replyPreview.append(information, cancelButton);
        replyPreview.classList.remove("hidden");

        if (messageInput) {
            messageInput.placeholder = `Reply to ${message.author}...`;
            messageInput.focus();
        }

        refreshIcons();
    }


    // ==========================================
    // COPY MESSAGE
    // ==========================================

    async function copyMessage(text) {
        try {
            if (navigator.clipboard && window.isSecureContext) {
                await navigator.clipboard.writeText(text);
            } else {
                const temporaryInput = document.createElement("textarea");

                temporaryInput.value = text;
                temporaryInput.style.position = "fixed";
                temporaryInput.style.opacity = "0";

                document.body.appendChild(temporaryInput);
                temporaryInput.select();

                const copied = document.execCommand("copy");

                temporaryInput.remove();

                if (!copied) {
                    throw new Error("Clipboard unavailable.");
                }
            }

            addSystemNotice("Message copied to clipboard.");

        } catch (error) {
            console.error("Copy failed:", error);
            addSystemNotice("Couldn't copy that message.");
        }
    }


    // ==========================================
    // ADMIN MESSAGE DELETION
    // ==========================================

    async function deleteMessage(id, button) {
        if (!isAdmin) return;

        const confirmed = window.confirm(
            "Are you sure you want to delete this message?"
        );

        if (!confirmed) return;

        button.disabled = true;

        try {
            const response = await fetch(
                `/api/admin/messages/${encodeURIComponent(id)}`,
                {
                    method: "DELETE",
                    credentials: "same-origin",
                    headers: {
                        Accept: "application/json"
                    }
                }
            );

            const result = await response.json();

            if (!response.ok) {
                throw new Error(
                    result.message || "Couldn't delete this message."
                );
            }

            removeMessage(id);
            addSystemNotice("Message deleted.");

        } catch (error) {
            console.error("Message deletion failed:", error);

            addSystemNotice(error.message);
            button.disabled = false;
        }
    }


    // ==========================================
    // MESSAGE ACTION BUTTON
    // ==========================================

    function createActionButton(iconName, label, callback, extraClass = "") {
        const button = document.createElement("button");

        button.type = "button";
        button.className = `message-action-button ${extraClass}`.trim();
        button.setAttribute("aria-label", label);
        button.title = label;

        const icon = document.createElement("i");
        icon.setAttribute("data-lucide", iconName);

        button.appendChild(icon);

        button.addEventListener("click", (event) => {
            event.stopPropagation();
            callback(button);
        });

        return button;
    }


    // ==========================================
    // RENDER MESSAGE
    // ==========================================

    function renderMessage(data) {
        if (!messageList || !data) return;

        const text =
            typeof data.text === "string"
                ? data.text
                : "";

        if (!text.trim()) return;

        const author =
            typeof data.author === "string"
                ? data.author
                : "Unknown";

        const messageId = String(data.id ?? "");

        if (messageId && renderedMessageIds.has(messageId)) {
            return;
        }

        if (messageId) {
            renderedMessageIds.add(messageId);
        }

        const timestamp = data.sentAt || new Date().toISOString();

        const welcome = document.querySelector(".chat-welcome");

        if (welcome) {
            welcome.remove();
        }

        const message = document.createElement("article");
        message.className = "message-item";

        if (messageId) {
            message.dataset.messageId = messageId;
        }

        // Actions toolbar.
        const actions = document.createElement("div");
        actions.className = "message-actions";

        const replyButton = createActionButton(
            "reply",
            "Reply",
            () => setReplyTarget(data)
        );

        const copyButton = createActionButton(
            "copy",
            "Copy message",
            () => copyMessage(text)
        );

        actions.append(replyButton, copyButton);

        if (isAdmin) {
            const deleteButton = createActionButton(
                "trash-2",
                "Delete message",
                (button) => deleteMessage(data.id, button),
                "delete-message-button"
            );

            actions.appendChild(deleteButton);
        }

        // Avatar.
        const avatar = document.createElement("div");
        avatar.className = "message-avatar";

        setAvatarImage(
            avatar,
            data.avatarUrl || null,
            author.charAt(0).toUpperCase() || "?"
        );

        // Message body.
        const body = document.createElement("div");
        body.className = "message-body";

        // Original message reference when this is a reply.
        if (data.replyTo) {
            const reference = document.createElement("button");

            reference.type = "button";
            reference.className = "message-reply-reference";

            const arrow = document.createElement("i");
            arrow.setAttribute("data-lucide", "corner-up-right");

            const referenceText = document.createElement("span");
            referenceText.textContent =
                `${data.replyTo.author}: ${data.replyTo.text}`;

            reference.append(arrow, referenceText);

            if (data.replyTo.id) {
                reference.addEventListener("click", () => {
                    scrollToMessage(data.replyTo.id);
                });
            } else {
                reference.disabled = true;
            }

            body.appendChild(reference);
        }

        // Metadata.
        const metadata = document.createElement("div");
        metadata.className = "message-meta";

        const authorElement = document.createElement("span");
        authorElement.className = "message-author";
        authorElement.textContent = author;

        const timeElement = document.createElement("time");
        timeElement.className = "message-time";
        timeElement.textContent = formatMessageTime(timestamp);
        timeElement.dateTime = timestamp;

        metadata.append(authorElement, timeElement);

        // Message text.
        const textElement = document.createElement("p");
        textElement.className = "message-text";
        textElement.textContent = text;

        body.append(metadata, textElement);
        message.append(actions, avatar, body);

        // Insert in chronological order.
        const existingMessages = [
            ...messageList.querySelectorAll(".message-item[data-message-id]")
        ];

        const nextMessage = existingMessages.find((element) => {
            return Number(element.dataset.messageId) > Number(messageId);
        });

        if (nextMessage) {
            messageList.insertBefore(message, nextMessage);
        } else {
            messageList.appendChild(message);
        }

        refreshIcons();
        scrollToBottom();
    }


    // ==========================================
    // MESSAGE REMOVAL
    // ==========================================

    function removeMessage(messageId) {
        const targetId = String(messageId);

        const message = [
            ...messageList.querySelectorAll(".message-item[data-message-id]")
        ].find(element => element.dataset.messageId === targetId);

        if (message) {
            message.remove();
        }

        renderedMessageIds.delete(targetId);

        if (replyTarget && String(replyTarget.id) === targetId) {
            clearReply();
            addSystemNotice("Your reply was cancelled because the original message was deleted.");
        }
    }


    // ==========================================
    // MESSAGE HISTORY
    // ==========================================

    function loadMessageHistory(messages) {
        if (!Array.isArray(messages)) return;

        messages.forEach(renderMessage);

        pendingMessages
            .sort((a, b) => Number(a.id) - Number(b.id))
            .forEach(renderMessage);

        pendingMessages.length = 0;
        historyLoaded = true;
    }


    // ==========================================
    // CHANNEL HANDLING
    // ==========================================

    function selectChannel(channel) {
        if (channel !== "main-chat") {
            addSystemNotice(
                "Only #main-chat is connected right now."
            );

            return;
        }

        activeChannel = channel;

        channelButtons.forEach((button) => {
            button.classList.toggle(
                "selected",
                button.dataset.channel === channel
            );
        });

        if (channelName) {
            channelName.textContent = channel;
        }

        clearReply();

        if (messageInput) {
            messageInput.placeholder = `Message #${channel}`;
            messageInput.focus();
        }
    }

    channelButtons.forEach(button => {
        button.addEventListener("click", () => {
            selectChannel(button.dataset.channel);
        });
    });


    // ==========================================
    // SEND MESSAGE
    // ==========================================

    function sendChatMessage(message) {
        const text = String(message || "").trim();

        if (!text) return false;

        if (text.length > MAX_MESSAGE_LENGTH) {
            addSystemNotice(
                "Messages cannot exceed 2,000 characters."
            );

            return false;
        }

        if (activeChannel !== "main-chat") {
            addSystemNotice("This channel isn't available yet.");
            return false;
        }

        if (!durrSocket || !durrSocket.connected) {
            addSystemNotice(
                "You're disconnected. Your message wasn't sent."
            );

            return false;
        }

        const replyTo = replyTarget ? replyTarget.id : null;

        if (sendButton) {
            sendButton.disabled = true;
        }

        durrSocket.emit(
            "chat:send",
            {
                text,
                replyTo
            },
            (result) => {

                if (!result || !result.ok) {
                    addSystemNotice(
                        result?.message || "Couldn't send your message."
                    );

                    if (sendButton && messageInput) {
                        sendButton.disabled = !messageInput.value.trim();
                    }

                    return;
                }

                if (messageInput) {
                    messageInput.value = "";
                    messageInput.focus();
                }

                if (sendButton) {
                    sendButton.disabled = true;
                }

                clearReply();
            }
        );

        return true;
    }


    // ==========================================
    // MESSAGE FORM
    // ==========================================

    if (messageForm && messageInput) {
        messageForm.addEventListener("submit", (event) => {
            event.preventDefault();

            if (!messageInput.value.trim()) return;

            sendChatMessage(messageInput.value);
        });

        messageInput.addEventListener("input", () => {
            if (sendButton) {
                sendButton.disabled =
                    !messageInput.value.trim() ||
                    !durrSocket ||
                    !durrSocket.connected;
            }
        });
    }


    // ==========================================
    // SOCKET EVENTS
    // ==========================================

    if (!durrSocket) {
        setConnectionStatus("disconnected", "Unavailable");

        addSystemNotice(
            "Socket.IO couldn't load. Refresh the page and try again."
        );

        return;
    }

    durrSocket.on("connect", () => {
        historyLoaded = false;

        setConnectionStatus("connected", "Connected");

        if (sendButton && messageInput) {
            sendButton.disabled = !messageInput.value.trim();
        }
    });

    durrSocket.on("disconnect", () => {
        setConnectionStatus("disconnected", "Disconnected");

        if (sendButton) {
            sendButton.disabled = true;
        }
    });

    durrSocket.on("connect_error", (error) => {
        console.error("Durr Socket.IO error:", error);

        setConnectionStatus("disconnected", "Connection error");
    });

    durrSocket.on("chat:history", (messages) => {
        userReady.then(() => {
            loadMessageHistory(messages);
        });
    });

    durrSocket.on("chat:history:error", (error) => {
        addSystemNotice(
            error.message || "Couldn't load message history."
        );

        historyLoaded = true;
    });

    durrSocket.on("chat:message", (message) => {
        if (!historyLoaded) {
            pendingMessages.push(message);
            return;
        }

        renderMessage(message);
    });

    durrSocket.on("chat:message-deleted", (data) => {
        if (data && data.id !== undefined) {
            removeMessage(data.id);
        }
    });


    // ==========================================
    // INITIALIZE
    // ==========================================

    refreshIcons();

    if (sendButton) {
        sendButton.disabled = true;
    }
});
