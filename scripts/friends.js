"use strict";

document.addEventListener("DOMContentLoaded", () => {
    const friendsList = document.getElementById("friendsList");
    const incomingRequestsList = document.getElementById("incomingRequestsList");
    const outgoingRequestsList = document.getElementById("outgoingRequestsList");
    const dmPlaceholder = document.getElementById("dmPlaceholder");
    const dmWindow = document.getElementById("dmWindow");
    const dmHeaderAvatar = document.getElementById("dmHeaderAvatar");
    const dmHeaderName = document.getElementById("dmHeaderName");
    const dmMessages = document.getElementById("dmMessages");
    const dmForm = document.getElementById("dmForm");
    const dmInput = document.getElementById("dmInput");
    const dmSendButton = document.getElementById("dmSendButton");

    let currentUser = null;
    let activeFriendId = null;
    let friends = [];

    const socket = typeof window.io === "function" ? window.io() : null;

    if (!socket) {
        console.error("Socket.IO failed to load.");
        return;
    }

    async function loadCurrentUser() {
        try {
            const res = await fetch("/api/me", { credentials: "same-origin" });
            const data = await res.json();
            if (data.authenticated && data.user) {
                currentUser = data.user;
                loadAll();
            } else {
                window.location.replace("/");
            }
        } catch (err) {
            console.error("Auth error:", err);
        }
    }

    async function loadAll() {
        await Promise.all([loadFriends(), loadIncomingRequests(), loadOutgoingRequests()]);
    }

    async function loadFriends() {
        try {
            const res = await fetch("/api/friends/list", { credentials: "same-origin" });
            const data = await res.json();
            friends = data.friends || [];
            renderList(friendsList, friends, 'friend');
        } catch (err) {
            friendsList.innerHTML = `<li class="friends-empty">Couldn't load friends.</li>`;
        }
    }

    async function loadIncomingRequests() {
        try {
            const res = await fetch("/api/friends/requests", { credentials: "same-origin" });
            const data = await res.json();
            renderRequestList(incomingRequestsList, data.requests || [], 'incoming');
        } catch (err) {
            incomingRequestsList.innerHTML = `<li class="friends-empty">Couldn't load requests.</li>`;
        }
    }

    async function loadOutgoingRequests() {
        try {
            const res = await fetch("/api/friends/sent", { credentials: "same-origin" });
            const data = await res.json();
            renderRequestList(outgoingRequestsList, data.requests || [], 'outgoing');
        } catch (err) {
            outgoingRequestsList.innerHTML = `<li class="friends-empty">Couldn't load sent requests.</li>`;
        }
    }

    function renderList(container, items, type) {
        container.innerHTML = "";
        if (items.length === 0) {
            container.innerHTML = `<li class="friends-empty">${type === 'friend' ? 'No friends yet.' : 'No requests.'}</li>`;
            return;
        }
        items.forEach(item => {
            const li = document.createElement("li");
            li.className = "friend-item";
            li.dataset.friendId = item.id;

            const displayName = item.display_name || item.username;
            const initial = displayName.charAt(0).toUpperCase();

            li.innerHTML = `
                <div class="friend-avatar">
                    <img src="/api/profile/avatar/${item.id}?v=${Date.now()}" alt="" onerror="this.style.display='none'; this.parentElement.textContent='${initial}'">
                </div>
                <span class="friend-name">${escapeHTML(displayName)}</span>
            `;

            if (type === 'friend') {
                li.addEventListener("click", () => openDM(item));
            }
            container.appendChild(li);
        });
    }

    function renderRequestList(container, items, type) {
        container.innerHTML = "";
        if (items.length === 0) {
            container.innerHTML = `<li class="friends-empty">No requests.</li>`;
            return;
        }
        items.forEach(item => {
            const li = document.createElement("li");
            li.className = "friend-item request-item";
            li.dataset.friendId = item.id;

            const displayName = item.display_name || item.username;
            const initial = displayName.charAt(0).toUpperCase();

            let actions = '';
            if (type === 'incoming') {
                actions = `
                    <button class="request-btn accept" data-id="${item.id}">Accept</button>
                    <button class="request-btn reject" data-id="${item.id}">Reject</button>
                `;
            } else if (type === 'outgoing') {
                actions = `<button class="request-btn cancel" data-id="${item.id}">Cancel</button>`;
            }

            li.innerHTML = `
                <div class="friend-avatar">
                    <img src="/api/profile/avatar/${item.id}?v=${Date.now()}" alt="" onerror="this.style.display='none'; this.parentElement.textContent='${initial}'">
                </div>
                <span class="friend-name">${escapeHTML(displayName)}</span>
                <div class="request-actions">${actions}</div>
            `;

            li.querySelectorAll(".request-btn").forEach(btn => {
                btn.addEventListener("click", async (e) => {
                    e.stopPropagation();
                    const targetId = btn.dataset.id;
                    const action = btn.classList.contains("accept") ? "accept" : "reject";
                    const endpoint = action === "accept" ? `/api/friends/accept/${targetId}` : `/api/friends/reject/${targetId}`;
                    
                    btn.disabled = true;
                    btn.textContent = "...";
                    try {
                        const res = await fetch(endpoint, { method: "POST", credentials: "same-origin" });
                        if (res.ok) {
                            loadAll(); // Refresh all lists
                        } else {
                            const data = await res.json();
                            alert(data.message || "Failed.");
                            btn.disabled = false;
                            btn.textContent = action === "accept" ? "Accept" : (type === 'outgoing' ? "Cancel" : "Reject");
                        }
                    } catch (err) {
                        btn.disabled = false;
                        btn.textContent = action === "accept" ? "Accept" : (type === 'outgoing' ? "Cancel" : "Reject");
                    }
                });
            });

            container.appendChild(li);
        });
    }

    async function openDM(friend) {
        activeFriendId = friend.id;

        document.querySelectorAll(".friend-item").forEach(el => {
            el.classList.toggle("active", Number(el.dataset.friendId) === friend.id);
        });

        dmPlaceholder.classList.add("hidden");
        dmWindow.classList.remove("hidden");

        const displayName = friend.display_name || friend.username;
        dmHeaderName.textContent = displayName;
        dmHeaderAvatar.innerHTML = `<img src="/api/profile/avatar/${friend.id}?v=${Date.now()}" alt="" onerror="this.style.display='none'; this.parentElement.textContent='${displayName.charAt(0).toUpperCase()}'">`;
        dmInput.placeholder = `Message @${friend.username}...`;

        dmMessages.innerHTML = `<div class="friends-empty">Loading messages...</div>`;
        try {
            const res = await fetch(`/api/dm/history/${friend.id}`, { credentials: "same-origin" });
            const data = await res.json();
            renderMessages(data.messages || []);
        } catch (err) {
            dmMessages.innerHTML = `<div class="friends-empty">Couldn't load messages.</div>`;
        }
    }

    function renderMessages(messages) {
        dmMessages.innerHTML = "";
        messages.forEach(msg => {
            appendMessage(msg);
        });
        scrollToBottom();
    }

    function appendMessage(msg) {
        const isMine = msg.sender_id === currentUser.id;
        const div = document.createElement("div");
        div.className = `dm-message ${isMine ? "mine" : ""}`;

        const displayName = isMine
            ? (currentUser.display_name || currentUser.username)
            : "Friend";

        const initial = displayName.charAt(0).toUpperCase();

        div.innerHTML = `
            <div class="dm-message-avatar">
                <img src="/api/profile/avatar/${isMine ? currentUser.id : activeFriendId}?v=${Date.now()}" alt="" onerror="this.style.display='none'; this.parentElement.textContent='${initial}'">
            </div>
            <div class="dm-message-body">
                <span class="dm-message-author">${escapeHTML(displayName)}</span>
                <div class="dm-message-text">${escapeHTML(msg.content)}</div>
            </div>
        `;
        dmMessages.appendChild(div);
    }

    function scrollToBottom() {
        const content = document.getElementById("dmContent");
        if (content) content.scrollTop = content.scrollHeight;
    }

    dmForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const content = dmInput.value.trim();
        if (!content || !activeFriendId) return;

        dmSendButton.disabled = true;
        try {
            const res = await fetch("/api/dm/send", {
                method: "POST",
                credentials: "same-origin",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ recipientId: activeFriendId, content })
            });
            const data = await res.json();
            if (res.ok) {
                dmInput.value = "";
            } else {
                alert(data.message || "Failed to send.");
            }
        } catch (err) {
            console.error("Send error:", err);
        } finally {
            dmSendButton.disabled = false;
            dmInput.focus();
        }
    });

    socket.on("dm:sent", (msg) => {
        if (msg.recipientId === activeFriendId) {
            appendMessage(msg);
            scrollToBottom();
        }
    });

    socket.on("dm:receive", (msg) => {
        if (msg.senderId === activeFriendId) {
            appendMessage(msg);
            scrollToBottom();
        }
    });

    function escapeHTML(str) {
        return String(str || "").replace(/[&<>"']/g, c => ({
            "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
        }[c]));
    }

    if (window.lucide) window.lucide.createIcons();
    loadCurrentUser();
});