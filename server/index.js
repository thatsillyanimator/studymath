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

registerProfileAvatarRoutes(app, io);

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
// FRIEND REQUESTS & DM ROUTES
// ==========================================

// Get friends list (accepted only)
app.get("/api/friends/list", requireLogin, async (req, res) => {
    try {
        const selfId = req.session.userId;
        const friends = await dbAll(
            `SELECT u.id, u.username, u.display_name 
             FROM friend_requests fr
             JOIN users u ON (fr.requester_id = u.id OR fr.addressee_id = u.id) AND u.id != $1
             WHERE (fr.requester_id = $1 OR fr.addressee_id = $1) AND fr.status = 'accepted'`,
            [selfId]
        );
        res.json({ friends });
    } catch (error) {
        console.error("Friends list error:", error);
        res.status(500).json({ message: "Couldn't load friends." });
    }
});

// Get incoming friend requests
app.get("/api/friends/requests", requireLogin, async (req, res) => {
    try {
        const selfId = req.session.userId;
        const requests = await dbAll(
            `SELECT u.id, u.username, u.display_name 
             FROM friend_requests fr
             JOIN users u ON fr.requester_id = u.id
             WHERE fr.addressee_id = $1 AND fr.status = 'pending'`,
            [selfId]
        );
        res.json({ requests });
    } catch (error) {
        console.error("Friend requests error:", error);
        res.status(500).json({ message: "Couldn't load requests." });
    }
});

// Get outgoing friend requests
app.get("/api/friends/sent", requireLogin, async (req, res) => {
    try {
        const selfId = req.session.userId;
        const requests = await dbAll(
            `SELECT u.id, u.username, u.display_name 
             FROM friend_requests fr
             JOIN users u ON fr.addressee_id = u.id
             WHERE fr.requester_id = $1 AND fr.status = 'pending'`,
            [selfId]
        );
        res.json({ requests });
    } catch (error) {
        console.error("Sent requests error:", error);
        res.status(500).json({ message: "Couldn't load sent requests." });
    }
});

// Send a friend request
app.post("/api/friends/request/:id", requireLogin, async (req, res) => {
    try {
        const targetId = Number(req.params.id);
        const selfId = req.session.userId;

        if (!Number.isSafeInteger(targetId) || targetId < 1) {
            return res.status(400).json({ message: "Invalid user ID." });
        }
        if (selfId === targetId) {
            return res.status(400).json({ message: "You can't add yourself." });
        }

        const existing = await dbGet(
            `SELECT status, requester_id FROM friend_requests 
             WHERE (requester_id = $1 AND addressee_id = $2) 
                OR (requester_id = $2 AND addressee_id = $1)`,
            [selfId, targetId]
        );

        if (existing) {
            if (existing.status === 'accepted') return res.status(400).json({ message: "Already friends." });
            if (existing.requester_id === selfId) return res.status(400).json({ message: "Request already sent." });
            // If existing.requester_id === targetId, they sent me a request, I should accept it instead.
        }

        await dbRun(
            "INSERT INTO friend_requests (requester_id, addressee_id, status) VALUES ($1, $2, 'pending')",
            [selfId, targetId]
        );
        res.json({ message: "Request sent." });
    } catch (error) {
        console.error("Send request error:", error);
        res.status(500).json({ message: "Couldn't send request." });
    }
});

// Accept a friend request
app.post("/api/friends/accept/:id", requireLogin, async (req, res) => {
    try {
        const targetId = Number(req.params.id); // requester_id
        const selfId = req.session.userId;

        const reqRow = await dbGet(
            "SELECT id FROM friend_requests WHERE requester_id = $1 AND addressee_id = $2 AND status = 'pending'",
            [targetId, selfId]
        );
        if (!reqRow) return res.status(404).json({ message: "No pending request." });

        await dbRun("UPDATE friend_requests SET status = 'accepted' WHERE id = $1", [reqRow.id]);
        res.json({ message: "Friend added." });
    } catch (error) {
        console.error("Accept request error:", error);
        res.status(500).json({ message: "Couldn't accept request." });
    }
});

