"use strict";

const db = require("./database");

function getAvatarUrl(userId) {
    return userId ? `/api/profile/avatar/${userId}` : null;
}

function configureSockets(io) {
    // Track online users (must be inside configureSockets so io is in scope)
    const onlineUsers = new Map();

    function broadcastOnlineUsers() {
        // Deduplicate by user ID so the same user with multiple tabs only appears once
        const uniqueUsers = new Map();
        for (const user of onlineUsers.values()) {
            uniqueUsers.set(user.id, user);
        }
        const users = Array.from(uniqueUsers.values()).map(user => ({
            id: user.id,
            username: user.username,
            displayName: user.displayName,
            avatarUrl: getAvatarUrl(user.id)
        }));
        io.emit("chat:online-users", users);
    }

    // ==========================================
    // AUTHENTICATION
    // ==========================================
    io.use((socket, next) => {
        const session = socket.request.session;
        if (!session || !session.userId) {
            return next(new Error("Authentication required."));
        }
        db.get(
            "SELECT id, username, display_name FROM users WHERE id = ?",
            [session.userId],
            (error, user) => {
                if (error) {
                    console.error("Socket authentication error:", error);
                    return next(new Error("Authentication failed."));
                }
                if (!user) {
                    return next(new Error("Account not found."));
                }
                socket.data.user = {
                    id: user.id,
                    username: user.username,
                    displayName: user.display_name,
                    avatarUrl: getAvatarUrl(user.id)
                };
                next();
            }
        );
    });

    // ==========================================
    // CONNECTION
    // ==========================================
    io.on("connection", (socket) => {
        const user = socket.data.user;
        console.log(`${user.username} connected to Durr.`);

        // Add to online users and broadcast
        onlineUsers.set(socket.id, user);
        broadcastOnlineUsers();

        // ==========================================
        // LOAD MESSAGE HISTORY
        // ==========================================
        db.all(`
            SELECT
                m.id,
                m.author,
                m.content,
                m.created_at,
                m.reply_to_id,
                author_user.id AS author_id,
                author_user.display_name AS author_display_name,
                original.author AS reply_author,
                original.content AS reply_content,
                reply_user.display_name AS reply_display_name
            FROM messages AS m
            LEFT JOIN users AS author_user
                ON author_user.username = m.author
            LEFT JOIN messages AS original
                ON original.id = m.reply_to_id
            LEFT JOIN users AS reply_user
                ON reply_user.username = original.author
            ORDER BY m.id DESC
            LIMIT 100
        `, [], (error, rows) => {
            if (error) {
                console.error("Message history error:", error);
                socket.emit("chat:history:error", {
                    message: "Couldn't load message history."
                });
                return;
            }
            const history = rows.reverse().map(row => ({
                id: row.id,
                author: row.author,
                displayName: row.author_display_name,
                avatarUrl: getAvatarUrl(row.author_id),
                text: row.content,
                sentAt: row.created_at.includes("T")
                    ? row.created_at
                    : row.created_at.replace(" ", "T") + "Z",
                replyTo: row.reply_to_id ? {
                    id: row.reply_to_id,
                    author: row.reply_author || "Unavailable",
                    displayName: row.reply_display_name,
                    text: row.reply_content || "Original message was deleted."
                } : null
            }));
            socket.emit("chat:history", history);
        });

        // ==========================================
        // SEND MESSAGE
        // ==========================================
        socket.on("chat:send", (payload = {}, acknowledge) => {
            const respond = typeof acknowledge === "function"
                ? acknowledge
                : () => {};

            const text =
                typeof payload.text === "string"
                    ? payload.text.trim()
                    : "";

            if (!text) {
                return respond({
                    ok: false,
                    message: "Message cannot be empty."
                });
            }

            if (text.length > 2000) {
                return respond({
                    ok: false,
                    message: "Messages cannot exceed 2,000 characters."
                });
            }

            const replyId = payload.replyTo == null
                ? null
                : Number(payload.replyTo);

            if (
                replyId !== null &&
                (!Number.isSafeInteger(replyId) || replyId < 1)
            ) {
                return respond({
                    ok: false,
                    message: "Invalid reply target."
                });
            }

            // ======================================
            // SAVE MESSAGE
            // ======================================
            function saveMessage(originalMessage = null) {
                const sentAt = new Date().toISOString();
                db.run(`
                    INSERT INTO messages
                    (author, content, created_at, reply_to_id)
                    VALUES (?, ?, ?, ?)
                `, [
                    user.username,
                    text,
                    sentAt,
                    originalMessage ? originalMessage.id : null
                ], function (error) {
                    if (error) {
                        console.error("Message save error:", error);
                        return respond({
                            ok: false,
                            message: "Couldn't save your message."
                        });
                    }
                    const message = {
                        id: this.lastID,
                        author: user.username,
                        displayName: user.displayName,
                        avatarUrl: getAvatarUrl(user.id),
                        text,
                        sentAt,
                        replyTo: originalMessage ? {
                            id: originalMessage.id,
                            author: originalMessage.author,
                            displayName: originalMessage.display_name,
                            text: originalMessage.content
                        } : null
                    };
                    io.emit("chat:message", message);
                    respond({
                        ok: true,
                        id: message.id
                    });
                });
            }

            // ======================================
            // REPLY LOOKUP
            // ======================================
            if (replyId === null) {
                saveMessage();
                return;
            }
            db.get(
                `SELECT id, author, content, display_name
                 FROM messages
                 JOIN users ON users.username = messages.author
                 WHERE messages.id = ?`,
                [replyId],
                (error, originalMessage) => {
                    if (error) {
                        console.error("Reply lookup error:", error);
                        return respond({
                            ok: false,
                            message: "Couldn't find the original message."
                        });
                    }
                    if (!originalMessage) {
                        return respond({
                            ok: false,
                            message: "The message you're replying to no longer exists."
                        });
                    }
                    saveMessage(originalMessage);
                }
            );
        });

        // ==========================================
        // DISCONNECT
        // ==========================================
        socket.on("disconnect", () => {
            console.log(`${user.username} disconnected from Durr.`);
            onlineUsers.delete(socket.id);
            broadcastOnlineUsers();
        });
    });
}

module.exports = configureSockets;