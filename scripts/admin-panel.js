"use strict";

document.addEventListener("DOMContentLoaded", () => {
  const dock = document.getElementById("adminDock");
  if (!dock) return;

  const expandBtn = document.getElementById("adminDockExpand");
  const collapseBtn = document.getElementById("adminDockCollapse");
  const refreshBtn = document.getElementById("adminDockRefresh");
  const messageList = document.getElementById("adminDockMessageList");
  const memberList = document.getElementById("adminDockMemberList");
  const notice = document.getElementById("adminDockNotice");
  const usersStat = document.getElementById("adminDockUsers");
  const messagesStat = document.getElementById("adminDockMessages");
  const tabs = document.querySelectorAll("[data-admin-tab]");

  let currentRole = null;
  // Create a dedicated socket for the admin dock to avoid touching chat.js
  const adminSocket = typeof window.io === "function" ? window.io() : null;

  // Toggle dock
  function toggleDock(open) {
    if (open) {
      dock.classList.add("open");
      dock.removeAttribute("hidden");
    } else {
      dock.classList.remove("open");
    }
  }

  if (expandBtn) expandBtn.addEventListener("click", () => toggleDock(true));
  if (collapseBtn) collapseBtn.addEventListener("click", () => toggleDock(false));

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

  // Fetch status
  fetch("/api/staff/status", { credentials: "same-origin" })
    .then(res => res.json())
    .then(data => {
      if (data.role === "admin" || data.role === "mod") {
        currentRole = data.role;
        toggleDock(true);
        loadOverview();
        setupSocketListeners();
      }
    })
    .catch(err => console.error("Failed to load staff status:", err));

  // Refresh
  if (refreshBtn) refreshBtn.addEventListener("click", loadOverview);

  function showNotice(msg, type = "error") {
    if (!notice) return;
    notice.textContent = msg;
    notice.className = `admin-dock-notice ${type}`;
    setTimeout(() => { if (notice.textContent === msg) notice.textContent = ""; }, 4000);
  }

  function loadOverview() {
    fetch("/api/staff/overview", { credentials: "same-origin" })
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
      messageList.innerHTML = `<li class="admin-dock-empty">No recent messages.</li>`;
      return;
    }
    messages.forEach(msg => {
      const li = document.createElement("li");
      li.className = "admin-dock-message-item";
      li.innerHTML = `
        <div class="admin-dock-message-content">
          <strong>${escapeHTML(msg.author)}</strong>
          <p>${escapeHTML(msg.content)}</p>
        </div>
        <button class="admin-dock-action-btn delete" data-msg-id="${msg.id}" title="Delete message">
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
    const filtered = users.filter(u => u.id !== 1); // skip owner
    if (filtered.length === 0) {
      memberList.innerHTML = `<li class="admin-dock-empty">No other members.</li>`;
      return;
    }
    filtered.forEach(user => {
      const li = document.createElement("li");
      li.className = "admin-dock-member-item";
      let actions = "";
      if (currentRole === "admin") {
        actions = `
          <button class="admin-dock-action-btn kick" data-uid="${user.id}" data-act="kick" title="Kick">Kick</button>
          ${user.is_banned 
            ? `<button class="admin-dock-action-btn unban" data-uid="${user.id}" data-act="unban" title="Unban">Unban</button>` 
            : `<button class="admin-dock-action-btn ban" data-uid="${user.id}" data-act="ban" title="Ban">Ban</button>`}
          ${user.is_mod 
            ? `<button class="admin-dock-action-btn unmod" data-uid="${user.id}" data-act="unmod" title="Remove mod">Unmod</button>` 
            : `<button class="admin-dock-action-btn mod" data-uid="${user.id}" data-act="mod" title="Make mod">Mod</button>`}
        `;
      } else if (currentRole === "mod") {
        if (!user.is_mod && !user.is_banned) {
          actions = `<button class="admin-dock-action-btn kick" data-uid="${user.id}" data-act="kick" title="Kick">Kick</button>`;
        }
      }
      li.innerHTML = `
        <div class="admin-dock-member-info">
          <strong>${escapeHTML(user.username)}</strong>
          <div class="admin-dock-badges">
            ${user.is_mod ? '<span class="badge mod">Mod</span>' : ''}
            ${user.is_banned ? '<span class="badge banned">Banned</span>' : ''}
          </div>
        </div>
        <div class="admin-dock-member-actions">${actions}</div>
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
              loadOverview();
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