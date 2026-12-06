"use strict";

// ==========================================
// DURR MUSIC
// Audius + Jamendo
// ==========================================

const API = {
    audius: "/api/music/audius",
    jamendo: "/api/music/jamendo"
};

// ==========================================
// ELEMENTS
// ==========================================

const audioPlayer = document.getElementById("audio-player");

const homeSection = document.getElementById("home-section");
const trendingSection = document.getElementById("trending-section");
const searchSection = document.getElementById("search-section");

const homeTracks = document.getElementById("home-tracks");
const trendingTracks = document.getElementById("trending-tracks");
const searchResults = document.getElementById("search-results");

const searchForm = document.getElementById("search-form");
const searchInput = document.getElementById("search-input");
const searchHeading = document.getElementById("search-heading");
const pageTitle = document.getElementById("page-title");

const playerTitle = document.getElementById("player-title");
const playerArtist = document.getElementById("player-artist");
const playerArtwork = document.getElementById("player-artwork");

const playButton = document.getElementById("play-button");
const previousButton = document.getElementById("previous-button");
const nextButton = document.getElementById("next-button");

const progressBar = document.getElementById("progress-bar");
const currentTimeDisplay = document.getElementById("current-time");
const durationDisplay = document.getElementById("duration");
const volumeSlider = document.getElementById("volume-slider");

const toast = document.getElementById("music-toast");

const exploreButton = document.getElementById("explore-button");

// ==========================================
// STATE
// ==========================================

let currentQueue = [];
let currentIndex = -1;

let homeLoaded = false;
let trendingLoaded = false;
let trendingTrackList = [];

let currentProviderFilter = "all";
let toastTimeout = null;

// ==========================================
// HELPERS
// ==========================================

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    })[character]);
}

function formatTime(seconds) {
    if (!Number.isFinite(Number(seconds))) {
        return "0:00";
    }

    const time = Math.max(0, Math.floor(Number(seconds)));
    const minutes = Math.floor(time / 60);
    const remainingSeconds = time % 60;

    return `${minutes}:${String(remainingSeconds).padStart(2, "0")}`;
}

function showToast(message) {
    if (!toast) return;

    toast.textContent = message;
    toast.classList.add("show");

    clearTimeout(toastTimeout);

    toastTimeout = setTimeout(() => {
        toast.classList.remove("show");
    }, 3000);
}

function setLoading(container, message = "Loading music...") {
    if (!container) return;

    container.innerHTML = `
        <div class="loading-state">
            <div class="loader"></div>
            <p>${escapeHTML(message)}</p>
        </div>
    `;
}

function setEmpty(container, message) {
    if (!container) return;

    container.innerHTML = `
        <div class="empty-state">
            <p>${escapeHTML(message)}</p>
        </div>
    `;
}

function getArtwork(track) {
    if (track.artwork && typeof track.artwork === "string") {
        return track.artwork;
    }

    if (track.artwork && typeof track.artwork === "object") {
        return (
            track.artwork["480x480"] ||
            track.artwork["150x150"] ||
            track.artwork["1000x1000"] ||
            ""
        );
    }

    return "";
}

// Alternates items from two lists: a1, b1, a2, b2, ...
// Leftovers from the longer list go at the end.
function interleave(listA, listB) {
    const result = [];
    const length = Math.max(listA.length, listB.length);

    for (let i = 0; i < length; i++) {
        if (i < listA.length) result.push(listA[i]);
        if (i < listB.length) result.push(listB[i]);
    }

    return result;
}

// ==========================================
// API REQUESTS
// ==========================================

