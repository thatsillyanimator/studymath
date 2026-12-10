"use strict";
const express = require("express");
const db = require("./database");

const MAX_AVATAR_SIZE = 512 * 1024;

function registerProfileAvatarRoutes(app, io) {
    // ==========================================
    // UPLOAD PROFILE PICTURE
    // ==========================================
    app.put(
        "/api/profile/avatar",
        express.raw({
            type: "image/webp",
            limit: MAX_AVATAR_SIZE
        }),
        (req, res) => {
            if (!req.session || !req.session.userId) {
                return res.status(401).json({
                    message: "You must be logged in."
                });
            }

            if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
                return res.status(400).json({
                    message: "No image was provided."
                });
            }

            if (req.body.length > MAX_AVATAR_SIZE) {
                return res.status(413).json({
                    message: "Your profile picture is too large."
                });
            }

            // Check that the uploaded bytes are actually WebP.
            const isWebP =
                req.body.length >= 12 &&
                req.body.toString("ascii", 0, 4) === "RIFF" &&
                req.body.toString("ascii", 8, 12) === "WEBP";

            if (!isWebP) {
                return res.status(415).json({
                    message: "Please upload a valid WebP image."
                });
            }

            db.run(
                "UPDATE users SET avatar_data = ? WHERE id = ?",
                [req.body, req.session.userId],
                function (error) {
                    if (error) {
                        console.error("Avatar upload error:", error);
                        return res.status(500).json({
                            message: "Couldn't save your profile picture."
                        });
                    }

                    if (this.changes === 0) {
                        return res.status(404).json({
                            message: "Account not found."
                        });
                    }

                    const avatarUrl = `/api/profile/avatar/${req.session.userId}?v=${Date.now()}`;

                    // Broadcast the update to all connected clients in real-time
                    if (io) {
                        io.emit("user:avatar-updated", {
                            userId: req.session.userId,
                            avatarUrl
                        });
                    }

                    return res.json({
                        message: "Profile picture updated.",
                        avatarUrl
                    });
                }
            );
        }
    );

    // ==========================================
    // GET PROFILE PICTURE
    // ==========================================
    app.get("/api/profile/avatar/:userId", (req, res) => {
        const userId = Number(req.params.userId);

        if (!Number.isSafeInteger(userId) || userId < 1) {
            return res.status(400).end();
        }

        db.get(
            "SELECT avatar_data FROM users WHERE id = ?",
            [userId],
            (error, user) => {
                if (error) {
                    console.error("Avatar retrieval error:", error);
                    return res.status(500).end();
                }

                if (!user || !user.avatar_data) {
                    return res.status(404).end();
                }

                res.set({
                    "Content-Type": "image/webp",
                    "Cache-Control": "private, max-age=3600",
                    "X-Content-Type-Options": "nosniff"
                });

                return res.send(user.avatar_data);
            }
        );
    });

    // ==========================================
    // REMOVE PROFILE PICTURE
    // ==========================================
    app.delete("/api/profile/avatar", (req, res) => {
        if (!req.session || !req.session.userId) {
            return res.status(401).json({
                message: "You must be logged in."
            });
        }

        db.run(
            "UPDATE users SET avatar_data = NULL WHERE id = ?",
            [req.session.userId],
            (error) => {
                if (error) {
                    console.error("Avatar removal error:", error);
                    return res.status(500).json({
                        message: "Couldn't remove your profile picture."
                    });
                }

                // Broadcast the removal to all connected clients in real-time
                if (io) {
                    io.emit("user:avatar-updated", {
                        userId: req.session.userId,
                        avatarUrl: null
                    });
                }

                return res.json({
                    message: "Profile picture removed."
                });
            }
        );
    });
}

module.exports = registerProfileAvatarRoutes;