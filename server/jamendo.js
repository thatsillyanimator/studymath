"use strict";

const JAMENDO_API = "https://api.jamendo.com/v3.0/tracks/";

function formatJamendoTrack(track) {
    return {
        id: String(track.id),
        title: track.name || "Unknown track",
        artist: track.artist_name || "Unknown artist",
        artwork: track.image || track.album_image || "",
        duration: Number(track.duration) || 0,
        provider: "jamendo",
        streamUrl: track.audio,
        sourceUrl: track.shareurl || track.shorturl || "",
        licenseUrl: track.license_ccurl || "",
        is_streamable: Boolean(track.audio)
    };
}

async function fetchJamendoTracks(extraParams) {
    const clientId = process.env.JAMENDO_CLIENT_ID;

    if (!clientId) {
        const error = new Error("Jamendo is not configured.");
        error.status = 503;
        throw error;
    }

    const params = new URLSearchParams({
        client_id: clientId,
        format: "json",
        limit: "30",
        type: "single albumtrack",
        audioformat: "mp32",
        include: "licenses",
        ...extraParams
    });

    const response = await fetch(`${JAMENDO_API}?${params}`, {
        signal: AbortSignal.timeout(15000)
    });

    if (!response.ok) {
        console.error("Jamendo API HTTP error:", response.status);

        const error = new Error("Jamendo HTTP error.");
        error.status = 502;
        throw error;
    }

    const result = await response.json();

    if (
        result.headers?.status !== "success" ||
        !Array.isArray(result.results)
    ) {
        console.error("Unexpected Jamendo response:", result.headers);

        const error = new Error("Unexpected Jamendo response.");
        error.status = 502;
        throw error;
    }

    return result.results
        .filter(track => track.audio)
        .map(formatJamendoTrack);
}

module.exports = function registerJamendoRoutes(app, requireLogin) {
    // ==========================================
    // SEARCH
    // ==========================================

    app.get("/api/music/jamendo/search", requireLogin, async (req, res) => {
        try {
            const query = typeof req.query.q === "string"
                ? req.query.q.trim()
                : "";

            if (!query) {
                return res.status(400).json({
                    message: "Enter a song or artist name."
                });
            }

            if (query.length > 100) {
                return res.status(400).json({
                    message: "Search query is too long."
                });
            }

            const tracks = await fetchJamendoTracks({ search: query });

            return res.json({ tracks });

        } catch (error) {
            console.error("Jamendo search error:", error.message);

            if (error.status === 503) {
                return res.status(503).json({
                    message: "Jamendo is not configured on the server yet."
                });
            }

            if (error.status === 502) {
                return res.status(502).json({
                    message: "Jamendo couldn't complete the search."
                });
            }

            return res.status(500).json({
                message: "Something went wrong while searching Jamendo."
            });
        }
    });

    // ==========================================
    // TRENDING
    // ==========================================

    app.get("/api/music/jamendo/trending", requireLogin, async (_req, res) => {
        try {
            const tracks = await fetchJamendoTracks({
                order: "popularity_week",
                limit: "24"
            });

            return res.json({ tracks });

        } catch (error) {
            console.error("Jamendo trending error:", error.message);

            if (error.status === 503) {
                return res.status(503).json({
                    message: "Jamendo is not configured on the server yet."
                });
            }

            return res.status(502).json({
                message: "Couldn't load trending Jamendo music."
            });
        }
    });
};