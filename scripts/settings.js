
"use strict";

document.addEventListener("DOMContentLoaded", () => {

    // ==========================================
    // ELEMENTS
    // ==========================================

    const menuButton = document.getElementById("appMenuButton");
    const dropdown = document.getElementById("appDropdown");

    const settingsTabs = document.querySelectorAll("[data-settings-tab]");
    const settingsPanels = document.querySelectorAll("[data-settings-panel]");

    const profileUsername = document.getElementById("profileUsername");
    const profileAvatar = document.getElementById("profileAvatar");

    const accountUsername = document.getElementById("accountUsername");
    const accountId = document.getElementById("accountId");

    const logoutButton = document.getElementById("logoutButton");

    const passwordForm = document.getElementById("passwordForm");
    const passwordSubmit = document.getElementById("passwordSubmit");

    const currentPassword = document.getElementById("currentPassword");
    const newPassword = document.getElementById("newPassword");
    const confirmNewPassword = document.getElementById("confirmNewPassword");

    const settingsNotice = document.getElementById("settingsNotice");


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
    // NAVIGATION DROPDOWN
    // ==========================================

    function setMenuOpen(open) {
        if (!menuButton || !dropdown) return;

        dropdown.classList.toggle("open", open);
        menuButton.setAttribute("aria-expanded", String(open));
    }

    if (menuButton) {
        menuButton.addEventListener("click", (event) => {
            event.stopPropagation();

            const isOpen =
                menuButton.getAttribute("aria-expanded") === "true";

            setMenuOpen(!isOpen);
        });
    }

    document.addEventListener("click", () => {
        setMenuOpen(false);
    });

    if (dropdown) {
        dropdown.addEventListener("click", (event) => {
            event.stopPropagation();
        });
    }


    // ==========================================
    // SETTINGS NAVIGATION
    // ==========================================

    function openSettingsTab(tabName) {
        settingsTabs.forEach((tab) => {
            const selected = tab.dataset.settingsTab === tabName;

            tab.classList.toggle("active", selected);
            tab.setAttribute("aria-current", selected ? "page" : "false");
        });

        settingsPanels.forEach((panel) => {
            panel.classList.toggle(
                "active",
                panel.dataset.settingsPanel === tabName
            );
        });

        clearNotice();

        // Keep the selected section in the URL.
        const url = new URL(window.location.href);
        url.searchParams.set("tab", tabName);

        window.history.replaceState({}, "", url);
    }

    settingsTabs.forEach((tab) => {
        tab.addEventListener("click", () => {
            openSettingsTab(tab.dataset.settingsTab);
        });
    });

    const requestedTab =
        new URLSearchParams(window.location.search).get("tab");

    if (
        requestedTab &&
        [...settingsPanels].some(
            panel => panel.dataset.settingsPanel === requestedTab
        )
    ) {
        openSettingsTab(requestedTab);
    }


    // ==========================================
    // NOTICES
    // ==========================================

    function clearNotice() {
        settingsNotice.textContent = "";
        settingsNotice.classList.remove("success");
    }

    function showNotice(message, type = "error") {
        settingsNotice.textContent = message;
        settingsNotice.classList.toggle("success", type === "success");
    }


    // ==========================================
    // LOAD ACCOUNT
    // ==========================================

    async function loadAccount() {
        try {
            const response = await fetch("/api/me", {
                method: "GET",
                credentials: "same-origin",
                cache: "no-store",
                headers: {
                    "Accept": "application/json"
                }
            });

            const result = await response.json();

            if (
                !response.ok ||
                !result.authenticated ||
                !result.user
            ) {
                window.location.replace("/");
                return;
            }

            const user = result.user;

            profileUsername.textContent = user.username;
            accountUsername.textContent = user.username;
            accountId.textContent = user.id;

            profileAvatar.textContent =
                user.username.charAt(0).toUpperCase();

        } catch (error) {
            console.error("Account loading error:", error);

            showNotice("Couldn't load your account information.");
        }
    }


    // ==========================================
    // LOG OUT
    // ==========================================

    if (logoutButton) {
        logoutButton.addEventListener("click", async () => {
            const originalText = logoutButton.innerHTML;

            logoutButton.disabled = true;
            logoutButton.textContent = "Logging out...";

            try {
                const response = await fetch("/api/auth/logout", {
                    method: "POST",
                    credentials: "same-origin",
                    headers: {
                        "Accept": "application/json"
                    }
                });

                const result = await response.json();

                if (!response.ok) {
                    throw new Error(
                        result.message || "Couldn't log out."
                    );
                }

                window.location.replace("/");

            } catch (error) {
                showNotice(error.message);

                logoutButton.disabled = false;
                logoutButton.innerHTML = originalText;

                refreshIcons();
            }
        });
    }


    // ==========================================
    // CHANGE PASSWORD
    // ==========================================

    if (passwordForm) {
        passwordForm.addEventListener("submit", async (event) => {
            event.preventDefault();

            clearNotice();

            const current = currentPassword.value;
            const next = newPassword.value;
            const confirmation = confirmNewPassword.value;

            if (next.length < 8 || next.length > 128) {
                showNotice(
                    "Your new password must be between 8 and 128 characters."
                );
                return;
            }

            if (next !== confirmation) {
                showNotice("Your new passwords don't match.");
                return;
            }

            if (current === next) {
                showNotice(
                    "Your new password must be different from your current password."
                );
                return;
            }

            passwordSubmit.disabled = true;
            passwordSubmit.textContent = "Updating password...";

            try {
                const response = await fetch("/api/auth/change-password", {
                    method: "POST",
                    credentials: "same-origin",
                    headers: {
                        "Content-Type": "application/json",
                        "Accept": "application/json"
                    },
                    body: JSON.stringify({
                        currentPassword: current,
                        newPassword: next
                    })
                });

                const result = await response.json();

                if (!response.ok) {
                    throw new Error(
                        result.message || "Couldn't update your password."
                    );
                }

                passwordForm.reset();

                showNotice(
                    "Your password was updated successfully.",
                    "success"
                );

            } catch (error) {
                showNotice(error.message);

            } finally {
                passwordSubmit.disabled = false;
                passwordSubmit.innerHTML =
                    'Update password <i data-lucide="arrow-right"></i>';

                refreshIcons();
            }
        });
    }


    // ==========================================
    // INITIALIZE
    // ==========================================

    loadAccount();

});