async function requestJSON(url) {
    const response = await fetch(url, {
        credentials: "same-origin",
        headers: {
            Accept: "application/json"
        }
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
        throw new Error(
            data.message || `Request failed (${response.status})`
        );
    }

    return data;
}

async function getAudiusTrending() {
    const data = await requestJSON(`${API.audius}/trending`);
    return Array.isArray(data.data) ? data.data : [];
}

async function getJamendoTrending() {
    const data = await requestJSON(`${API.jamendo}/trending`);

    if (Array.isArray(data.tracks)) return data.tracks;
    if (Array.isArray(data.results)) return data.results;
    if (Array.isArray(data.data)) return data.data;

    return [];
}

async function searchAudius(query) {
    const data = await requestJSON(
        `${API.audius}/search?q=${encodeURIComponent(query)}`
    );

    return Array.isArray(data.data) ? data.data : [];
}

async function searchJamendo(query) {
    const data = await requestJSON(
        `${API.jamendo}/search?q=${encodeURIComponent(query)}`
    );

    // Supports either a normalized response or Jamendo's
    // regular { results: [...] } response.
    if (Array.isArray(data.tracks)) return data.tracks;
    if (Array.isArray(data.results)) return data.results;
    if (Array.isArray(data.data)) return data.data;

    return [];
}

// ==========================================
// TRACK NORMALIZATION
// ==========================================

function normalizeAudiusTrack(track) {
    if (!track || !track.id) return null;

    return {
        id: String(track.id),
        title: track.title || "Unknown Track",
        artist: track.user?.name || "Unknown Artist",
        artwork: getArtwork(track),
        duration: Number(track.duration) || 0,
        provider: "audius",
        streamUrl: null,
        attributionUrl: null,
        licenseUrl: null
    };
}

// server/jamendo.js already returns tracks in Durr's own format
// (artwork, streamUrl, sourceUrl, licenseUrl). Those names are read
// first, with Jamendo's raw field names kept as a fallback.
function normalizeJamendoTrack(track) {
    if (!track || !track.id) return null;

    return {
        id: String(track.id),
        title: track.title || track.name || "Unknown Track",
        artist: track.artist || track.artist_name || "Unknown Artist",
        artwork: track.artwork || track.album_image || track.image || "",
        duration: Number(track.duration) || 0,
        provider: "jamendo",
        streamUrl: track.streamUrl || track.audio || null,
        attributionUrl: track.sourceUrl || track.shareurl || track.url || null,
        licenseUrl: track.licenseUrl || track.license_ccurl || null
    };
}

// ==========================================
// PROVIDER FILTER
// ==========================================

function createProviderFilter() {
    if (!searchForm || document.getElementById("provider-filter")) {
        return;
    }

    const wrapper = document.createElement("div");
    wrapper.className = "provider-filter-wrapper";

    wrapper.innerHTML = `
        <label for="provider-filter">Music provider</label>
        <select id="provider-filter" class="provider-filter">
            <option value="all">All providers</option>
            <option value="audius">Audius</option>
            <option value="jamendo">Jamendo</option>
        </select>
    `;

    searchForm.insertAdjacentElement("afterend", wrapper);

    const filter = document.getElementById("provider-filter");

    filter.addEventListener("change", () => {
        currentProviderFilter = filter.value;

        // Re-render whichever lists already have data.
        if (trendingLoaded) {
            renderTrendingViews();
        }

        if (searchResults._musicTracks) {
            renderTrackGrid(searchResults, searchResults._musicTracks);
        }
    });
}

// ==========================================
// TRACK DISPLAY
// ==========================================

function getProviderLabel(provider) {
    return provider === "jamendo" ? "Jamendo" : "Audius";
}

// Markup matches the classes styled in styles/music.css:
// .track-card, .track-artwork, .track-artwork-placeholder,
// .track-play-overlay, .track-card h3, .track-card p
function trackCardHTML(track, index) {
    const artwork = getArtwork(track);
    const image = artwork
        ? `<img src="${escapeHTML(artwork)}" alt="" loading="lazy">`
        : `<div class="track-artwork-placeholder">♫</div>`;

    return `
        <article
            class="track-card"
            data-play-index="${index}"
            tabindex="0"
            role="button"
            aria-label="Play ${escapeHTML(track.title)} by ${escapeHTML(track.artist)}"
        >
            <div class="track-artwork">
                ${image}
                <div class="track-play-overlay"><span>▶</span></div>
            </div>

            <h3 title="${escapeHTML(track.title)}">${escapeHTML(track.title)}</h3>
            <p>${escapeHTML(track.artist)}</p>
            <p>${getProviderLabel(track.provider)}</p>
        </article>
    `;
}

function renderTrackGrid(container, tracks) {
    if (!container) return;

    container._musicTracks = tracks;

    const filteredTracks = tracks.filter(track =>
        currentProviderFilter === "all" ||
        track.provider === currentProviderFilter
    );

    if (!filteredTracks.length) {
        setEmpty(container, "No tracks found.");
        return;
    }

    container.innerHTML = filteredTracks.map((track, index) =>
        trackCardHTML(track, index)
    ).join("");

    // If an artwork image fails to load, swap in the placeholder.
    container.querySelectorAll(".track-artwork img").forEach(image => {
        image.addEventListener("error", () => {
            const placeholder = document.createElement("div");
            placeholder.className = "track-artwork-placeholder";
            placeholder.textContent = "♫";
            image.replaceWith(placeholder);
        }, { once: true });
    });

    container.querySelectorAll("[data-play-index]").forEach(card => {
        const play = () => {
            const index = Number(card.dataset.playIndex);
            playTrackQueue(filteredTracks, index);
        };

        card.addEventListener("click", play);

        card.addEventListener("keydown", event => {
            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                play();
            }
        });
    });
}

