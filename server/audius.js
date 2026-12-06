"use strict";

const express = require("express");

const API_BASE = "https://api.audius.co/v1";

module.exports = function registerAudiusRoutes(app, requireLogin) {
    const router = express.Router();

    async function audiusRequest(endpoint) {
        const apiKey = process.env.AUDIUS_API_KEY;

        if (!apiKey) {
            throw new Error("AUDIUS_API_KEY is missing from the server environment.");
        }

        const response = await fetch(`${API_BASE}${endpoint}`, {
            headers: {
                "x-api-key": apiKey
            },
            signal: AbortSignal.timeout(15000)
        });

        if (!response.ok) {
            throw new Error(`Audius returned HTTP ${response.status}.`);
        }

        return response.json();
    }

    router.get("/trending", async (_req, res) => {
        try {
            const data = await audiusRequest("/tracks/trending?limit=24");
            res.json(data);
        } catch (error) {
            console.error("[Audius] Trending error:", error.message);

            res.status(502).json({
                message: "Couldn't load trending music."
            });
        }
    });

    router.get("/search", async (req, res) => {
        try {
            const query = String(req.query.q || "").trim();

            if (!query || query.length > 100) {
                return res.status(400).json({
                    message: "Enter a search between 1 and 100 characters."
                });
            }

            const params = new URLSearchParams({
                query,
                limit: "30"
            });

            const data = await audiusRequest(
                `/tracks/search?${params.toString()}`
            );

            res.json(data);
        } catch (error) {
            console.error("[Audius] Search error:", error.message);

            res.status(502).json({
                message: "Couldn't search Audius right now."
            });
        }
    });

    router.get("/tracks/:id/stream", async (req, res) => {
        try {
            const trackId = String(req.params.id || "");

            if (!/^[a-zA-Z0-9_-]+$/.test(trackId)) {
                return res.status(400).json({
                    message: "Invalid track ID."
                });
            }

            const apiKey = process.env.AUDIUS_API_KEY;

            if (!apiKey) {
                throw new Error("AUDIUS_API_KEY is missing.");
            }

            const upstreamUrl =
                `${API_BASE}/tracks/${encodeURIComponent(trackId)}/stream`;

            const response = await fetch(upstreamUrl, {
                headers: {
                    "x-api-key": apiKey
                },
                redirect: "manual",
                signal: AbortSignal.timeout(15000)
            });

            const location = response.headers.get("location");

            if (response.status >= 300 && response.status < 400 && location) {
                return res.redirect(302, location);
            }

            if (!response.ok) {
                throw new Error(`Audius stream returned HTTP ${response.status}.`);
            }

            res.setHeader(
                "Content-Type",
                response.headers.get("content-type") || "audio/mpeg"
            );

            res.setHeader("Cache-Control", "no-store");

            response.body.pipe(res);
        } catch (error) {
            console.error("[Audius] Stream error:", error.message);

            if (!res.headersSent) {
                res.status(502).json({
                    message: "Couldn't play this track."
                });
            }
        }
    });

    app.use("/api/music/audius", requireLogin, router);

    console.log("[Audius] API routes registered.");
};