// Reject or Cancel a friend request
app.post("/api/friends/reject/:id", requireLogin, async (req, res) => {
    try {
        const targetId = Number(req.params.id);
        const selfId = req.session.userId;

        await dbRun(
            "DELETE FROM friend_requests WHERE (requester_id = $1 AND addressee_id = $2) OR (requester_id = $2 AND addressee_id = $1)",
            [selfId, targetId]
        );
        res.json({ message: "Request removed." });
    } catch (error) {
        console.error("Reject request error:", error);
        res.status(500).json({ message: "Couldn't remove request." });
    }
});

// Remove a friend (unfriend)
app.post("/api/friends/remove/:id", requireLogin, async (req, res) => {
    try {
        const targetId = Number(req.params.id);
        const selfId = req.session.userId;

        await dbRun(
            "DELETE FROM friend_requests WHERE (requester_id = $1 AND addressee_id = $2) OR (requester_id = $2 AND addressee_id = $1)",
            [selfId, targetId]
        );
        res.json({ message: "Friend removed." });
    } catch (error) {
        console.error("Remove friend error:", error);
        res.status(500).json({ message: "Couldn't remove friend." });
    }
});

// Check friend status for profile popup
app.get("/api/friends/status/:id", requireLogin, async (req, res) => {
    try {
        const targetId = Number(req.params.id);
        const selfId = req.session.userId;
        
        if (selfId === targetId) return res.json({ status: 'self' });

        const row = await dbGet(
            `SELECT status, requester_id FROM friend_requests 
             WHERE (requester_id = $1 AND addressee_id = $2) OR (requester_id = $2 AND addressee_id = $1)`,
            [selfId, targetId]
        );

        if (!row) return res.json({ status: 'none' });
        if (row.status === 'accepted') return res.json({ status: 'friends' });
        if (row.requester_id === selfId) return res.json({ status: 'sent' });
        return res.json({ status: 'received' });

    } catch (error) {
        console.error("Friend status error:", error);
        res.status(500).json({ message: "Couldn't check status." });
    }
});

// DM History
app.get("/api/dm/history/:friendId", requireLogin, async (req, res) => {
    try {
        const friendId = Number(req.params.friendId);
        const myId = req.session.userId;

        if (!Number.isSafeInteger(friendId) || friendId < 1) {
            return res.status(400).json({ message: "Invalid user ID." });
        }

        const messages = await dbAll(
            `SELECT id, sender_id, recipient_id, content, created_at
             FROM private_messages
             WHERE (sender_id = $1 AND recipient_id = $2)
                OR (sender_id = $2 AND recipient_id = $1)
             ORDER BY created_at ASC
             LIMIT 50`,
            [myId, friendId]
        );

        res.json({ messages });
    } catch (error) {
        console.error("DM history error:", error);
        res.status(500).json({ message: "Couldn't load messages." });
    }
});

// Send DM
app.post("/api/dm/send", requireLogin, async (req, res) => {
    try {
        const recipientId = Number(req.body?.recipientId);
        const content = typeof req.body?.content === "string" ? req.body.content.trim() : "";
        const senderId = req.session.userId;

        if (!Number.isSafeInteger(recipientId) || recipientId < 1) {
            return res.status(400).json({ message: "Invalid recipient." });
        }

        if (!content || content.length > 2000) {
            return res.status(400).json({ message: "Message must be between 1 and 2000 characters." });
        }

        if (senderId === recipientId) {
            return res.status(400).json({ message: "You can't DM yourself." });
        }

        const sentAt = new Date().toISOString();
        const result = await dbRun(
            `INSERT INTO private_messages (sender_id, recipient_id, content, created_at)
             VALUES ($1, $2, $3, $4)`,
            [senderId, recipientId, content, sentAt]
        );

        const message = {
            id: result.lastID,
            senderId,
            recipientId,
            content,
            sentAt
        };

        io.to(`user_${recipientId}`).emit("dm:receive", message);
        io.to(`user_${senderId}`).emit("dm:sent", message);

        res.json({ message: "Sent.", id: result.lastID });
    } catch (error) {
        console.error("DM send error:", error);
        res.status(500).json({ message: "Couldn't send message." });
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
            "SELECT id, username, display_name, bio, created_at, is_mod FROM users WHERE id = $1",
            [targetId]
        );

        if (!user) {
            return res.status(404).json({ message: "User not found." });
        }

        const messageCountRow = await dbGet(
            "SELECT COUNT(*) AS total FROM messages WHERE author = $1",
            [user.username]
        );

        const selfId = req.session.userId;
        const isSelf = Number(selfId) === targetId;

        let role = "member";
        if (Number(user.id) === 1) role = "owner";
        else if (user.is_mod) role = "mod";

        return res.json({
            user: {
                id: user.id,
                username: user.username,
                displayName: user.display_name || user.username,
                bio: user.bio || "",
                createdAt: user.created_at,
                messageCount: Number(messageCountRow?.total || 0),
                isSelf,
                role
            }
        });

    } catch (error) {
        console.error("User profile error:", error);
        return res.status(500).json({ message: "Couldn't load user profile." });
    }
});