// ==========================================
// HOME AND TRENDING
// ==========================================

// Trending shows every track. Home applies the provider filter first,
// then takes the first 8, so filtering doesn't leave Home half empty.
function renderTrendingViews() {
    renderTrackGrid(trendingTracks, trendingTrackList);

    const filteredForHome = trendingTrackList.filter(track =>
        currentProviderFilter === "all" ||
        track.provider === currentProviderFilter
    );

    renderTrackGrid(homeTracks, filteredForHome.slice(0, 8));
}

async function loadTrending() {
    if (trendingLoaded) return;

    setLoading(trendingTracks);
    setLoading(homeTracks);

    const results = await Promise.allSettled([
        getAudiusTrending(),
        getJamendoTrending()
    ]);

    const audiusResult = results[0];
    const jamendoResult = results[1];

    const audiusTracks = audiusResult.status === "fulfilled"
        ? audiusResult.value.map(normalizeAudiusTrack).filter(Boolean)
        : [];

    const jamendoTracks = jamendoResult.status === "fulfilled"
        ? jamendoResult.value.map(normalizeJamendoTrack).filter(Boolean)
        : [];

    if (audiusResult.status === "rejected") {
        console.error("[Durr Music] Audius trending error:", audiusResult.reason);
    }

    if (jamendoResult.status === "rejected") {
        console.error("[Durr Music] Jamendo trending error:", jamendoResult.reason);
    }

    const tracks = interleave(audiusTracks, jamendoTracks);

    if (!tracks.length) {
        setEmpty(
            trendingTracks,
            "Couldn't load trending music. Try again in a moment."
        );

        setEmpty(
            homeTracks,
            "Music couldn't load. Please try again."
        );

        return;
    }

    trendingTrackList = tracks;
    trendingLoaded = true;
    homeLoaded = true;

    renderTrendingViews();

    if (
        audiusResult.status === "rejected" ||
        jamendoResult.status === "rejected"
    ) {
        showToast("Some music providers couldn't be reached.");
    }
}

// ==========================================
// SEARCH
// ==========================================

async function searchMusic(query) {
    const cleanQuery = String(query || "").trim();

    if (!cleanQuery) {
        showToast("Enter something to search for.");
        return;
    }

    showSection("search");

    if (searchHeading) {
        searchHeading.textContent = `Results for "${cleanQuery}"`;
    }

    if (pageTitle) {
        pageTitle.textContent = "Search";
    }

    setLoading(searchResults, "Searching Audius and Jamendo...");

    const results = await Promise.allSettled([
        searchAudius(cleanQuery),
        searchJamendo(cleanQuery)
    ]);

    const audiusResult = results[0];
    const jamendoResult = results[1];

    const audiusTracks = [];
    const jamendoTracks = [];

    if (audiusResult.status === "fulfilled") {
        audiusTracks.push(
            ...audiusResult.value
                .map(normalizeAudiusTrack)
                .filter(Boolean)
        );
    } else {
        console.error("[Durr Music] Audius search error:", audiusResult.reason);
    }

    if (jamendoResult.status === "fulfilled") {
        jamendoTracks.push(
            ...jamendoResult.value
                .map(normalizeJamendoTrack)
                .filter(Boolean)
        );
    } else {
        console.error("[Durr Music] Jamendo search error:", jamendoResult.reason);
    }

    const tracks = interleave(audiusTracks, jamendoTracks);

    if (!tracks.length) {
        const bothFailed =
            audiusResult.status === "rejected" &&
            jamendoResult.status === "rejected";

        setEmpty(
            searchResults,
            bothFailed
                ? "Music services are currently unavailable. Please try again."
                : "No tracks found for that search."
        );

        return;
    }

    // Search results need the same grid layout as Home and Trending.
    searchResults.classList.add("track-grid");

    renderTrackGrid(searchResults, tracks);

    if (
        audiusResult.status === "rejected" ||
        jamendoResult.status === "rejected"
    ) {
        showToast("Some music providers couldn't be reached.");
    }
}

