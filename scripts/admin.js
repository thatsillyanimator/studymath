
"use strict";

document.addEventListener("DOMContentLoaded", () => {

    const totalUsers = document.getElementById("totalUsers");
    const totalMessages = document.getElementById("totalMessages");

    const memberCount = document.getElementById("memberCount");
    const messageCount = document.getElementById("messageCount");

    const memberRows = document.getElementById("memberRows");
    const messageRows = document.getElementById("messageRows");

    const adminNotice = document.getElementById("adminNotice");

    const refreshButton = document.getElementById("refreshButton");
    const logoutButton = document.getElementById("logoutButton");


    // ==========================================
    // ICONS
    // ==========================================

    function refreshIcons() {
        if (window.lucide) {
            window.lucide.createIcons();
        }
    }

    refreshIcons();


    // ==========================================
    // NOTICES
    // ==========================================

    function showNotice(message, type = "error") {
        adminNotice.textContent = message;
        adminNotice.classList.toggle("success", type === "success");
    }

    function clearNotice() {
        adminNotice.textContent = "";
        adminNotice.classList.remove("success");
    }


    // ==========================================
    // API REQUESTS
    // ==========================================

    async function apiRequest(url, options = {}) {
        const response = await fetch(url, {
            credentials: "same-origin",
            cache: "no-store",
            ...options,
            headers: {
                Accept: "application/json",
                ...(options.headers || {})
            }
        });

        const text = await response.text();

        let result = {};

        if (text) {
            try {
                result = JSON.parse(text);
            } catch {
                throw new Error("The server returned an invalid response.");
            }
        }

        if (response.status === 401) {
            window.location.replace("/");
            throw new Error("Your session has expired.");
        }

        if (response.status === 403) {
            window.location.replace("/chat/");
            throw new Error("Administrator permission required.");
        }

        if (!response.ok) {
            throw new Error(
                result.message || `Request failed (${response.status}).`
            );
        }

        return result;
    }


    // ==========================================
    // DATE FORMATTING
    // ==========================================

    function formatDate(value) {
        if (!value) return "Unknown";

        let date = new Date(value);

        if (Number.isNaN(date.getTime())) {
            date = new Date(String(value).replace(" ", "T") + "Z");
        }

        if (Number.isNaN(date.getTime())) {
            return String(value);
        }

        return date.toLocaleString([], {
            year: "numeric",
            month: "short",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit"
        });
    }


    // ==========================================
    // EMPTY TABLE
    // ==========================================

    function showEmptyRow(container, columns, message) {
        const row = document.createElement("tr");
        const cell = document.createElement("td");

        cell.colSpan = columns;
        cell.className = "empty-state";
        cell.textContent = message;

        row.appendChild(cell);
        container.replaceChildren(row);
    }


    // ==========================================
    // RENDER MEMBERS
    // ==========================================

    function renderMembers(users) {
        memberRows.replaceChildren();

        memberCount.textContent =
            `${users.length} ${users.length === 1 ? "member" : "members"}`;

        if (users.length === 0) {
            showEmptyRow(memberRows, 4, "No accounts found.");
            return;
        }

        users.forEach((user) => {
            const row = document.createElement("tr");

            const idCell = document.createElement("td");
            idCell.className = "account-id";
            idCell.textContent = `#${user.id}`;

            const nameCell = document.createElement("td");
            nameCell.className = "member-name";
            nameCell.textContent = user.username;

            const joinedCell = document.createElement("td");
            joinedCell.textContent = formatDate(user.created_at);

            const roleCell = document.createElement("td");
            const roleBadge = document.createElement("span");

            roleBadge.className =
                Number(user.id) === 1
                    ? "role-badge owner"
                    : "role-badge";

            roleBadge.textContent =
                Number(user.id) === 1
                    ? "OWNER"
                    : "MEMBER";

            roleCell.appendChild(roleBadge);

            row.append(
                idCell,
                nameCell,
                joinedCell,
                roleCell
            );

            memberRows.appendChild(row);
        });
    }


    // ==========================================
    // RENDER MESSAGES
    // ==========================================

    function renderMessages(messages) {
        messageRows.replaceChildren();

        messageCount.textContent =
            `${messages.length} recent ${messages.length === 1 ? "message" : "messages"}`;

        if (messages.length === 0) {
            showEmptyRow(messageRows, 4, "No messages to review.");
            return;
        }

        messages.forEach((message) => {
            const row = document.createElement("tr");

            const authorCell = document.createElement("td");
            authorCell.className = "member-name";
            authorCell.textContent = message.author;

            const textCell = document.createElement("td");
            const preview = document.createElement("span");

            preview.className = "message-preview";
            preview.textContent = message.content;

            textCell.appendChild(preview);

            const dateCell = document.createElement("td");
            dateCell.textContent = formatDate(message.created_at);

            const actionCell = document.createElement("td");
            const deleteButton = document.createElement("button");

            deleteButton.type = "button";
            deleteButton.className = "delete-button";
            deleteButton.dataset.messageId = message.id;

            const icon = document.createElement("i");
            icon.setAttribute("data-lucide", "trash-2");

            deleteButton.append(icon, document.createTextNode("Delete"));

            deleteButton.addEventListener("click", () => {
                deleteMessage(message.id, row, deleteButton);
            });

            actionCell.appendChild(deleteButton);

            row.append(
                authorCell,
                textCell,
                dateCell,
                actionCell
            );

            messageRows.appendChild(row);
        });

        refreshIcons();
    }


    // ==========================================
    // LOAD DASHBOARD
    // ==========================================

    async function loadDashboard() {
        clearNotice();

        refreshButton.disabled = true;

        try {
            const data = await apiRequest("/api/admin/overview");

            totalUsers.textContent = data.stats.users;
            totalMessages.textContent = data.stats.messages;

            renderMembers(data.users);
            renderMessages(data.messages);

        } catch (error) {
            console.error("Admin dashboard error:", error);
            showNotice(error.message);

        } finally {
            refreshButton.disabled = false;
        }
    }


    // ==========================================
    // DELETE MESSAGE
    // ==========================================

    async function deleteMessage(id, row, button) {
        const confirmed = window.confirm(
            `Are you sure you want to delete message #${id}?`
        );

        if (!confirmed) return;

        button.disabled = true;
        button.textContent = "Deleting...";

        try {
            await apiRequest(`/api/admin/messages/${encodeURIComponent(id)}`, {
                method: "DELETE"
            });

            row.remove();

            const currentCount = Number(totalMessages.textContent);

            if (Number.isFinite(currentCount)) {
                totalMessages.textContent = Math.max(0, currentCount - 1);
            }

            const remaining = messageRows.querySelectorAll("tr").length;

            if (remaining === 0) {
                showEmptyRow(messageRows, 4, "No recent messages.");
            }

            const displayedCount = Math.max(0, remaining - (messageRows.querySelector(".empty-state") ? 1 : 0));

            messageCount.textContent =
                `${displayedCount} recent ${displayedCount === 1 ? "message" : "messages"}`;

            showNotice(`Message #${id} was deleted.`, "success");

        } catch (error) {
            showNotice(error.message);
            button.disabled = false;
            button.textContent = "Delete";
        }
    }


    // ==========================================
    // REFRESH BUTTON
    // ==========================================

    refreshButton.addEventListener("click", loadDashboard);


    // ==========================================
    // LOG OUT
    // ==========================================

    logoutButton.addEventListener("click", async () => {
        logoutButton.disabled = true;

        try {
            await apiRequest("/api/auth/logout", {
                method: "POST"
            });

            window.location.replace("/");

        } catch (error) {
            showNotice(error.message);
            logoutButton.disabled = false;
        }
    });


    // ==========================================
    // INITIALIZE
    // ==========================================

    loadDashboard();

});
