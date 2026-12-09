"use strict";

const path = require("path");

require("dotenv").config({
    path: path.join(__dirname, "..", ".env")
});

const express = require("express");
const http = require("http");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const helmet = require("helmet");

const PgSessionStore = require("connect-pg-simple")(session);

const rateLimitPackage = require("express-rate-limit");
const rateLimit = rateLimitPackage.rateLimit || rateLimitPackage;

const { Server } = require("socket.io");

const db = require("./database");
const configureSockets = require("./socket");
const registerProfileAvatarRoutes = require("./profile-avatar");
const registerModerationRoutes = require("./moderation");

// ==========================================
// CONFIGURATION
// ==========================================

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const port = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === "production";
const projectRoot = path.join(__dirname, "..");

const ADMIN_USER_ID = 1;

const sessionSecret = process.env.SESSION_SECRET;

if (!sessionSecret) {
    console.error("Missing SESSION_SECRET in .env");
    process.exit(1);
}

if (isProduction) {
    app.set("trust proxy", 1);
}

// ==========================================
// DATABASE HELPERS
// ==========================================

function dbGet(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (error, result) => {
            if (error) return reject(error);
            resolve(result);
        });
    });
}

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (error, results) => {
            if (error) return reject(error);
            resolve(results);
        });
    });
}

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function (error) {
            if (error) return reject(error);
            resolve({
                lastID: this.lastID,
                changes: this.changes
            });
        });
    });
}

// ==========================================
// MIDDLEWARE
// ==========================================

app.disable("x-powered-by");

app.use(helmet({
    contentSecurityPolicy: false
}));

app.use(express.json({
    limit: "10kb"
}));

const sessionStore = new PgSessionStore({
    pool: db.pool,
    tableName: "sessions",
    createTableIfMissing: true,
    pruneSessionInterval: 60
});

const sessionMiddleware = session({
    name: "durr.sid",
    secret: sessionSecret,
    store: sessionStore,
    resave: false,
    saveUninitialized: false,

    cookie: {
        httpOnly: true,
        sameSite: "lax",
        secure: isProduction,
        maxAge: 7 * 24 * 60 * 60 * 1000
    }
});

app.use(sessionMiddleware);

registerProfileAvatarRoutes(app);

io.engine.use(sessionMiddleware);

// ==========================================
// AUTHORIZATION
// ==========================================

function requireLogin(req, res, next) {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({
            message: "You must be logged in."
        });
    }

    next();
}

function requireAdminApi(req, res, next) {
    if (!req.session || !req.session.userId) {
        return res.status(401).json({
            message: "You must be logged in."
        });
    }

    if (Number(req.session.userId) !== ADMIN_USER_ID) {
        return res.status(403).json({
            message: "You don't have permission to access the admin panel."
        });
    }

    next();
}

function requirePageAuth(req, res, next) {
    if (!req.session || !req.sessionID) {
        console.log("[Durr Auth] No session found:", req.originalUrl);
        return res.redirect("/");
    }

    req.session.reload((error) => {
        if (error) {
            console.error(
                "[Durr Auth] Session reload failed:",
                error.message
            );

            return res.redirect("/");
        }

        if (!req.session.userId) {
            console.log(
                "[Durr Auth] Session has no logged-in user:",
                req.originalUrl
            );

            return res.redirect("/");
        }

        console.log(
            "[Durr Auth] Authenticated user:",
            req.session.userId,
            "Route:",
            req.originalUrl
        );

        next();
    });
}

function requireAdminPage(req, res, next) {
    if (!req.session || !req.session.userId) {
        return res.redirect("/");
    }

    if (Number(req.session.userId) !== ADMIN_USER_ID) {
        return res.redirect("/chat/");
    }

    next();
}

// ==========================================
// AUTH RATE LIMITING
// ==========================================

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false
});

app.use("/api/auth", authLimiter);

// ==========================================
// ACCOUNT REGISTRATION
// ==========================================