// ==========================================
// UPDATE PROFILE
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
            return res.status(400).json({ message: "Display name must be 30 characters or less." });
        }
        if (bio.length > 300) {
            return res.status(400).json({ message: "Bio must be 300 characters or less." });
        }

        await dbRun(
            "UPDATE users SET display_name = $1, bio = $2 WHERE id = $3",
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
// LOGOUT
// ==========================================

app.post("/api/auth/logout", (req, res) => {
    req.session.destroy((error) => {
        if (error) {
            return res.status(500).json({ message: "Couldn't log out." });
        }
        res.clearCookie("durr.sid", {
            httpOnly: true,
            sameSite: "lax",
            secure: isProduction
        });
        return res.json({ message: "Successfully logged out." });
    });
});

// ==========================================
// ADMIN ROUTES
// ==========================================

app.get("/api/admin/overview", requireAdminApi, async (_req, res) => {
    try {
        const [userCount, messageCount, users, messages] = await Promise.all([
            dbGet("SELECT COUNT(*) AS total FROM users"),
            dbGet("SELECT COUNT(*) AS total FROM messages"),
            dbAll(`SELECT id, username, created_at FROM users ORDER BY id ASC LIMIT 100`),
            dbAll(`SELECT id, author, content, created_at FROM messages ORDER BY id DESC LIMIT 100`)
        ]);
        return res.json({
            stats: { users: userCount.total, messages: messageCount.total },
            users,
            messages
        });
    } catch (error) {
        console.error("Admin overview error:", error);
        return res.status(500).json({ message: "Couldn't load the moderation dashboard." });
    }
});

app.delete("/api/admin/messages/:id", requireAdminApi, async (req, res) => {
    try {
        const messageId = Number(req.params.id);
        if (!Number.isSafeInteger(messageId) || messageId < 1) {
            return res.status(400).json({ message: "Invalid message ID." });
        }
        const result = await dbRun("DELETE FROM messages WHERE id = $1", [messageId]);
        if (result.changes === 0) {
            return res.status(404).json({ message: "That message no longer exists." });
        }
        io.emit("chat:message-deleted", { id: messageId });
        return res.json({ message: "Message deleted successfully." });
    } catch (error) {
        console.error("Admin message deletion error:", error);
        return res.status(500).json({ message: "Couldn't delete that message." });
    }
});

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

app.get("/friends/", requirePageAuth, (_req, res) => {
    res.sendFile(path.join(projectRoot, "friends", "index.html"));
});

// ==========================================
// HEALTH & STATIC
// ==========================================

app.get("/health", (_req, res) => res.json({ status: "ok" }));

app.use("/styles", express.static(path.join(projectRoot, "styles")));
app.use("/scripts", express.static(path.join(projectRoot, "scripts")));
app.use("/images", express.static(path.join(projectRoot, "images")));
app.use("/audio", express.static(path.join(projectRoot, "audio")));
app.use("/videos", express.static(path.join(projectRoot, "videos")));

app.get("/", (_req, res) => {
    res.sendFile(path.join(projectRoot, "index.html"));
});

app.use("/api", (_req, res) => {
    res.status(404).json({ message: "API endpoint not found." });
});

app.use((error, _req, res, _next) => {
    console.error("Server error:", error);
    if (res.headersSent) return;
    res.status(error.status || 500).json({ message: "An unexpected server error occurred." });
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