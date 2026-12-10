"use strict";

const db = require("./database");

function dbGet(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (error, result) => {
            if (error) return reject(error);
            resolve(result);
        });
    });
}

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function (error) {
            if (error) return reject(error);
            resolve({ lastID: this.lastID, changes: this.changes });
        });
    });
}

async function getRole(userId) {
    const user = await dbGet("SELECT is_mod, is_banned FROM users WHERE id = ?", [userId]);
    if (!user) return null;
    if (user.is_banned) return "banned";
    if (Number(userId) === 1) return "admin";
    if (user.is_mod) return "mod";
    return "member";
}

module.exports = function registerModerationRoutes(app, io, requireLogin, ADMIN_USER_ID) {
    
    app.get("/api/staff/status", requireLogin, async (req, res) => {
        try {
            const role = await getRole(req.session.userId);
            res.json({ role });
        } catch (error) {
            console.error("Staff status error:", error);
            res.status(500).json({ message: "Failed to get staff status." });
        }
    });

    app.get("/api/staff/overview", requireLogin, async (req, res) => {
        try {
            const role = await getRole(req.session.userId);
            if (role !== "admin" && role !== "mod") {
                return res.status(403).json({ message: "Forbidden." });
            }

            // Optional search query — matches username OR display_name (case-insensitive)
            const query = typeof req.query.q === "string" ? req.query.q.trim() : "";

            let users;
            if (query) {
                const pattern = `%${query.toLowerCase()}%`;
                users = await new Promise((resolve, reject) => {
                    db.all(
                        `SELECT id, username, display_name, is_mod, is_banned
                         FROM users
                         WHERE LOWER(username) LIKE ?
                            OR LOWER(display_name) LIKE ?
                         ORDER BY id ASC`,
                        [pattern, pattern],
                        (err, rows) => {
                            if (err) reject(err);
                            else resolve(rows);
                        }
                    );
                });
            } else {
                // No limit — return every member
                users = await new Promise((resolve, reject) => {
                    db.all(
                        `SELECT id, username, display_name, is_mod, is_banned
                         FROM users
                         ORDER BY id ASC`,
                        [],
                        (err, rows) => {
                            if (err) reject(err);
                            else resolve(rows);
                        }
                    );
                });
            }

            res.json({ users });
        } catch (error) {
            console.error("Staff overview error:", error);
            res.status(500).json({ message: "Failed to load overview." });
        }
    });

    app.delete("/api/staff/messages/:id", requireLogin, async (req, res) => {
        try {
            const role = await getRole(req.session.userId);
            if (role !== "admin" && role !== "mod") {
                return res.status(403).json({ message: "Forbidden." });
            }
            const messageId = Number(req.params.id);
            if (!Number.isSafeInteger(messageId) || messageId < 1) {
                return res.status(400).json({ message: "Invalid message ID." });
            }
            await dbRun("DELETE FROM messages WHERE id = ?", [messageId]);
            io.emit("chat:message-deleted", { id: messageId });
            res.json({ message: "Message deleted." });
        } catch (error) {
            console.error("Message deletion error:", error);
            res.status(500).json({ message: "Failed to delete message." });
        }
    });

    async function moderateUser(req, res, action) {
        try {
            const actorId = req.session.userId;
            const targetId = Number(req.params.id);
            
            if (!Number.isSafeInteger(targetId) || targetId < 1) {
                return res.status(400).json({ message: "Invalid user ID." });
            }
            if (actorId === targetId) {
                return res.status(400).json({ message: "You cannot moderate yourself." });
            }
            if (targetId === 1) {
                return res.status(403).json({ message: "You cannot moderate the owner." });
            }

            const actorRole = await getRole(actorId);
            const targetUser = await dbGet("SELECT is_mod, is_banned FROM users WHERE id = ?", [targetId]);
            
            if (!targetUser) {
                return res.status(404).json({ message: "User not found." });
            }

            const targetRole = targetUser.is_banned ? "banned" : (targetUser.is_mod ? "mod" : "member");

            if (actorRole !== "admin") {
                if (action === "ban" || action === "unban" || action === "mod" || action === "unmod") {
                    return res.status(403).json({ message: "Only admins can perform this action." });
                }
                if (targetRole === "mod" || targetRole === "admin") {
                    return res.status(403).json({ message: "Mods cannot moderate other mods or admins." });
                }
            }

            if (action === "kick" || action === "ban") {
                await db.pool.query("DELETE FROM sessions WHERE sess->>'userId' = $1", [String(targetId)]);
                
                if (action === "ban") {
                    await dbRun("UPDATE users SET is_banned = TRUE WHERE id = ?", [targetId]);
                }

                const sockets = await io.fetchSockets();
                for (const socket of sockets) {
                    if (socket.data.user && String(socket.data.user.id) === String(targetId)) {
                        socket.emit("moderation:removed");
                        setTimeout(() => {
                            socket.disconnect(true);
                        }, 250);
                    }
                }
                return res.json({ message: `User ${action}ed successfully.` });
            }

            if (action === "unban") {
                if (!targetUser.is_banned) {
                    return res.status(400).json({ message: "User is not banned." });
                }
                await dbRun("UPDATE users SET is_banned = FALSE WHERE id = ?", [targetId]);
                return res.json({ message: "User unbanned successfully." });
            }

            if (action === "mod") {
                if (targetUser.is_banned) {
                    return res.status(400).json({ message: "Cannot make a banned user a mod." });
                }
                if (targetUser.is_mod) {
                    return res.status(400).json({ message: "User is already a mod." });
                }
                await dbRun("UPDATE users SET is_mod = TRUE WHERE id = ?", [targetId]);
                const sockets = await io.fetchSockets();
                for (const socket of sockets) {
                    if (socket.data.user && String(socket.data.user.id) === String(targetId)) {
                        socket.emit("moderation:role-changed");
                    }
                }
                return res.json({ message: "User made mod successfully." });
            }

            if (action === "unmod") {
                if (!targetUser.is_mod) {
                    return res.status(400).json({ message: "User is not a mod." });
                }
                await dbRun("UPDATE users SET is_mod = FALSE WHERE id = ?", [targetId]);
                const sockets = await io.fetchSockets();
                for (const socket of sockets) {
                    if (socket.data.user && String(socket.data.user.id) === String(targetId)) {
                        socket.emit("moderation:role-changed");
                    }
                }
                return res.json({ message: "Mod removed successfully." });
            }

            return res.status(400).json({ message: "Invalid action." });
        } catch (error) {
            console.error("Moderation action error:", error);
            res.status(500).json({ message: "Failed to perform moderation action." });
        }
    }

    app.post("/api/staff/users/:id/kick", requireLogin, (req, res) => moderateUser(req, res, "kick"));
    app.post("/api/staff/users/:id/ban", requireLogin, (req, res) => moderateUser(req, res, "ban"));
    app.post("/api/staff/users/:id/unban", requireLogin, (req, res) => moderateUser(req, res, "unban"));
    app.post("/api/staff/users/:id/mod", requireLogin, (req, res) => moderateUser(req, res, "mod"));
    app.post("/api/staff/users/:id/unmod", requireLogin, (req, res) => moderateUser(req, res, "unmod"));
};