app.post("/api/auth/register", async (req, res) => {
    try {
        const username =
            typeof req.body?.username === "string"
                ? req.body.username.trim()
                : "";

        const password =
            typeof req.body?.password === "string"
                ? req.body.password
                : "";

        if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) {
            return res.status(400).json({
                message: "Username must be 3–20 characters and use only letters, numbers, and underscores."
            });
        }

        if (password.length < 8 || password.length > 128) {
            return res.status(400).json({
                message: "Password must be between 8 and 128 characters."
            });
        }

        const existingUser = await dbGet(
            "SELECT id FROM users WHERE LOWER(username) = LOWER(?)",
            [username]
        );

        if (existingUser) {
            return res.status(409).json({
                message: "That username is already taken."
            });
        }

        const passwordHash = await bcrypt.hash(password, 12);

        let result;

        try {
            result = await dbRun(
                `INSERT INTO users (username, password_hash)
                 VALUES (?, ?)`,
                [username, passwordHash]
            );
        } catch (error) {
            if (error.code === "23505" || error.code?.startsWith("SQLITE_CONSTRAINT")) {
                return res.status(409).json({
                    message: "That username is already taken."
                });
            }

            throw error;
        }

        const user = {
            id: result.lastID,
            username
        };

        req.session.regenerate((error) => {
            if (error) {
                console.error("Registration session error:", error);

                return res.status(500).json({
                    message: "Account created, but login failed. Please log in."
                });
            }

            req.session.userId = user.id;

            req.session.save((saveError) => {
                if (saveError) {
                    console.error(
                        "Registration session save error:",
                        saveError
                    );

                    return res.status(500).json({
                        message: "Account created, but login failed. Please log in."
                    });
                }

                return res.status(201).json({
                    message: "Account created successfully.",
                    user
                });
            });
        });

    } catch (error) {
        console.error("Registration error:", error);

        return res.status(500).json({
            message: "Something went wrong while creating your account."
        });
    }
});

// ==========================================
// ACCOUNT LOGIN
// ==========================================

app.post("/api/auth/login", async (req, res) => {
    try {
        const username =
            typeof req.body?.username === "string"
                ? req.body.username.trim()
                : "";

        const password =
            typeof req.body?.password === "string"
                ? req.body.password
                : "";

        if (!username || !password) {
            return res.status(400).json({
                message: "Enter your username and password."
            });
        }

        const user = await dbGet(
            `SELECT id, username, password_hash, is_banned
             FROM users
             WHERE LOWER(username) = LOWER(?)`,
            [username]
        );

        if (!user) {
            return res.status(401).json({
                message: "Incorrect username or password."
            });
        }

        if (user.is_banned) {
            return res.status(403).json({
                message: "This account has been banned."
            });
        }

        const passwordMatches = await bcrypt.compare(
            password,
            user.password_hash
        );

        if (!passwordMatches) {
            return res.status(401).json({
                message: "Incorrect username or password."
            });
        }

        req.session.regenerate((error) => {
            if (error) {
                console.error("Login session error:", error);

                return res.status(500).json({
                    message: "Couldn't start your session."
                });
            }

            req.session.userId = user.id;

            req.session.save((saveError) => {
                if (saveError) {
                    console.error(
                        "Login session save error:",
                        saveError
                    );

                    return res.status(500).json({
                        message: "Couldn't save your session."
                    });
                }

                return res.json({
                    message: "Successfully logged in.",
                    user: {
                        id: user.id,
                        username: user.username
                    }
                });
            });
        });

    } catch (error) {
        console.error("Login error:", error);

        return res.status(500).json({
            message: "Something went wrong while logging in."
        });
    }
});

// ==========================================
// CHANGE PASSWORD
// ==========================================

app.post("/api/auth/change-password", requireLogin, async (req, res) => {
    try {
        const currentPassword =
            typeof req.body?.currentPassword === "string"
                ? req.body.currentPassword
                : "";

        const newPassword =
            typeof req.body?.newPassword === "string"
                ? req.body.newPassword
                : "";

        if (!currentPassword || !newPassword) {
            return res.status(400).json({
                message: "Fill in all password fields."
            });
        }

        if (newPassword.length < 8 || newPassword.length > 128) {
            return res.status(400).json({
                message: "Your new password must be between 8 and 128 characters."
            });
        }

        const user = await dbGet(
            "SELECT id, password_hash FROM users WHERE id = ?",
            [req.session.userId]
        );

        if (!user) {
            return res.status(404).json({
                message: "Account not found."
            });
        }

        const matches = await bcrypt.compare(
            currentPassword,
            user.password_hash
        );

        if (!matches) {
            return res.status(401).json({
                message: "Your current password is incorrect."
            });
        }

        if (await bcrypt.compare(newPassword, user.password_hash)) {
            return res.status(400).json({
                message: "Your new password must be different."
            });
        }

        const newHash = await bcrypt.hash(newPassword, 12);

        await dbRun(
            "UPDATE users SET password_hash = ? WHERE id = ?",
            [newHash, user.id]
        );

        req.session.regenerate((error) => {
            if (error) {
                console.error(
                    "Password session rotation error:",
                    error
                );

                return res.status(500).json({
                    message: "Password changed, but your session needs to be restarted. Please log in again."
                });
            }

            req.session.userId = user.id;

            req.session.save((saveError) => {
                if (saveError) {
                    console.error(
                        "Password session save error:",
                        saveError
                    );

                    return res.status(500).json({
                        message: "Password changed, but your session needs to be restarted. Please log in again."
                    });
                }

                return res.json({
                    message: "Your password was updated successfully."
                });
            });
        });

    } catch (error) {
        console.error("Password change error:", error);

        return res.status(500).json({
            message: "Something went wrong while updating your password."
        });
    }
});

