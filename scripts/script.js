document.addEventListener("DOMContentLoaded", () => {
    // ==========================================
    // ELEMENTS
    // ==========================================

    const menuButton = document.getElementById("menuButton");
    const dropdownMenu = document.getElementById("dropdownMenu");

    const authModal = document.getElementById("authModal");
    const closeModalButton = document.getElementById("closeModal");

    const loginForm = document.getElementById("loginForm");
    const signupForm = document.getElementById("signupForm");

    const loginFormElement = document.getElementById("loginFormElement");
    const signupFormElement = document.getElementById("signupFormElement");

    const authMessage = document.getElementById("authMessage");

    const loginUsername = document.getElementById("loginUsername");
    const loginPassword = document.getElementById("loginPassword");

    const signupUsername = document.getElementById("signupUsername");
    const signupPassword = document.getElementById("signupPassword");
    const signupConfirmPassword = document.getElementById("signupConfirmPassword");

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
    // REDIRECT
    // ==========================================

    function redirectToChat() {
        window.location.assign("/chat/");
    }

    // ==========================================
    // DROPDOWN MENU
    // ==========================================

    function openDropdown() {
        if (!dropdownMenu || !menuButton) return;

        dropdownMenu.classList.add("open");
        menuButton.setAttribute("aria-expanded", "true");
    }

    function closeDropdown() {
        if (!dropdownMenu || !menuButton) return;

        dropdownMenu.classList.remove("open");
        menuButton.setAttribute("aria-expanded", "false");
    }

    if (menuButton && dropdownMenu) {
        menuButton.addEventListener("click", (event) => {
            event.stopPropagation();

            if (dropdownMenu.classList.contains("open")) {
                closeDropdown();
            } else {
                openDropdown();
            }
        });

        dropdownMenu.addEventListener("click", (event) => {
            event.stopPropagation();
        });

        document.addEventListener("click", closeDropdown);
    }

    // ==========================================
    // AUTHENTICATION MESSAGES
    // ==========================================

    function clearAuthMessage() {
        if (!authMessage) return;

        authMessage.textContent = "";
        authMessage.style.color = "";
    }

    function showAuthMessage(message, type = "error") {
        if (!authMessage) return;

        authMessage.textContent = message;
        authMessage.style.color =
            type === "success" ? "#72d6a4" : "#e78b8b";
    }

    // ==========================================
    // AUTHENTICATION MODAL
    // ==========================================

    function showAuthForm(type) {
        loginForm.classList.toggle("hidden", type !== "login");
        signupForm.classList.toggle("hidden", type !== "signup");

        clearAuthMessage();
        refreshIcons();
    }

    function openAuthModal(type = "login") {
        if (!authModal) return;

        closeDropdown();
        showAuthForm(type);

        authModal.classList.add("open");
        authModal.setAttribute("aria-hidden", "false");

        const input = type === "signup"
            ? signupUsername
            : loginUsername;

        if (input) input.focus();
    }

    function closeAuthModal() {
        if (!authModal) return;

        authModal.classList.remove("open");
        authModal.setAttribute("aria-hidden", "true");

        clearAuthMessage();
    }

    // Login and signup buttons
    document.addEventListener("click", (event) => {
        const button = event.target.closest("[data-auth]");

        if (!button) return;

        event.preventDefault();

        const type = button.dataset.auth;

        if (type === "login" || type === "signup") {
            openAuthModal(type);
        }
    });

    // Close button
    if (closeModalButton) {
        closeModalButton.addEventListener("click", closeAuthModal);
    }

    // Click outside modal
    if (authModal) {
        authModal.addEventListener("click", (event) => {
            if (event.target === authModal) {
                closeAuthModal();
            }
        });
    }

    // Escape key
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
            closeAuthModal();
            closeDropdown();
        }
    });

    // ==========================================
    // API REQUESTS
    // ==========================================

    async function sendRequest(endpoint, data) {
        let response;

        try {
            response = await fetch(endpoint, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                credentials: "same-origin",
                body: JSON.stringify(data)
            });
        } catch {
            throw new Error(
                "Couldn't connect to Durr. Make sure the server is running."
            );
        }

        let result;

        try {
            result = await response.json();
        } catch {
            throw new Error(
                "The server returned an invalid response."
            );
        }

        if (!response.ok) {
            throw new Error(
                result.message ||
                result.error ||
                "Something went wrong."
            );
        }

        return result;
    }

    // ==========================================
    // BUTTON LOADING STATE
    // ==========================================

    function setLoading(button, loading, text = "Please wait...") {
        if (!button) return;

        if (loading) {
            button.dataset.originalHTML = button.innerHTML;
            button.disabled = true;
            button.textContent = text;
        } else {
            button.disabled = false;

            if (button.dataset.originalHTML) {
                button.innerHTML = button.dataset.originalHTML;
                delete button.dataset.originalHTML;
            }

            refreshIcons();
        }
    }

    // ==========================================
    // ACCOUNT REGISTRATION
    // ==========================================

    if (signupFormElement) {
        signupFormElement.addEventListener("submit", async (event) => {
            event.preventDefault();
            clearAuthMessage();

            const username = signupUsername.value.trim();
            const password = signupPassword.value;
            const confirmPassword = signupConfirmPassword.value;

            // Username validation
            if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) {
                showAuthMessage(
                    "Username must be 3–20 characters and contain only letters, numbers, or underscores."
                );
                return;
            }

            // Password validation
            if (password.length < 8 || password.length > 128) {
                showAuthMessage(
                    "Password must be between 8 and 128 characters."
                );
                return;
            }

            // Password confirmation
            if (password !== confirmPassword) {
                showAuthMessage("Your passwords don't match.");
                return;
            }

            const button = signupFormElement.querySelector(
                'button[type="submit"]'
            );

            setLoading(button, true, "Creating account...");

            try {
                await sendRequest("/api/auth/register", {
                    username,
                    password
                });

                // Registration succeeded. Go to chat.
                redirectToChat();

            } catch (error) {
                showAuthMessage(error.message);
                setLoading(button, false);
            }
        });
    }

    // ==========================================
    // ACCOUNT LOGIN
    // ==========================================

    if (loginFormElement) {
        loginFormElement.addEventListener("submit", async (event) => {
            event.preventDefault();
            clearAuthMessage();

            const username = loginUsername.value.trim();
            const password = loginPassword.value;

            if (!username || !password) {
                showAuthMessage("Enter your username and password.");
                return;
            }

            const button = loginFormElement.querySelector(
                'button[type="submit"]'
            );

            setLoading(button, true, "Logging in...");

            try {
                await sendRequest("/api/auth/login", {
                    username,
                    password
                });

                // Login succeeded. Go to chat.
                redirectToChat();

            } catch (error) {
                showAuthMessage(error.message);
                setLoading(button, false);
            }
        });
    }
});