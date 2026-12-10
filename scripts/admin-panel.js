"use strict";

document.addEventListener("DOMContentLoaded", () => {
    const modal = document.getElementById("adminModal");
    if (!modal) return;

    const backdrop = document.getElementById("adminModalBackdrop");
    const closeBtn = document.getElementById("adminModalClose");
    const messageList = document.getElementById("adminModalMessageList");
    const memberList = document.getElementById("adminModalMemberList");
    const notice = document.getElementById("adminModalNotice");
    const usersStat = document.getElementById("adminModalUsers");
    const messagesStat = document.getElementById("adminModalMessages");
    const tabs = document.querySelectorAll("[data-admin-tab]");

    let currentRole = null;
    let memberSearchTimer = null;

    // Create a dedicated socket for the admin modal
    const adminSocket = typeof window.io === "function" ? window.io() : null;

    function openModal() {
        if (!modal) return;
        modal.removeAttribute("hidden");
        document.body.style.overflow = "hidden";
    }

    function closeModal() {
        if (!modal) return;
        modal.setAttribute("hidden", "");
        document.body.style.overflow = "";
    }

    // Close button
    if (closeBtn) {
        closeBtn.addEventListener("click", closeModal);
    }

    // Backdrop click
    if (backdrop) {
        backdrop.addEventListener("click", closeModal);
    }

    // Escape key
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && !modal.hasAttribute("hidden")) {
            closeModal();
        }
    });

    // Tabs
    tabs.forEach(tab => {
        tab.addEventListener("click", () => {
            tabs.forEach(t => t.classList.remove("active"));
            tab.classList.add("active");
            const target = tab.dataset.adminTab;
            if (target === "messages") {
                messageList.hidden = false;
                memberList.hidden = true;
            } else {
                messageList.hidden = true;
                memberList.hidden = false;
            }
        });
    });

    // Check staff status and open modal if authorized
    fetch("/api/staff/status", { credentials: "same-origin" })
        .then(res => res.json())
        .then(data => {
            if (data.role === "admin" || data.role === "mod") {
                currentRole = data.role;
                // Add trigger button to chat header if it doesn't exist
                addAdminTriggerButton();
                loadOverview();
                setupSocketListeners();
            }
        })
        .catch(err => console.error("Failed to load staff status:", err));

    function addAdminTriggerButton() {
        // Check if button already exists
        if (document.getElementById("adminTriggerButton")) return;

        const headerActions = document.querySelector(".chat-header-actions");
        if (!headerActions) return;

        const triggerBtn = document.createElement("button");
        triggerBtn.className = "admin-trigger-button";
        triggerBtn.id = "adminTriggerButton";
        triggerBtn.type = "button";
        triggerBtn.title = "Open admin panel";
        triggerBtn.setAttribute("aria-label", "Open admin panel");
        triggerBtn.innerHTML = '<i data-lucide="shield-check"></i>';

        triggerBtn.addEventListener("click", openModal);

        headerActions.appendChild(triggerBtn);

        if (window.lucide) window.lucide.createIcons();
    }

    function showNotice(msg, type = "error") {
        if (!notice) return;
        notice.textContent = msg;
        notice.className = `admin-modal-notice ${type}`;
        setTimeout(() => { if (notice.textContent === msg) notice.textContent = ""; }, 4000);
    }

    function loadOverview(searchQuery = "") {
        const url = searchQuery
            ? `/api/staff/overview?q=${encodeURIComponent(searchQuery)}`
            : "/api/staff/overview";

        fetch(url, { credentials: "same-origin" })
            .then(res => res.json())
            .then(data => {
                if (usersStat) usersStat.textContent = data.users ? data.users.length : "—";
                if (messagesStat) messagesStat.textContent = data.messages ? data.messages.length : "—";
                renderMessages(data.messages || []);
                renderMembers(data.users || []);
            })
            .catch(err => {
                console.error("Failed to load overview:", err);
                showNotice("Couldn't load moderation data.");
            });
    }

    function renderMessages(messages) {
        if (!messageList) return;
        messageList.innerHTML = "";
        if (messages.length === 0) {
            messageList.innerHTML = `<li class="admin-modal-empty">No recent messages.</li>`;
            return;
        }
        messages.forEach(msg => {
            const li = document.createElement("li");
            li.className = "admin-modal-message-item";
            li.innerHTML = `
                <div class="admin-modal-message-content">
                    <strong>${escapeHTML(msg.author)}</strong>
                    <p>${escapeHTML(msg.content)}</p>
                </div>
                <button class="admin-modal-action-btn delete" data-msg-id="${msg.id}" title="Delete message">
                    <i data-lucide="trash-2"></i>
                </button>
            `;
            messageList.appendChild(li);
        });
        if (window.lucide) window.lucide.createIcons();

        messageList.querySelectorAll("[data-msg-id]").forEach(btn => {
            btn.addEventListener("click", async () => {
                if (!confirm("Delete this message?")) return;
                const id = btn.dataset.msgId;
                try {
                    const res = await fetch(`/api/staff/messages/${id}`, { method: "DELETE", credentials: "same-origin" });
                    const data = await res.json();
                    if (res.ok) {
                        btn.closest("li").remove();
                        showNotice("Message deleted.", "success");
                    } else {
                        showNotice(data.message || "Failed to delete.");
                    }
                } catch (err) {
                    showNotice("Network error.");
                }
            });
        });
    }

    function renderMembers(users) {
        if (!memberList) return;
        memberList.innerHTML = "";

        // Insert the search bar at the top of the members list
        const searchLi = document.createElement("li");
        searchLi.className = "admin-modal-member-search";
        searchLi.innerHTML = `
            <input
                type="search"
                id="adminMemberSearch"
                placeholder="Search members..."
                autocomplete="off"
            >
            <button type="button" id="adminMemberSearchClear" aria-label="Clear search" title="Clear search">
                <i data-lucide="x"></i>
            </button>
        `;
        memberList.appendChild(searchLi);

        // Attach search handlers
        const searchInput = document.getElementById("adminMemberSearch");
        const clearBtn = document.getElementById("adminMemberSearchClear");

        if (searchInput) {
            searchInput.addEventListener("input", () => {
                clearTimeout(memberSearchTimer);
                memberSearchTimer = setTimeout(() => {
                    loadOverview(searchInput.value.trim());
                }, 250);
            });
        }

        if (clearBtn) {
            clearBtn.addEventListener("click", () => {
                if (searchInput) {
                    searchInput.value = "";
                    searchInput.focus();
                    loadOverview("");
                }
            });
        }

        if (window.lucide) window.lucide.createIcons();

        // Filter out owner (id 1) from the list
        const filtered = users.filter(u => u.id !== 1);

        if (filtered.length === 0) {
            const empty = document.createElement("li");
            empty.className = "admin-modal-empty";
            empty.textContent = users.length === 0
                ? "No members found."
                : "No members match that search.";
            memberList.appendChild(empty);
            return;
        }

        filtered.forEach(user => {
            const li = document.createElement("li");
            li.className = "admin-modal-member-item";
            let actions = "";
            if (currentRole === "admin") {
                actions = `
                    <button class="admin-modal-action-btn kick" data-uid="${user.id}" data-act="kick" title="Kick">Kick</button>
                    ${user.is_banned
                        ? `<button class="admin-modal-action-btn unban" data-uid="${user.id}" data-act="unban" title="Unban">Unban</button>`
                        : `<button class="admin-modal-action-btn ban" data-uid="${user.id}" data-act="ban" title="Ban">Ban</button>`}
                    ${user.is_mod
                        ? `<button class="admin-modal-action-btn unmod" data-uid="${user.id}" data-act="unmod" title="Remove mod">Unmod</button>`
                        : `<button class="admin-modal-action-btn mod" data-uid="${user.id}" data-act="mod" title="Make mod">Mod</button>`}
                `;
            } else if (currentRole === "mod") {
                if (!user.is_mod && !user.is_banned) {
                    actions = `<button class="admin-modal-action-btn kick" data-uid="${user.id}" data-act="kick" title="Kick">Kick</button>`;
                }
            }
            const displayName = user.display_name || user.username;
            li.innerHTML = `
                <div class="admin-modal-member-info">
                    <strong>${escapeHTML(displayName)}</strong>
                    <span class="admin-modal-member-username">@${escapeHTML(user.username)}</span>
                    <div class="admin-modal-badges">
                        ${user.is_mod ? '<span class="badge mod">Mod</span>' : ''}
                        ${user.is_banned ? '<span class="badge banned">Banned</span>' : ''}
                    </div>
                </div>
                <div class="admin-modal-member-actions">${actions}</div>
            `;
            memberList.appendChild(li);
        });

        memberList.querySelectorAll("[data-uid]").forEach(btn => {
            btn.addEventListener("click", async () => {
                const uid = btn.dataset.uid;
                const act = btn.dataset.act;
                if (!confirm(`${act} this user?`)) return;
                try {
                    const res = await fetch(`/api/staff/users/${uid}/${act}`, { method: "POST", credentials: "same-origin" });
                    const data = await res.json();
                    if (res.ok) {
                        showNotice(data.message || "Action successful.", "success");
                        if (act === "mod" || act === "unmod") {
                            window.location.reload();
                        } else {
                            // Preserve the current search query when refreshing
                            const searchInput = document.getElementById("adminMemberSearch");
                            loadOverview(searchInput ? searchInput.value.trim() : "");
                        }
                    } else {
                        showNotice(data.message || "Action failed.");
                    }
                } catch (err) {
                    showNotice("Network error.");
                }
            });
        });
    }

    function escapeHTML(str) {
        return String(str || "").replace(/[&<>"']/g, c => ({
            "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
        }[c]));
    }

    function setupSocketListeners() {
        if (!adminSocket) return;
        adminSocket.on("moderation:removed", () => {
            alert("You have been removed from the chat by a moderator.");
            window.location.href = "/";
        });
        adminSocket.on("moderation:role-changed", () => {
            alert("Your moderator role has been changed.");
            window.location.reload();
        });
        adminSocket.on("chat:message-deleted", (data) => {
            const item = messageList?.querySelector(`[data-msg-id="${data.id}"]`);
            if (item) item.closest("li").remove();
        });
    }
});