// ==========================================
// CURRENT USER
// ==========================================

app.get("/api/me", async (req, res) => {
    try {
        if (!req.session || !req.session.userId) {
            return res.json({
                authenticated: false,
                user: null,
                isAdmin: false
            });
        }

        const user = await dbGet(
            "SELECT id, username, display_name, bio FROM users WHERE id = ?",
            [req.session.userId]
        );

        if (!user) {
            return res.json({
                authenticated: false,
                user: null,
                isAdmin: false
            });
        }

        return res.json({
            authenticated: true,
            user: {
                id: user.id,
                username: user.username,
                displayName: user.display_name,
                bio: user.bio || ""
            },
            isAdmin: Number(user.id) === ADMIN_USER_ID
        });

    } catch (error) {
        console.error("Current user error:", error);

        return res.status(500).json({
            message: "Couldn't retrieve your account."
        });
    }
});

// ==========================================
// USER PROFILE (for popup)
// ==========================================

app.get("/api/users/:id", requireLogin, async (req, res) => {
    try {
        const targetId = Number(req.params.id);
        if (!Number.isSafeInteger(targetId) || targetId < 1) {
            return res.status(400).json({ message: "Invalid user ID." });
        }

        const user = await dbGet(
            "SELECT id, username, display_name, bio, created_at FROM users WHERE id = ?",
            [targetId]
        );

        if (!user) {
            return res.status(404).json({ message: "User not found." });
        }

        const messageCountRow = await dbGet(
            "SELECT COUNT(*) AS total FROM messages WHERE author = ?",
            [user.username]
        );

        const selfId = req.session.userId;
        const isSelf = Number(selfId) === targetId;

        let isFriend = false;
        if (!isSelf) {
            const friendRow = await dbGet(
                "SELECT 1 FROM friends WHERE user_id = ? AND friend_id = ?",
                [selfId, targetId]
            );
            isFriend = Boolean(friendRow);
        }

        return res.json({
            user: {
                id: user.id,
                username: user.username,
                displayName: user.display_name || user.username,
                bio: user.bio || "",
                createdAt: user.created_at,
                messageCount: Number(messageCountRow?.total || 0),
                isSelf,
                isFriend
            }
        });

    } catch (error) {
        console.error("User profile error:", error);
        return res.status(500).json({ message: "Couldn't load user profile." });
    }
});

// ==========================================
// UPDATE PROFILE (bio + display name)
// ==========================================

app.post("/api/settings/profile", requireLogin, async (req, res) => {
    try {
        const displayName =
            typeof req.body?.displayName === "string"
                ? req.body.displayName.trim()
                : "";
        const bio =
            typeof req.body?.bio === "string"
                ? req.body.bio.trim()
                : "";

        if (displayName.length > 30) {
            return res.status(400).json({
                message: "Display name must be 30 characters or less."
            });
        }

        if (bio.length > 300) {
            return res.status(400).json({
                message: "Bio must be 300 characters or less."
            });
        }

        await dbRun(
            "UPDATE users SET display_name = ?, bio = ? WHERE id = ?",
            [displayName || null, bio, req.session.userId]
        );

        return res.json({
            message: "Profile updated.",
            displayName: displayName || null,
            bio
        });

    } catch (error) {
        console.error("Profile update error:", error);
        return res.status(500).json({ message: "Couldn't update profile." });
    }
});

// ==========================================
// FRIENDS
// ==========================================

app.post("/api/friends/:id", requireLogin, async (req, res) => {
    try {
        const targetId = Number(req.params.id);
        const selfId = req.session.userId;

        if (!Number.isSafeInteger(targetId) || targetId < 1) {
            return res.status(400).json({ message: "Invalid user ID." });
        }

        if (selfId === targetId) {
            return res.status(400).json({ message: "You can't add yourself." });
        }

        const targetUser = await dbGet(
            "SELECT id FROM users WHERE id = ?",
            [targetId]
        );

        if (!targetUser) {
            return res.status(404).json({ message: "User not found." });
        }

        const existing = await dbGet(
            "SELECT 1 FROM friends WHERE user_id = ? AND friend_id = ?",
            [selfId, targetId]
        );

        if (existing) {
            // Remove friend (toggle)
            await dbRun(
                "DELETE FROM friends WHERE user_id = ? AND friend_id = ?",
                [selfId, targetId]
            );
            return res.json({ message: "Friend removed.", isFriend: false });
        }

        await dbRun(
            "INSERT INTO friends (user_id, friend_id) VALUES (?, ?)",
            [selfId, targetId]
        );

        return res.json({ message: "Friend added.", isFriend: true });

    } catch (error) {
        console.error("Friend action error:", error);
        return res.status(500).json({ message: "Couldn't update friends." });
    }
});