// ==========================================
// PLAYER
// ==========================================

function updatePlayerDisplay(track) {
    if (playerTitle) {
        playerTitle.textContent = track.title;
    }

    if (playerArtist) {
        playerArtist.textContent = track.artist;
    }

    if (playerArtwork) {
        playerArtwork.src = getArtwork(track);
        playerArtwork.alt = `${track.title} artwork`;
    }

    if (playButton) {
        playButton.textContent = "Ⅱ";
    }

    showJamendoAttribution(track);
}

async function playTrackQueue(queue, index) {
    if (!Array.isArray(queue) || !queue[index]) return;

    currentQueue = queue;
    currentIndex = index;

    await playCurrentTrack();
}

async function playCurrentTrack() {
    const track = currentQueue[currentIndex];

    if (!track || !audioPlayer) return;

    updatePlayerDisplay(track);

    let streamUrl;

    if (track.provider === "audius") {
        streamUrl =
            `${API.audius}/tracks/${encodeURIComponent(track.id)}/stream`;
    } else {
        streamUrl = track.streamUrl;
    }

    if (!streamUrl) {
        showToast("This track doesn't have a playable stream.");
        return;
    }

    audioPlayer.pause();
    audioPlayer.src = streamUrl;
    audioPlayer.load();

    try {
        await audioPlayer.play();

        if (playButton) {
            playButton.textContent = "Ⅱ";
        }

        showToast(`Playing ${track.title}`);
    } catch (error) {
        console.error("[Durr Music] Playback error:", error);

        if (playButton) {
            playButton.textContent = "▶";
        }

        showToast("Couldn't play this track.");
    }
}

function togglePlayback() {
    if (!audioPlayer) return;

    if (!audioPlayer.src) {
        if (currentQueue.length && currentIndex >= 0) {
            playCurrentTrack();
        } else {
            showToast("Choose a track first.");
        }

        return;
    }

    if (audioPlayer.paused) {
        audioPlayer.play().catch(error => {
            console.error("[Durr Music] Resume error:", error);
            showToast("Couldn't resume playback.");
        });
    } else {
        audioPlayer.pause();
    }
}

function playNext() {
    if (!currentQueue.length) return;

    currentIndex++;

    if (currentIndex >= currentQueue.length) {
        currentIndex = 0;
    }

    playCurrentTrack();
}

function playPrevious() {
    if (!currentQueue.length) return;

    if (audioPlayer && audioPlayer.currentTime > 3) {
        audioPlayer.currentTime = 0;
        return;
    }

    currentIndex--;

    if (currentIndex < 0) {
        currentIndex = currentQueue.length - 1;
    }

    playCurrentTrack();
}

// ==========================================
// PLAYER EVENTS
// ==========================================

if (playButton) {
    playButton.addEventListener("click", togglePlayback);
}

if (nextButton) {
    nextButton.addEventListener("click", playNext);
}

if (previousButton) {
    previousButton.addEventListener("click", playPrevious);
}