// ==========================================
// LOGOUT
// ==========================================

app.post("/api/auth/logout", (req, res) => {
    req.session.destroy((error) => {
        if (error) {
            return res.status(500).json({
                message: "Couldn't log out."
            });
        }

        res.clearCookie("durr.sid", {
            httpOnly: true,
            sameSite: "lax",
            secure: isProduction
        });

        return res.json({
            message: "Successfully logged out."
        });
    });
});

// ==========================================
// ADMIN: DASHBOARD DATA
// ==========================================

app.get("/api/admin/overview", requireAdminApi, async (_req, res) => {
    try {
        const [userCount, messageCount, users, messages] = await Promise.all([
            dbGet("SELECT COUNT(*) AS total FROM users"),
            dbGet("SELECT COUNT(*) AS total FROM messages"),

            dbAll(
                `SELECT id, username, created_at
                 FROM users
                 ORDER BY id ASC
                 LIMIT 100`
            ),

            dbAll(
                `SELECT id, author, content, created_at
                 FROM messages
                 ORDER BY id DESC
                 LIMIT 100`
            )
        ]);

        return res.json({
            stats: {
                users: userCount.total,
                messages: messageCount.total
            },
            users,
            messages
        });

    } catch (error) {
        console.error("Admin overview error:", error);

        return res.status(500).json({
            message: "Couldn't load the moderation dashboard."
        });
    }
});

// ==========================================
// ADMIN: DELETE MESSAGE
// ==========================================

app.delete("/api/admin/messages/:id", requireAdminApi, async (req, res) => {
    try {
        const messageId = Number(req.params.id);

        if (!Number.isSafeInteger(messageId) || messageId < 1) {
            return res.status(400).json({
                message: "Invalid message ID."
            });
        }

        const result = await dbRun(
            "DELETE FROM messages WHERE id = ?",
            [messageId]
        );

        if (result.changes === 0) {
            return res.status(404).json({
                message: "That message no longer exists."
            });
        }

        io.emit("chat:message-deleted", {
            id: messageId
        });

        return res.json({
            message: "Message deleted successfully."
        });

    } catch (error) {
        console.error("Admin message deletion error:", error);

        return res.status(500).json({
            message: "Couldn't delete that message."
        });
    }
});

// ==========================================
// MODERATION ROUTES
// ==========================================

registerModerationRoutes(app, io, requireLogin, ADMIN_USER_ID);

// ==========================================
// PAGE ROUTES
// ==========================================

app.get("/chat/", requirePageAuth, (_req, res) => {
    res.sendFile(path.join(projectRoot, "chat", "index.html"));
});

app.get("/settings/", requirePageAuth, (_req, res) => {
    res.sendFile(path.join(projectRoot, "settings", "index.html"));
});

app.get("/admin/", requireAdminPage, (_req, res) => {
    res.sendFile(path.join(projectRoot, "admin", "index.html"));
});

// ==========================================
// HEALTH CHECK
// ==========================================

app.get("/health", (_req, res) => {
    res.json({
        status: "ok"
    });
});

// ==========================================
// STATIC FILES
// ==========================================

app.use("/styles", express.static(path.join(projectRoot, "styles")));
app.use("/scripts", express.static(path.join(projectRoot, "scripts")));
app.use("/images", express.static(path.join(projectRoot, "images")));
app.use("/audio", express.static(path.join(projectRoot, "audio")));
app.use("/videos", express.static(path.join(projectRoot, "videos")));

// ==========================================
// LANDING PAGE
// ==========================================

app.get("/", (_req, res) => {
    res.sendFile(path.join(projectRoot, "index.html"));
});

// ==========================================
// UNKNOWN API ROUTES
// ==========================================

app.use("/api", (_req, res) => {
    res.status(404).json({
        message: "API endpoint not found."
    });
});

// ==========================================
// ERROR HANDLER
// ==========================================

app.use((error, _req, res, _next) => {
    console.error("Server error:", error);

    if (res.headersSent) return;

    res.status(error.status || 500).json({
        message: "An unexpected server error occurred."
    });
});

// ==========================================
// START SERVER
// ==========================================

async function startServer() {
    try {
        await db.ready;

        configureSockets(io);

        server.listen(port, () => {
            console.log(`Durr is running at http://localhost:${port}`);
            console.log(`Admin account ID: ${ADMIN_USER_ID}`);
        });

    } catch (error) {
        console.error("Failed to initialize Durr:", error);
        process.exit(1);
    }
}

startServer();