if (audioPlayer) {
    audioPlayer.addEventListener("play", () => {
        if (playButton) playButton.textContent = "Ⅱ";
    });

    audioPlayer.addEventListener("pause", () => {
        if (playButton) playButton.textContent = "▶";
    });

    audioPlayer.addEventListener("timeupdate", () => {
        if (!audioPlayer.duration) return;

        const progress =
            (audioPlayer.currentTime / audioPlayer.duration) * 100;

        if (progressBar) {
            progressBar.value = progress;
        }

        if (currentTimeDisplay) {
            currentTimeDisplay.textContent =
                formatTime(audioPlayer.currentTime);
        }
    });

    audioPlayer.addEventListener("loadedmetadata", () => {
        if (durationDisplay) {
            durationDisplay.textContent =
                formatTime(audioPlayer.duration);
        }

        if (progressBar) {
            progressBar.value = 0;
        }
    });

    audioPlayer.addEventListener("ended", playNext);

    audioPlayer.addEventListener("error", () => {
        showToast("There was a problem loading this track.");
        if (playButton) playButton.textContent = "▶";
    });
}

if (progressBar && audioPlayer) {
    progressBar.addEventListener("input", () => {
        if (!audioPlayer.duration) return;

        audioPlayer.currentTime =
            (Number(progressBar.value) / 100) * audioPlayer.duration;
    });
}

if (volumeSlider && audioPlayer) {
    audioPlayer.volume = Number(volumeSlider.value) || 1;

    volumeSlider.addEventListener("input", () => {
        audioPlayer.volume = Number(volumeSlider.value);
    });
}

// ==========================================
// JAMENDO ATTRIBUTION
// ==========================================

function showJamendoAttribution(track) {
    let attribution = document.getElementById("jamendo-attribution");

    if (!attribution) {
        attribution = document.createElement("div");
        attribution.id = "jamendo-attribution";
        attribution.className = "jamendo-attribution";

        const player = document.getElementById("music-player");

        if (player) {
            player.appendChild(attribution);
        }
    }

    if (!track || track.provider !== "jamendo") {
        attribution.hidden = true;
        attribution.innerHTML = "";
        return;
    }

    attribution.hidden = false;

    const trackLink = track.attributionUrl
        ? `<a href="${escapeHTML(track.attributionUrl)}" target="_blank" rel="noopener noreferrer">View track on Jamendo</a>`
        : "";

    const licenseLink = track.licenseUrl
        ? `<a href="${escapeHTML(track.licenseUrl)}" target="_blank" rel="noopener noreferrer">View license</a>`
        : "";

    attribution.innerHTML = `
        <span>
            Music: <strong>${escapeHTML(track.title)}</strong>
            by <strong>${escapeHTML(track.artist)}</strong>
        </span>
        <span>Source: <strong>Jamendo</strong></span>
        <span>${trackLink}</span>
        <span>${licenseLink}</span>
    `;
}

// ==========================================
// NAVIGATION
// ==========================================

function showSection(sectionName) {
    const sections = {
        home: homeSection,
        trending: trendingSection,
        search: searchSection
    };

    // The HTML uses class="hidden" (display: none !important in music.css),
    // so the class has to be toggled. Setting section.hidden alone
    // does not remove it.
    Object.entries(sections).forEach(([name, section]) => {
        if (section) {
            section.classList.toggle("hidden", name !== sectionName);
        }
    });

    if (pageTitle) {
        const titles = {
            home: "Music",
            trending: "Trending",
            search: "Search"
        };

        pageTitle.textContent = titles[sectionName] || "Music";
    }

    document.querySelectorAll("[data-view]").forEach(button => {
        button.classList.toggle(
            "active",
            button.dataset.view === sectionName
        );
    });

    if (sectionName === "home" || sectionName === "trending") {
        loadTrending();
    }
}

document.querySelectorAll("[data-view]").forEach(button => {
    button.addEventListener("click", () => {
        showSection(button.dataset.view);
    });
});

if (searchForm && searchInput) {
    searchForm.addEventListener("submit", event => {
        event.preventDefault();
        searchMusic(searchInput.value);
    });
}

if (exploreButton) {
    exploreButton.addEventListener("click", () => {
        showSection("trending");
    });
}

// ==========================================
// INITIALIZATION
// ==========================================

function initializeMusic() {
    if (!audioPlayer) {
        console.error("[Durr Music] Audio player element is missing.");
        return;
    }

    createProviderFilter();
    showSection("home");
}

initializeMusic();