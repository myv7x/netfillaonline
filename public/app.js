import { createLiquidGlass } from "/liquid-glass.js";

const STORAGE_CREDS_KEY = "netfilla_xtream_creds_v1";
const STORAGE_FAVS_KEY = "netfilla_xtream_favs_v1";
const STORAGE_HISTORY_KEY = "netfilla_xtream_history_v1";
const STORAGE_PREFS_KEY = "netfilla_xtream_prefs_v1";
const STORAGE_PROFILE_KEY = "netfilla_profile_name_v1";
const STORAGE_PROFILES_KEY = "netfilla_profiles_v1";
const STORAGE_ACTIVE_PROFILE_KEY = "netfilla_active_profile_v1";
const STORAGE_PROGRESS_KEY = "netfilla_watch_progress_v1";
const STORAGE_DOWNLOADS_KEY = "netfilla_downloads_v1";

const DOWNLOAD_CHUNK_BYTES = 1536 * 1024;
const PROFILE_THEMES = [
  { id: "crimson", bg: "#e50914", label: "Cinema Red" },
  { id: "cobalt", bg: "#2563eb", label: "Electric Blue" },
  { id: "emerald", bg: "#16a34a", label: "Studio Green" },
  { id: "amber", bg: "#d97706", label: "Classic Amber" },
  { id: "violet", bg: "#7c3aed", label: "Night Violet" }
];

const PAGE_SIZE = 42;

function readJsonStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJsonStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

// Clear any legacy client-side credential storage so credentials remain backend-only
try {
  localStorage.removeItem(STORAGE_CREDS_KEY);
} catch {
  // ignore
}

const savedPrefs = readJsonStorage(STORAGE_PREFS_KEY, {});

function initializeProfilesState() {
  let list = readJsonStorage(STORAGE_PROFILES_KEY, null);
  const legacyName = (() => {
    try {
      return (localStorage.getItem(STORAGE_PROFILE_KEY) || "").trim();
    } catch {
      return "";
    }
  })();
  if (!Array.isArray(list) || !list.length) {
    list = [
      { id: "p1", name: legacyName || "NetFilla", color: "#e50914" },
      { id: "p2", name: "Guest", color: "#2563eb" }
    ];
    writeJsonStorage(STORAGE_PROFILES_KEY, list);
  }
  let activeId = "";
  try {
    activeId = localStorage.getItem(STORAGE_ACTIVE_PROFILE_KEY) || "";
  } catch {
    activeId = "";
  }
  if (!list.some((p) => p.id === activeId)) {
    activeId = list[0].id;
  }
  return { list, activeId };
}

const initialProfiles = initializeProfilesState();
const activeProfileInit = initialProfiles.list.find((p) => p.id === initialProfiles.activeId) || initialProfiles.list[0];

function profileKey(baseKey, pid) {
  return !pid || pid === "p1" ? baseKey : `${baseKey}__${pid}`;
}

const state = {
  configured: false,
  profiles: initialProfiles.list,
  activeProfileId: initialProfiles.activeId,
  profileName: activeProfileInit?.name || "NetFilla",
  categories: {
    liveCategories: [],
    vodCategories: [],
    seriesCategories: []
  },
  counts: {
    movies: 0,
    series: 0,
    liveChannels: 0
  },
  homePreview: {
    trendingMovies: [],
    internetTrending: [],
    latestMovies: [],
    topSeries: []
  },
  viewPaging: {
    vod: { offset: 0, total: 0, hasMore: false, loading: false, seq: 0 },
    series: { offset: 0, total: 0, hasMore: false, loading: false, seq: 0 },
    live: { offset: 0, total: 0, hasMore: false, loading: false, seq: 0 }
  },
  dirtyTabs: new Set(["home", "movies", "series", "livetv"]),
  favorites: readJsonStorage(profileKey(STORAGE_FAVS_KEY, initialProfiles.activeId), []),
  history: readJsonStorage(profileKey(STORAGE_HISTORY_KEY, initialProfiles.activeId), []),
  progressMap: readJsonStorage(profileKey(STORAGE_PROGRESS_KEY, initialProfiles.activeId), {}),
  downloads: readJsonStorage(STORAGE_DOWNLOADS_KEY, []),
  liveViewMode: savedPrefs.liveViewMode === "list" ? "list" : "grid",
  playerMode:
    savedPrefs.playerEngine === "classic" || savedPrefs.playerEngine === "pro" || savedPrefs.playerEngine === "movi"
      ? savedPrefs.playerEngine
      : "movi",
  activeTab: "home",
  moviesCat: "ALL",
  moviesQuery: "",
  moviesSort: "default",
  seriesCat: "ALL",
  seriesQuery: "",
  seriesSort: "default",
  liveCat: "ALL",
  liveSearch: "",
  heroIndex: 0,
  heroItems: [],
  detailItem: null,
  detailEpisodes: [],
  detailActiveSeason: null,
  hlsInstance: null,
  artInstance: null,
  moviInstance: null,
  moviLoadPromise: null,
  localBlobUrl: "",
  currentPlayContext: null,
  externalSubUrls: [],
  externalSubs: [],
  activeExternalSubIdx: -1,
  playbackSpeed: 1,
  vlcAvailable: false,
  syncId: 0,
  syncingSection: null,
  syncingSections: new Set()
};

const activeDownloadAbort = new Map();
const glassInstances = [];

const el = {
  globalLoader: document.getElementById("global-loader"),
  loaderSubtitle: document.getElementById("loader-subtitle"),
  statusScreen: document.getElementById("status-screen"),
  statusScreenTitle: document.getElementById("status-screen-title"),
  statusScreenMessage: document.getElementById("status-screen-message"),
  statusRetryBtn: document.getElementById("status-retry-btn"),
  mainApp: document.getElementById("main-app"),
  appHeader: document.getElementById("app-header"),
  headerSearchGlass: document.getElementById("header-search-glass"),
  headerProfileAvatar: document.getElementById("header-profile-avatar"),
  headerAccountLabel: document.getElementById("header-account-label"),
  headerSearchBtn: document.getElementById("header-search-btn"),
  headerAccountBtn: document.getElementById("header-account-btn"),
  syncBanner: document.getElementById("sync-banner"),
  syncBannerText: document.getElementById("sync-banner-text"),
  homeHeroImg: document.getElementById("home-hero-img"),
  homeHeroBadge: document.getElementById("home-hero-badge"),
  homeHeroTitle: document.getElementById("home-hero-title"),
  homeHeroSub: document.getElementById("home-hero-sub"),
  homeHeroPlay: document.getElementById("home-hero-play"),
  homeHeroPlayLabel: document.getElementById("home-hero-play-label"),
  homeHeroDownload: document.getElementById("home-hero-download"),
  homeHeroInfo: document.getElementById("home-hero-info"),
  homeHeroMylist: document.getElementById("home-hero-mylist"),
  heroSwitcher: document.getElementById("hero-switcher"),
  heroPrevBtn: document.getElementById("hero-prev-btn"),
  heroNextBtn: document.getElementById("hero-next-btn"),
  heroDots: document.getElementById("hero-dots"),
  continueWatchingContainer: document.getElementById("continue-watching-container"),
  historyGrid: document.getElementById("history-grid"),
  homeTop10Container: document.getElementById("home-top10-container"),
  homeTop10Grid: document.getElementById("home-top10-grid"),
  homeInternetTrendingContainer: document.getElementById("home-internet-trending-container"),
  homeInternetTrendingGrid: document.getElementById("home-internet-trending-grid"),
  internetTrendingBadge: document.getElementById("internet-trending-badge"),
  homeMoviesContainer: document.getElementById("home-movies-container"),
  homeMoviesGrid: document.getElementById("home-movies-grid"),
  moviesCount: document.getElementById("movies-count"),
  moviesFilterInput: document.getElementById("movies-filter-input"),
  moviesSortSelect: document.getElementById("movies-sort-select"),
  moviesTabs: document.getElementById("movies-tabs"),
  moviesGrid: document.getElementById("movies-grid"),
  moviesEmpty: document.getElementById("movies-empty"),
  moviesLoader: document.getElementById("movies-loader"),
  moviesSentinel: document.getElementById("movies-sentinel"),
  seriesCount: document.getElementById("series-count"),
  seriesFilterInput: document.getElementById("series-filter-input"),
  seriesSortSelect: document.getElementById("series-sort-select"),
  seriesTabs: document.getElementById("series-tabs"),
  seriesGrid: document.getElementById("series-grid"),
  seriesEmpty: document.getElementById("series-empty"),
  seriesLoader: document.getElementById("series-loader"),
  seriesSentinel: document.getElementById("series-sentinel"),
  livetvCount: document.getElementById("livetv-count"),
  livetvTabs: document.getElementById("livetv-tabs"),
  livetvGrid: document.getElementById("livetv-grid"),
  livetvEmpty: document.getElementById("livetv-empty"),
  livetvSentinel: document.getElementById("livetv-sentinel"),
  livetvSearchInput: document.getElementById("livetv-search-input"),
  livetvGridBtn: document.getElementById("livetv-grid-btn"),
  livetvListBtn: document.getElementById("livetv-list-btn"),
  searchGlassStage: document.getElementById("search-glass-stage"),
  searchBackBtn: document.getElementById("search-back-btn"),
  searchInput: document.getElementById("search-input"),
  searchResultsMeta: document.getElementById("search-results-meta"),
  searchGrid: document.getElementById("search-grid"),
  myListSubtitle: document.getElementById("my-list-subtitle"),
  myListGrid: document.getElementById("my-list-grid"),
  clearMylistBtn: document.getElementById("clear-mylist-btn"),
  downloadsSubtitle: document.getElementById("downloads-subtitle"),
  downloadsList: document.getElementById("downloads-list"),
  clearDownloadsBtn: document.getElementById("clear-downloads-btn"),
  mainBottomNav: document.getElementById("main-bottom-nav"),
  detailsModal: document.getElementById("details-modal"),
  detailBackdrop: document.getElementById("detail-backdrop"),
  closeDetailsBtn: document.getElementById("close-details-btn"),
  detailTitle: document.getElementById("detail-title"),
  detailMetadata: document.getElementById("detail-metadata"),
  detailPlayBtn: document.getElementById("detail-play-btn"),
  detailPlayLabel: document.getElementById("detail-play-label"),
  detailDownloadBtn: document.getElementById("detail-download-btn"),
  detailDownloadLabel: document.getElementById("detail-download-label"),
  detailRestartBtn: document.getElementById("detail-restart-btn"),
  detailVlcBtn: document.getElementById("detail-vlc-btn"),
  detailMylistBtn: document.getElementById("detail-mylist-btn"),
  detailOverview: document.getElementById("detail-overview"),
  detailCast: document.getElementById("detail-cast"),
  detailDirector: document.getElementById("detail-director"),
  btnTabEpisodes: document.getElementById("btn-tab-episodes"),
  btnTabSimilar: document.getElementById("btn-tab-similar"),
  tabContentEpisodes: document.getElementById("tab-content-episodes"),
  tabContentSimilar: document.getElementById("tab-content-similar"),
  playerModal: document.getElementById("player-modal"),
  playerBackBtn: document.getElementById("player-back-btn"),
  playerTitle: document.getElementById("player-title"),
  playerSubtitle: document.getElementById("player-subtitle"),
  playerModeMovi: document.getElementById("player-mode-movi"),
  playerModeClassic: document.getElementById("player-mode-classic"),
  playerModePro: document.getElementById("player-mode-pro"),
  playerAudioSelect: document.getElementById("player-audio-select"),
  playerSubSelect: document.getElementById("player-sub-select"),
  playerSubFileBtn: document.getElementById("player-sub-file-btn"),
  playerSubFileInput: document.getElementById("player-sub-file-input"),
  playerQualitySelect: document.getElementById("player-quality-select"),
  playerPrevBtn: document.getElementById("player-prev-btn"),
  playerNextBtn: document.getElementById("player-next-btn"),
  playerDownloadBtn: document.getElementById("player-download-btn"),
  playerVlcBtn: document.getElementById("player-vlc-btn"),
  playerOutplayerBtn: document.getElementById("player-outplayer-btn"),
  playerCopyUrlBtn: document.getElementById("player-copy-url-btn"),
  closePlayerBtn: document.getElementById("close-player-btn"),
  playerErrorBanner: document.getElementById("player-error-banner"),
  playerErrorText: document.getElementById("player-error-text"),
  playerRetryBtn: document.getElementById("player-retry-btn"),
  playerVlcFallbackBtn: document.getElementById("player-vlc-fallback-btn"),
  playerCopyFallbackBtn: document.getElementById("player-copy-fallback-btn"),
  playerStage: document.getElementById("player-stage"),
  playerBufferSpinner: document.getElementById("player-buffer-spinner"),
  artContainer: document.getElementById("artplayer-container"),
  moviContainer: document.getElementById("movi-container"),
  video: document.getElementById("video-player"),
  accountModal: document.getElementById("account-modal"),
  profileSwitcherGrid: document.getElementById("profile-switcher-grid"),
  profileOpenMylistBtn: document.getElementById("profile-open-mylist-btn"),
  profileMylistCount: document.getElementById("profile-mylist-count"),
  profileOpenDownloadsBtn: document.getElementById("profile-open-downloads-btn"),
  profileDownloadsCount: document.getElementById("profile-downloads-count"),
  profileAddBtn: document.getElementById("profile-add-btn"),
  profileNameForm: document.getElementById("profile-name-form"),
  profileNameInput: document.getElementById("profile-name-input"),
  accountSummary: document.getElementById("account-summary"),
  accountRefreshBtn: document.getElementById("account-refresh-btn"),
  accountClearHistoryBtn: document.getElementById("account-clear-history-btn")
};

function isSafeMediaUrl(raw) {
  if (typeof raw !== "string") return false;
  if (raw.startsWith("/api/play/")) return true;
  try {
    const u = new URL(raw);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

function isSafeImageUrl(raw) {
  if (typeof raw !== "string") return false;
  try {
    const u = new URL(raw);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

function itemKey(item) {
  return `${item.mediaType}:${item.id || item.url}`;
}

function isSaved(item) {
  const key = itemKey(item);
  return state.favorites.some((f) => itemKey(f) === key);
}

function getActiveProfile() {
  return state.profiles.find((p) => p.id === state.activeProfileId) || state.profiles[0] || { id: "p1", name: "NetFilla", color: "#e50914" };
}

function createNetflixSmileSvg(size = 22) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 36 36" fill="none" aria-hidden="true">
    <circle cx="11.5" cy="13" r="2.2" fill="#fff"/>
    <circle cx="24.5" cy="13" r="2.2" fill="#fff"/>
    <path d="M9.5 21.5c2.6 3.5 6.4 4.8 9.8 4.4 3.2-.4 6-1.8 7.8-4.4" stroke="#fff" stroke-width="2.6" stroke-linecap="square"/>
  </svg>`;
}

function toggleSaved(item) {
  if (!item) return;
  const key = itemKey(item);
  const exists = state.favorites.some((f) => itemKey(f) === key);
  if (exists) {
    state.favorites = state.favorites.filter((f) => itemKey(f) !== key);
  } else {
    state.favorites.unshift(item);
  }
  writeJsonStorage(profileKey(STORAGE_FAVS_KEY, state.activeProfileId), state.favorites);
}

function addHistory(item) {
  if (!item) return;
  const key = itemKey(item);
  state.history = [item, ...state.history.filter((h) => itemKey(h) !== key)].slice(0, 20);
  writeJsonStorage(profileKey(STORAGE_HISTORY_KEY, state.activeProfileId), state.history);
  renderHistory();
}

function saveWatchProgress(mediaKey, position, duration) {
  if (!mediaKey || !Number.isFinite(position) || position < 0) return;
  const dur = Number.isFinite(duration) && duration > 0 ? duration : 0;
  if (dur > 0 && position >= dur - 20) {
    delete state.progressMap[mediaKey];
  } else {
    state.progressMap[mediaKey] = {
      position: Math.floor(position),
      duration: Math.floor(dur)
    };
  }
  writeJsonStorage(profileKey(STORAGE_PROGRESS_KEY, state.activeProfileId), state.progressMap);
}

function switchActiveProfile(profileId) {
  const target = state.profiles.find((p) => p.id === profileId);
  if (!target) return;
  state.activeProfileId = target.id;
  state.profileName = target.name;
  try {
    localStorage.setItem(STORAGE_ACTIVE_PROFILE_KEY, target.id);
    localStorage.setItem(STORAGE_PROFILE_KEY, target.name);
  } catch {
    // ignore storage errors
  }
  state.favorites = readJsonStorage(profileKey(STORAGE_FAVS_KEY, target.id), []);
  state.history = readJsonStorage(profileKey(STORAGE_HISTORY_KEY, target.id), []);
  state.progressMap = readJsonStorage(profileKey(STORAGE_PROGRESS_KEY, target.id), {});
  renderHeader();
  renderHistory();
  renderActiveHeroSlide();
  if (state.activeTab === "my-list") renderMyList();
  renderProfileModal();
}

function getWatchProgress(mediaKey) {
  if (!mediaKey) return null;
  const p = state.progressMap?.[mediaKey];
  return p && Number.isFinite(p.position) && p.position > 0 ? p : null;
}

function isIosDevice() {
  const ua = navigator.userAgent || "";
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function canLaunchExternalPlayer() {
  return Boolean(state.vlcAvailable || isIosDevice());
}

function getActiveVideoEl() {
  return state.moviInstance || state.artInstance?.video || el.video;
}

function destroyHls() {
  if (state.hlsInstance) {
    state.hlsInstance.destroy();
    state.hlsInstance = null;
  }
}

function destroyArtplayer() {
  if (state.artInstance) {
    try {
      state.artInstance.destroy(false);
    } catch {
      // ignore teardown errors
    }
    state.artInstance = null;
  }
  if (el.artContainer) {
    el.artContainer.textContent = "";
  }
}

function destroyMovi() {
  if (state.moviInstance) {
    const inst = state.moviInstance;
    state.moviInstance = null;
    try {
      inst.pause?.();
    } catch {
      // ignore pause error
    }
    try {
      inst.player?.destroy?.();
    } catch {
      // ignore player destroy error
    }
    try {
      inst.remove();
    } catch {
      // ignore remove error
    }
  }
  if (el.moviContainer) {
    el.moviContainer.textContent = "";
  }
}

function ensureMoviLoaded() {
  if (typeof window !== "undefined" && window.customElements?.get("movi-player")) {
    return Promise.resolve(true);
  }
  if (state.moviLoadPromise) return state.moviLoadPromise;
  state.moviLoadPromise = new Promise((resolve) => {
    const existing = document.querySelector('script[data-movi-bundle="1"]');
    if (existing) {
      existing.addEventListener("load", () => resolve(Boolean(window.customElements?.get("movi-player"))), { once: true });
      existing.addEventListener("error", () => {
        state.moviLoadPromise = null;
        resolve(false);
      }, { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = "/vendor/movi-player/element.slim.global.js";
    script.async = true;
    script.dataset.moviBundle = "1";
    script.addEventListener("load", () => {
      resolve(Boolean(window.customElements?.get("movi-player")));
    }, { once: true });
    script.addEventListener("error", () => {
      state.moviLoadPromise = null;
      resolve(false);
    }, { once: true });
    document.head.appendChild(script);
  });
  return state.moviLoadPromise;
}

function looksLikeHls(url) {
  const clean = String(url || "").split("?")[0].split("#")[0].toLowerCase();
  return clean.endsWith(".m3u8") || clean.endsWith(".m3u") || String(url).toLowerCase().includes("m3u8");
}

function showPlayerError(msg) {
  el.playerErrorText.textContent = msg;
  el.playerVlcFallbackBtn.classList.toggle("hidden", !canLaunchExternalPlayer());
  el.playerVlcFallbackBtn.textContent = isIosDevice() ? "Open in VLC (iOS)" : "Open in VLC";
  el.playerErrorBanner.classList.remove("hidden");
}

function hidePlayerError() {
  el.playerErrorBanner.classList.add("hidden");
  el.playerErrorText.textContent = "";
}

function setSyncBanner(message) {
  if (!message) {
    el.syncBanner.classList.add("hidden");
    el.syncBanner.classList.remove("flex");
    el.syncBannerText.textContent = "";
  } else {
    el.syncBannerText.textContent = message;
    el.syncBanner.classList.remove("hidden");
    el.syncBanner.classList.add("flex");
  }
}

function isNativeApkApp() {
  return Boolean(window.NetFillaNative && typeof window.NetFillaNative.openPlayer === "function");
}

async function openInVlc(url, title) {
  if (!isSafeMediaUrl(url)) return;
  if (isIosDevice() && !state.vlcAvailable) {
    const absUrl = new URL(url, window.location.origin).toString();
    window.location.href = `vlc-x-callback://x-callback-url/stream?url=${encodeURIComponent(absUrl)}`;
    return;
  }
  try {
    const res = await fetch("/api/open-vlc", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, title })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || "Failed to launch VLC.");
    }
  } catch (err) {
    alert(err.message);
  }
}

function openInOutplayer(url) {
  if (!isSafeMediaUrl(url)) return;
  const absUrl = new URL(url, window.location.origin).toString();
  window.location.href = `outplayer://play?url=${encodeURIComponent(absUrl)}`;
}

function formatClock(sec) {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

function convertSrtToVtt(srtText) {
  const clean = String(srtText || "")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
  const lines = clean.split("\n").map((line) =>
    /^\s*\d{2}:\d{2}:\d{2},\d{3}\s*-->/.test(line) ? line.replace(/,/g, ".") : line
  );
  return `WEBVTT\n\n${lines.join("\n")}`;
}

function clearExternalSubtitleTracks() {
  for (const url of state.externalSubUrls) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }
  state.externalSubUrls = [];
  state.externalSubs = [];
  state.activeExternalSubIdx = -1;
  for (const targetVideo of [el.video, state.artInstance?.video]) {
    if (!targetVideo) continue;
    for (const trackEl of Array.from(targetVideo.querySelectorAll("track[data-custom-sub='1']"))) {
      trackEl.remove();
    }
  }
}

function refreshAudioSelect() {
  const sel = el.playerAudioSelect;
  sel.textContent = "";
  const moviPlayer = state.moviInstance?.player;
  const moviTracks = typeof moviPlayer?.getAudioTracks === "function" ? moviPlayer.getAudioTracks() : [];
  if (state.moviInstance && moviTracks.length > 0) {
    const activeTrack =
      typeof moviPlayer.getActiveAudioTrack === "function"
        ? moviPlayer.getActiveAudioTrack()
        : moviPlayer.trackManager?.getActiveAudioTrack?.() || null;
    moviTracks.forEach((t, idx) => {
      const opt = document.createElement("option");
      opt.value = `movi:${t.id}`;
      const base = t.label || t.language || `Track ${idx + 1}`;
      const meta = [t.codec ? String(t.codec).toUpperCase() : "", t.channels ? `${t.channels}ch` : ""].filter(Boolean).join(" ");
      opt.textContent = `Audio: ${base}${meta ? ` (${meta})` : ""}`;
      if (activeTrack ? activeTrack.id === t.id : idx === 0) opt.selected = true;
      sel.appendChild(opt);
    });
    return;
  }

  const hlsTracks = state.hlsInstance?.audioTracks || [];
  if (hlsTracks.length > 0) {
    hlsTracks.forEach((t, idx) => {
      const opt = document.createElement("option");
      opt.value = `hls:${idx}`;
      opt.textContent = `Audio: ${t.name || t.lang || `Track ${idx + 1}`}`;
      if (state.hlsInstance.audioTrack === idx) opt.selected = true;
      sel.appendChild(opt);
    });
    syncArtplayerTrackSettings();
    return;
  }

  const nativeTracks = getActiveVideoEl()?.audioTracks;
  if (nativeTracks && nativeTracks.length > 0) {
    for (let i = 0; i < nativeTracks.length; i += 1) {
      const t = nativeTracks[i];
      const opt = document.createElement("option");
      opt.value = `native:${i}`;
      opt.textContent = `Audio: ${t.label || t.language || `Track ${i + 1}`}`;
      if (t.enabled) opt.selected = true;
      sel.appendChild(opt);
    }
    syncArtplayerTrackSettings();
    return;
  }

  const opt = document.createElement("option");
  opt.value = "-1";
  opt.textContent = canLaunchExternalPlayer() ? "Audio: Original (VLC for dubs)" : "Audio: Original";
  sel.appendChild(opt);
  syncArtplayerTrackSettings();
}

function refreshSubtitleSelect() {
  const sel = el.playerSubSelect;
  sel.textContent = "";
  const offOpt = document.createElement("option");
  offOpt.value = "-1";
  offOpt.textContent = "Subtitles: Off";
  sel.appendChild(offOpt);

  if (state.moviInstance) {
    const moviPlayer = state.moviInstance.player;
    const moviSubs = typeof moviPlayer?.getSubtitleTracks === "function" ? moviPlayer.getSubtitleTracks() : [];
    const activeSub =
      typeof moviPlayer?.getActiveSubtitleTrack === "function"
        ? moviPlayer.getActiveSubtitleTrack()
        : moviPlayer?.trackManager?.getActiveSubtitleTrack?.() || null;
    moviSubs.forEach((t, idx) => {
      const opt = document.createElement("option");
      opt.value = `movi:${t.id}`;
      const base = t.label || t.language || `Subtitle ${idx + 1}`;
      opt.textContent = `Sub: ${base}`;
      if (activeSub && activeSub.id === t.id) opt.selected = true;
      sel.appendChild(opt);
    });
    return;
  }

  const hlsSubs = state.hlsInstance?.subtitleTracks || [];
  hlsSubs.forEach((t, idx) => {
    const opt = document.createElement("option");
    opt.value = `hls:${idx}`;
    opt.textContent = `Sub: ${t.name || t.lang || `Track ${idx + 1}`}`;
    if (state.hlsInstance.subtitleTrack === idx) opt.selected = true;
    sel.appendChild(opt);
  });

  state.externalSubs.forEach((sub, idx) => {
    const opt = document.createElement("option");
    opt.value = `ext:${idx}`;
    opt.textContent = `Sub: ${sub.label}`;
    if (state.activeExternalSubIdx === idx) opt.selected = true;
    sel.appendChild(opt);
  });

  const textTracks = getActiveVideoEl()?.textTracks;
  if (textTracks && textTracks.length > 0) {
    for (let i = 0; i < textTracks.length; i += 1) {
      const t = textTracks[i];
      if (t.kind !== "subtitles" && t.kind !== "captions") continue;
      if ((hlsSubs.length > 0 && !t.label?.startsWith("File:")) || t.label?.startsWith("File:")) continue;
      const opt = document.createElement("option");
      opt.value = `text:${i}`;
      opt.textContent = `Sub: ${t.label || t.language || `Caption ${i + 1}`}`;
      if (t.mode === "showing") opt.selected = true;
      sel.appendChild(opt);
    }
  }
  syncArtplayerTrackSettings();
}

function syncArtplayerTrackSettings() {
  const art = state.artInstance;
  if (!art || !art.setting) return;

  const audioOptions = Array.from(el.playerAudioSelect?.options || []).map((opt) => ({
    default: opt.selected,
    html: opt.textContent.replace(/^Audio:\s*/, ""),
    val: opt.value
  }));
  const subOptions = Array.from(el.playerSubSelect?.options || []).map((opt) => ({
    default: opt.selected,
    html: opt.textContent.replace(/^Sub:\s*|^Subtitles:\s*/, ""),
    val: opt.value
  }));

  try {
    if (audioOptions.length > 0) {
      art.setting.update({
        name: "netfilla-audio",
        html: "Audio Track",
        tooltip: audioOptions.find((x) => x.default)?.html || "Original",
        selector: audioOptions,
        onSelect: (item) => {
          el.playerAudioSelect.value = item.val;
          el.playerAudioSelect.dispatchEvent(new Event("change"));
          return item.html;
        }
      });
    }
    if (subOptions.length > 0) {
      art.setting.update({
        name: "netfilla-subtitles",
        html: "Subtitles",
        tooltip: subOptions.find((x) => x.default)?.html || "Off",
        selector: subOptions,
        onSelect: (item) => {
          el.playerSubSelect.value = item.val;
          el.playerSubSelect.dispatchEvent(new Event("change"));
          return item.html;
        }
      });
    }
  } catch {
    // Ignore Artplayer setting plugin update errors if player is mid-teardown
  }
}

function refreshQualitySelect() {
  const sel = el.playerQualitySelect;
  sel.textContent = "";
  const levels = state.hlsInstance?.levels || [];
  if (levels.length <= 1) {
    sel.classList.add("hidden");
    return;
  }
  sel.classList.remove("hidden");
  const autoOpt = document.createElement("option");
  autoOpt.value = "-1";
  autoOpt.textContent = "Quality: Auto";
  sel.appendChild(autoOpt);
  levels.forEach((lvl, idx) => {
    const opt = document.createElement("option");
    opt.value = String(idx);
    opt.textContent = lvl.height ? `${lvl.height}p` : `Level ${idx + 1}`;
    if (state.hlsInstance.currentLevel === idx) opt.selected = true;
    sel.appendChild(opt);
  });
}

function syncModeButtons(mode) {
  state.playerMode = mode === "classic" || mode === "pro" ? mode : "movi";
  writeJsonStorage(STORAGE_PREFS_KEY, {
    liveViewMode: state.liveViewMode,
    playerMode: state.playerMode === "classic" ? "classic" : "pro",
    playerEngine: state.playerMode
  });
  el.playerModeMovi?.classList.toggle("active", state.playerMode === "movi");
  el.playerModeClassic.classList.toggle("active", state.playerMode === "classic");
  el.playerModePro.classList.toggle("active", state.playerMode === "pro");
}

function applyPlayerMode(mode) {
  const prevMode = state.playerMode;
  syncModeButtons(mode);
  if (
    prevMode !== state.playerMode &&
    state.currentPlayContext &&
    !el.playerModal.classList.contains("hidden")
  ) {
    const curVideo = getActiveVideoEl();
    const resumeTime = curVideo && Number.isFinite(curVideo.currentTime) ? curVideo.currentTime : 0;
    openVideoPlayer({
      ...state.currentPlayContext,
      resumeTime,
      forceEngine: state.playerMode
    });
  }
}

async function handleMoviError(activeCtx, errMsg = "") {
  if (!state.currentPlayContext || state.currentPlayContext !== activeCtx) {
    el.playerBufferSpinner.classList.add("hidden");
    return;
  }
  el.playerBufferSpinner.classList.add("hidden");

  try {
    // Always probe with GET Range bytes=0-1 (IPTV servers often reject HEAD with HTTP 520)
    const getCheck = await fetch(activeCtx.url, { headers: { Range: "bytes=0-1" } });
    if (state.currentPlayContext !== activeCtx) return;
    if (!getCheck.ok) {
      const errJson = await getCheck.json().catch(() => null);
      if (getCheck.status === 502 && !errJson?.error) {
        showPlayerError(
          "Stream proxy returned HTTP 502. Your IPTV host may be unreachable or blocking cloud proxy IPs — tap Retry, Copy Link for VLC, or run locally."
        );
      } else {
        showPlayerError(errJson?.error || `Stream server returned HTTP ${getCheck.status}. Tap Retry or Copy Link.`);
      }
      return;
    }
    await getCheck.body?.cancel?.();
  } catch {
    if (state.currentPlayContext !== activeCtx) return;
    showPlayerError("Could not reach the stream proxy. Check your connection and tap Retry or Copy Link.");
    return;
  }

  const cleanMsg = String(errMsg || "").trim();
  showPlayerError(
    cleanMsg
      ? `Movi Player: ${cleanMsg} — try Retry, switch to Artplayer / Player 1, or Copy Link.`
      : "Stream is online, but playback failed in this browser — tap Retry, switch to Artplayer, or Copy Link."
  );
}

async function handleVideoError(videoEl, activeCtx) {
  if (!state.currentPlayContext || state.currentPlayContext !== activeCtx || state.hlsInstance) {
    el.playerBufferSpinner.classList.add("hidden");
    return;
  }
  const errCode = videoEl.error?.code;
  const cleanPath = String(activeCtx.url || "").split("?")[0].toLowerCase();
  if (!state.compatRetried && errCode === 4 && cleanPath.endsWith(".mkv")) {
    state.compatRetried = true;
    const sep = activeCtx.url.includes("?") ? "&" : "?";
    const compatUrl = `${activeCtx.url}${sep}compat=webm`;
    if (state.artInstance) {
      state.artInstance.switchUrl(compatUrl);
    } else {
      videoEl.src = compatUrl;
      videoEl.play().catch(() => {});
    }
    return;
  }

  el.playerBufferSpinner.classList.add("hidden");
  if (errCode === 2) {
    showPlayerError("Stream connection interrupted while buffering. Tap Retry or Copy Link.");
    return;
  }

  try {
    // Always probe with GET Range bytes=0-1 (IPTV servers often reject HEAD with HTTP 520)
    const getCheck = await fetch(activeCtx.url, { headers: { Range: "bytes=0-1" } });
    if (state.currentPlayContext !== activeCtx) return;
    if (!getCheck.ok) {
      const errJson = await getCheck.json().catch(() => null);
      if (getCheck.status === 502 && !errJson?.error) {
        showPlayerError(
          "Stream proxy returned HTTP 502. Your IPTV host may be unreachable or blocking cloud proxy IPs — tap Retry, Copy Link for VLC, or run locally."
        );
      } else {
        showPlayerError(errJson?.error || `Stream server returned HTTP ${getCheck.status}. Tap Retry or Copy Link.`);
      }
      return;
    }
    await getCheck.body?.cancel?.();
  } catch {
    if (state.currentPlayContext !== activeCtx) return;
    showPlayerError("Could not reach the stream proxy. Check your connection and tap Retry or Copy Link.");
    return;
  }

  showPlayerError(
    canLaunchExternalPlayer()
      ? (isIosDevice()
          ? "Safari cannot decode MKV/AC-3/HEVC directly — tap Open in VLC (iOS) or Outplayer above."
          : "Browser cannot decode this video/audio codec directly. Click Open in VLC.")
      : "Stream is online, but this browser cannot decode MKV/AC-3/HEVC natively — tap Copy Link to open in VLC / MX Player."
  );
}

let lastProgressSavedAt = 0;

function persistActivePlaybackProgress(force = false) {
  const ctx = state.currentPlayContext;
  if (!ctx || ctx.mediaType === "live" || !ctx.mediaKey) return;
  const now = Date.now();
  if (!force && now - lastProgressSavedAt < 4000) return;
  const v = getActiveVideoEl();
  if (!v || !Number.isFinite(v.currentTime) || v.currentTime <= 0) return;
  lastProgressSavedAt = now;
  saveWatchProgress(ctx.mediaKey, v.currentTime, v.duration);
}

function wireVideoElementEvents(videoEl) {
  videoEl.playbackRate = state.playbackSpeed;
  if (videoEl.dataset.netfillaWired === "1") return;
  videoEl.dataset.netfillaWired = "1";

  videoEl.addEventListener("loadedmetadata", () => {
    const resumeTime = state.pendingResumeTime || 0;
    state.pendingResumeTime = 0;
    if (resumeTime > 0 && Number.isFinite(videoEl.duration) && resumeTime < videoEl.duration) {
      videoEl.currentTime = resumeTime;
    }
    refreshAudioSelect();
    refreshSubtitleSelect();
    setTimeout(() => {
      refreshAudioSelect();
      refreshSubtitleSelect();
    }, 900);
  });
  videoEl.addEventListener("timeupdate", () => persistActivePlaybackProgress(false));
  videoEl.addEventListener("pause", () => persistActivePlaybackProgress(true));
  videoEl.addEventListener("ratechange", () => {
    state.playbackSpeed = videoEl.playbackRate || 1;
  });
  videoEl.addEventListener("waiting", () => el.playerBufferSpinner.classList.remove("hidden"));
  videoEl.addEventListener("playing", () => el.playerBufferSpinner.classList.add("hidden"));
  videoEl.addEventListener("canplay", () => el.playerBufferSpinner.classList.add("hidden"));
  videoEl.addEventListener("error", () => {
    handleVideoError(videoEl, state.currentPlayContext);
  });
  if (videoEl.audioTracks && typeof videoEl.audioTracks.addEventListener === "function") {
    videoEl.audioTracks.addEventListener("addtrack", refreshAudioSelect);
    videoEl.audioTracks.addEventListener("change", refreshAudioSelect);
  }
  if (videoEl.textTracks && typeof videoEl.textTracks.addEventListener === "function") {
    videoEl.textTracks.addEventListener("addtrack", refreshSubtitleSelect);
    videoEl.textTracks.addEventListener("change", refreshSubtitleSelect);
  }
}

function attachHlsStream(videoEl, streamUrl, art = null) {
  const HlsCtor = window.Hls;
  if (HlsCtor && HlsCtor.isSupported()) {
    destroyHls();
    const hls = new HlsCtor({ enableWorker: true, lowLatencyMode: true });
    state.hlsInstance = hls;
    if (art) art.hls = hls;

    hls.on(HlsCtor.Events.MANIFEST_PARSED, () => {
      refreshAudioSelect();
      refreshSubtitleSelect();
      refreshQualitySelect();
      videoEl.play().catch(() => {});
    });
    hls.on(HlsCtor.Events.AUDIO_TRACKS_UPDATED, refreshAudioSelect);
    hls.on(HlsCtor.Events.AUDIO_TRACK_SWITCHED, refreshAudioSelect);
    hls.on(HlsCtor.Events.SUBTITLE_TRACKS_UPDATED, refreshSubtitleSelect);
    hls.on(HlsCtor.Events.SUBTITLE_TRACK_SWITCHED, refreshSubtitleSelect);
    hls.on(HlsCtor.Events.LEVEL_SWITCHED, refreshQualitySelect);
    hls.on(HlsCtor.Events.ERROR, (_evt, data) => {
      if (!data?.fatal) return;
      if (data.type === HlsCtor.ErrorTypes.MEDIA_ERROR) {
        hls.recoverMediaError();
        return;
      }
      el.playerBufferSpinner.classList.add("hidden");
      showPlayerError(`Playback interrupted (${data.details || "stream error"}).`);
    });
    hls.loadSource(streamUrl);
    hls.attachMedia(videoEl);
    return true;
  }
  if (videoEl.canPlayType("application/vnd.apple.mpegurl")) {
    videoEl.src = streamUrl;
    videoEl.play().catch(() => {});
    return true;
  }
  return false;
}

function mountArtOrClassic(url, isHls, activeMode) {
  el.moviContainer?.classList.add("hidden");
  const useArtplayer = activeMode === "pro" && typeof window.Artplayer === "function";

  if (useArtplayer) {
    el.video.classList.add("hidden");
    el.artContainer.classList.remove("hidden");
    // Disable Artplayer's 5x built-in reconnect loop so compat/probe error recovery does not hammer max_connections:1
    window.Artplayer.RECONNECT_TIME_MAX = 0;
    const art = new window.Artplayer({
      container: el.artContainer,
      url,
      type: isHls ? "m3u8" : "",
      theme: "#E50914",
      volume: 0.9,
      muted: false,
      autoplay: true,
      pip: true,
      setting: true,
      playbackRate: true,
      aspectRatio: true,
      flip: true,
      subtitleOffset: true,
      fullscreen: true,
      fullscreenWeb: false,
      miniProgressBar: true,
      lock: true,
      fastForward: true,
      autoOrientation: true,
      hotkey: false,
      moreVideoAttr: {
        playsInline: true,
        preload: "auto",
        crossOrigin: "anonymous"
      },
      customType: {
        m3u8: (videoEl, streamUrl, artInst) => {
          attachHlsStream(videoEl, streamUrl, artInst);
        }
      }
    });
    state.artInstance = art;
    wireVideoElementEvents(art.video);
    syncArtplayerTrackSettings();
    if (!isHls) {
      art.video.play().catch(() => {});
    }
  } else {
    el.artContainer.classList.add("hidden");
    el.video.classList.remove("hidden");
    el.video.controls = true;
    wireVideoElementEvents(el.video);
    if (isHls) {
      attachHlsStream(el.video, url);
    } else {
      el.video.src = url;
      el.video.play().catch(() => {});
    }
  }
}

async function mountMoviStream(activeCtx, resumeTime) {
  const loaded = await ensureMoviLoaded();
  if (state.currentPlayContext !== activeCtx) return;
  if (!loaded || !el.moviContainer) {
    mountArtOrClassic(activeCtx.url, looksLikeHls(activeCtx.url), "pro");
    return;
  }

  destroyHls();
  destroyArtplayer();
  destroyMovi();
  el.video.classList.add("hidden");
  el.artContainer.classList.add("hidden");
  el.moviContainer.classList.remove("hidden");

  const absWasmUrl = new URL("/vendor/movi-player/movi.wasm", window.location.origin).toString();
  const absUrl = activeCtx.localFile ? null : new URL(activeCtx.url, window.location.origin).toString();

  const moviEl = document.createElement("movi-player");
  moviEl.setAttribute("wasmurl", absWasmUrl);
  moviEl.setAttribute("controls", "");
  moviEl.setAttribute("autoplay", "");
  moviEl.setAttribute("playsinline", "");
  moviEl.setAttribute("theme", "dark");
  moviEl.setAttribute("themecolor", "#e50914");
  moviEl.setAttribute("title", activeCtx.title || "NetFilla");
  moviEl.setAttribute("subtitlepicker", "");
  moviEl.setAttribute("nohotkeys", "");
  if (resumeTime > 1) {
    moviEl.setAttribute("startat", String(Math.floor(resumeTime)));
  }

  let errorHandled = false;
  moviEl.addEventListener("loadeddata", () => {
    if (state.currentPlayContext !== activeCtx) return;
    el.playerBufferSpinner.classList.add("hidden");
    try {
      moviEl.playbackRate = state.playbackSpeed;
    } catch {
      // ignore unsupported rate
    }
    refreshAudioSelect();
    refreshSubtitleSelect();
    setTimeout(() => {
      if (state.moviInstance === moviEl) {
        refreshAudioSelect();
        refreshSubtitleSelect();
      }
    }, 900);
  });
  moviEl.addEventListener("statechange", (evt) => {
    if (state.currentPlayContext !== activeCtx) return;
    const st = String(evt?.detail || "");
    if (st === "ready" || st === "playing" || st === "paused" || st === "ended" || st === "error") {
      el.playerBufferSpinner.classList.add("hidden");
    }
  });
  moviEl.addEventListener("trackschange", () => {
    if (state.moviInstance === moviEl) {
      refreshAudioSelect();
      refreshSubtitleSelect();
    }
  });
  moviEl.addEventListener("audiotrackchange", () => {
    if (state.moviInstance === moviEl) refreshAudioSelect();
  });
  moviEl.addEventListener("subtitletrackchange", () => {
    if (state.moviInstance === moviEl) refreshSubtitleSelect();
  });
  moviEl.addEventListener("timeupdate", () => persistActivePlaybackProgress(false));
  moviEl.addEventListener("pause", () => persistActivePlaybackProgress(true));
  moviEl.addEventListener("errordisplay", (evt) => {
    if (state.currentPlayContext !== activeCtx || errorHandled) return;
    errorHandled = true;
    const msg = evt?.detail?.message || evt?.detail?.title || "";
    if (activeCtx.localFile) {
      showPlayerError(`Offline playback failed: ${msg || "Try Save File and open in VLC."}`);
      return;
    }
    handleMoviError(activeCtx, msg);
  });
  moviEl.addEventListener("error", (evt) => {
    if (state.currentPlayContext !== activeCtx || errorHandled) return;
    errorHandled = true;
    const msg = evt?.detail?.message || "";
    if (activeCtx.localFile) {
      showPlayerError(`Offline playback failed: ${msg || "Try Save File and open in VLC."}`);
      return;
    }
    handleMoviError(activeCtx, msg);
  });

  state.moviInstance = moviEl;
  el.moviContainer.appendChild(moviEl);
  // Movi renders its own built-in loading indicator, so hide the outer spinner once mounted
  el.playerBufferSpinner.classList.add("hidden");
  if (activeCtx.localFile) {
    moviEl.src = activeCtx.localFile;
  } else {
    moviEl.setAttribute("src", absUrl);
  }
  refreshAudioSelect();
  refreshSubtitleSelect();
}

function releaseLocalBlobUrl() {
  if (state.localBlobUrl) {
    try {
      URL.revokeObjectURL(state.localBlobUrl);
    } catch {
      // ignore revoke error
    }
    state.localBlobUrl = "";
  }
}

function openVideoPlayer({ title, subtitle = "", url = "", mediaType = "live", mediaKey = "", poster = "", episodeList = null, episodeIndex = -1, resumeTime = 0, forceEngine = "", localFile = null }) {
  if (!localFile && !isSafeMediaUrl(url)) {
    return;
  }
  if (!localFile && isNativeApkApp()) {
    try {
      window.NetFillaNative.openPlayer(
        JSON.stringify({
          title: title || "NetFilla",
          subtitle: subtitle || "",
          url,
          mediaType: mediaType || "movie",
          episodeList: Array.isArray(episodeList) ? episodeList : [],
          episodeIndex: Number.isInteger(episodeIndex) ? episodeIndex : -1,
          resumeMs: Math.max(0, Math.floor((resumeTime || 0) * 1000))
        })
      );
      return;
    } catch {
      // Fall back to in-page player if native bridge call fails
    }
  }
  releaseLocalBlobUrl();
  let effectiveUrl = url;
  if (localFile) {
    effectiveUrl = URL.createObjectURL(localFile);
    state.localBlobUrl = effectiveUrl;
  }

  const activeCtx = { title, subtitle, url: effectiveUrl, remoteUrl: url, mediaType, mediaKey, poster, episodeList, episodeIndex, localFile };
  state.currentPlayContext = activeCtx;
  state.compatRetried = false;
  state.pendingResumeTime = resumeTime || 0;

  hidePlayerError();
  clearExternalSubtitleTracks();
  el.playerBufferSpinner.classList.remove("hidden");
  el.playerTitle.textContent = title || "Playing";
  el.playerSubtitle.textContent = subtitle || (localFile ? "Offline Download" : "");

  const hasEpNav = Array.isArray(episodeList) && episodeIndex >= 0;
  el.playerPrevBtn.classList.toggle("hidden", !hasEpNav || episodeIndex <= 0);
  el.playerNextBtn.classList.toggle("hidden", !hasEpNav || episodeIndex >= episodeList.length - 1);
  if (el.playerDownloadBtn) {
    el.playerDownloadBtn.classList.toggle("hidden", Boolean(localFile) || mediaType === "live" || !url);
  }
  el.playerVlcBtn.classList.toggle("hidden", Boolean(localFile) || !canLaunchExternalPlayer());
  el.playerVlcBtn.textContent = isIosDevice() && !state.vlcAvailable ? "Open in VLC (iOS)" : "Open in VLC";
  el.playerOutplayerBtn.classList.toggle("hidden", Boolean(localFile) || !isIosDevice());

  el.playerModal.classList.remove("hidden");
  el.playerModal.classList.add("flex");
  syncModeButtons(state.playerMode);

  destroyHls();
  destroyArtplayer();
  destroyMovi();
  el.video.pause();
  el.video.removeAttribute("src");
  el.video.load();
  refreshAudioSelect();
  refreshSubtitleSelect();
  refreshQualitySelect();

  const isHls = !localFile && looksLikeHls(effectiveUrl);
  const chosenEngine = forceEngine || state.playerMode;
  const shouldUseMovi =
    chosenEngine === "movi" && (Boolean(forceEngine) || !(isHls && mediaType === "live"));

  if (shouldUseMovi) {
    mountMoviStream(activeCtx, resumeTime || 0);
  } else {
    const fallbackMode = chosenEngine === "classic" ? "classic" : "pro";
    mountArtOrClassic(effectiveUrl, isHls, fallbackMode);
  }
}

function closeVideoPlayer() {
  persistActivePlaybackProgress(true);
  state.currentPlayContext = null;
  destroyHls();
  destroyArtplayer();
  destroyMovi();
  releaseLocalBlobUrl();
  clearExternalSubtitleTracks();
  el.playerBufferSpinner.classList.add("hidden");
  el.video.pause();
  el.video.removeAttribute("src");
  el.video.load();
  el.playerModal.classList.add("hidden");
  el.playerModal.classList.remove("flex");
  renderHistory();
}

function createPosterCard(item, onClick) {
  const card = document.createElement("div");
  card.className = "movie-card";
  card.tabIndex = 0;
  card.addEventListener("click", onClick);
  card.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onClick();
    }
  });

  const frame = document.createElement("div");
  frame.className = "poster-frame";

  if (item.poster && isSafeImageUrl(item.poster)) {
    const img = document.createElement("img");
    img.src = item.poster;
    img.alt = item.name || "";
    img.loading = "lazy";
    img.decoding = "async";
    img.className = "w-full h-full object-cover";
    img.addEventListener("error", () => {
      img.replaceWith(createPosterFallback(item));
    });
    frame.appendChild(img);
  } else {
    frame.appendChild(createPosterFallback(item));
  }

  if (item.rating === "LIVE") {
    const livePill = document.createElement("span");
    livePill.className = "absolute top-2 left-2 bg-[#e50914] text-white text-[10px] font-bold px-1.5 py-0.5 rounded-[2px] shadow-[0_4px_10px_rgba(0,0,0,0.85)]";
    livePill.textContent = "LIVE";
    frame.appendChild(livePill);
  }

  const hoverPlay = document.createElement("div");
  hoverPlay.className = "poster-play-badge";
  const playAction = document.createElement("button");
  playAction.type = "button";
  playAction.className = "poster-action-btn poster-action-play";
  playAction.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg><span>Play</span>';
  playAction.addEventListener("click", (evt) => {
    evt.stopPropagation();
    onClick();
  });
  hoverPlay.appendChild(playAction);

  if (item.rating !== "LIVE") {
    const dlAction = document.createElement("button");
    dlAction.type = "button";
    dlAction.className = "poster-action-btn poster-action-dl";
    dlAction.title = "Download";
    dlAction.setAttribute("aria-label", `Download ${item.name || "title"}`);
    dlAction.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>';
    dlAction.addEventListener("click", (evt) => {
      evt.stopPropagation();
      startDownloadForCatalogItem(item);
    });
    hoverPlay.appendChild(dlAction);
  }
  frame.appendChild(hoverPlay);

  const caption = document.createElement("div");
  caption.className = "pt-2 px-0.5";
  const titleEl = document.createElement("div");
  titleEl.className = "text-[13px] font-medium text-zinc-200 truncate leading-snug";
  titleEl.textContent = item.name || "Untitled";
  caption.appendChild(titleEl);

  const numRating = Number(item.rating);
  const metaText = item.rating && item.rating !== "LIVE" && Number.isFinite(numRating) && numRating > 0
    ? `★ ${numRating.toFixed(1).replace(/\.0$/, "")}${item.categoryName ? ` · ${item.categoryName}` : ""}`
    : (item.categoryName || "");
  if (metaText) {
    const subEl = document.createElement("div");
    subEl.className = "text-[11px] text-zinc-500 truncate mt-0.5";
    subEl.textContent = metaText;
    caption.appendChild(subEl);
  }

  card.append(frame, caption);
  return card;
}

function createPosterFallback(item) {
  const box = document.createElement("div");
  box.className = "poster-fallback";
  const tag = document.createElement("span");
  tag.className = "text-[10px] font-semibold text-zinc-500 uppercase tracking-wider mb-1";
  tag.textContent = item.mediaType === "series" ? "Series" : item.mediaType === "live" ? "Live TV" : "Movie";
  const title = document.createElement("span");
  title.className = "text-xs font-medium text-zinc-300 line-clamp-3";
  title.textContent = item.name || "Untitled";
  box.append(tag, title);
  return box;
}

function debounce(fn, delayMs) {
  let timer = null;
  return (...args) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delayMs);
  };
}

async function browseSectionPage(section, { categoryId = "ALL", q = "", sort = "default", offset = 0, limit = PAGE_SIZE } = {}) {
  const res = await fetch("/api/catalog/browse", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ section, categoryId, q, sort, offset, limit })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Failed to load ${section}.`);
  }
  return data;
}

function renderHeader() {
  const prof = getActiveProfile();
  state.profileName = prof.name || state.profileName || "NetFilla";
  el.headerAccountLabel.textContent = state.profileName;
  if (el.headerProfileAvatar) {
    el.headerProfileAvatar.style.backgroundColor = prof.color || "#e50914";
    el.headerProfileAvatar.innerHTML = createNetflixSmileSvg(15);
  }
}

function renderHistory() {
  if (!state.history.length) {
    el.continueWatchingContainer.classList.add("hidden");
    el.historyGrid.textContent = "";
    return;
  }
  el.continueWatchingContainer.classList.remove("hidden");
  const frag = document.createDocumentFragment();
  for (const item of state.history) {
    const wrap = document.createElement("div");
    wrap.className = "min-w-[160px] w-[160px] cursor-pointer flex-shrink-0 group";
    wrap.addEventListener("click", () => {
      if (item.mediaType === "live") {
        openVideoPlayer({ title: item.name, subtitle: item.categoryName || "Live TV", url: item.url, mediaType: "live" });
      } else {
        openDetailsModal(item);
      }
    });

    const thumbBox = document.createElement("div");
    thumbBox.className = "relative w-full aspect-video rounded-md overflow-hidden border border-white/10 bg-[#131318]";
    const imgUrl = item.backdrop || item.poster || item.logo;
    if (imgUrl && isSafeImageUrl(imgUrl)) {
      const img = document.createElement("img");
      img.src = imgUrl;
      img.alt = "";
      img.loading = "lazy";
      img.decoding = "async";
      img.className = "w-full h-full object-cover opacity-85 group-hover:opacity-100 transition";
      thumbBox.appendChild(img);
    }
    const playOverlay = document.createElement("div");
    playOverlay.className = "absolute inset-0 bg-black/25 flex items-center justify-center";
    playOverlay.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" fill="white" opacity="0.9"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>';
    thumbBox.appendChild(playOverlay);

    const prog = getWatchProgress(itemKey(item));
    if (prog && prog.duration > 0) {
      const pct = Math.max(4, Math.min(100, Math.round((prog.position / prog.duration) * 100)));
      const track = document.createElement("div");
      track.className = "cw-progress-track";
      const bar = document.createElement("div");
      bar.className = "cw-progress-bar";
      bar.style.width = `${pct}%`;
      track.appendChild(bar);
      thumbBox.appendChild(track);
    }

    const label = document.createElement("p");
    label.className = "text-zinc-200 text-xs mt-1.5 font-medium truncate";
    label.textContent = item.name || "Untitled";

    wrap.append(thumbBox, label);
    frag.appendChild(wrap);
  }
  el.historyGrid.textContent = "";
  el.historyGrid.appendChild(frag);
}

function renderActiveHeroSlide() {
  const heroes = state.heroItems || [];
  const hero = heroes[state.heroIndex] || heroes[0] || null;
  if (hero) {
    el.homeHeroBadge.textContent = hero.mediaType === "series" ? "Featured Series" : "Featured Movie";
    el.homeHeroTitle.textContent = hero.name;
    const heroRating = Number(hero.rating);
    const heroRatingLabel = Number.isFinite(heroRating) && heroRating > 0 ? ` · ★ ${heroRating.toFixed(1).replace(/\.0$/, "")}` : "";
    el.homeHeroSub.textContent = `${hero.categoryName || "Featured"}${heroRatingLabel}`;
    const heroImgUrl = hero.backdrop || hero.poster;
    if (heroImgUrl && isSafeImageUrl(heroImgUrl)) {
      el.homeHeroImg.src = heroImgUrl;
      el.homeHeroImg.decoding = "async";
      el.homeHeroImg.classList.remove("hidden");
    } else {
      el.homeHeroImg.classList.add("hidden");
    }

    const savedProg = getWatchProgress(itemKey(hero));
    const resumeSec = savedProg?.position || 0;
    if (el.homeHeroPlayLabel) {
      el.homeHeroPlayLabel.textContent = resumeSec > 15 ? `Resume ${formatClock(resumeSec)}` : "Play";
    }
    el.homeHeroPlay.disabled = false;
    if (el.homeHeroDownload) el.homeHeroDownload.disabled = false;
    el.homeHeroInfo.disabled = false;
    el.homeHeroMylist.disabled = false;
    el.homeHeroMylist.textContent = isSaved(hero) ? "✓ In My List" : "+ My List";
    el.homeHeroPlay.onclick = () => {
      if (hero.mediaType === "movie" && hero.url) {
        addHistory(hero);
        openVideoPlayer({
          title: hero.name,
          subtitle: hero.categoryName || "Movie",
          url: hero.url,
          mediaType: "movie",
          mediaKey: itemKey(hero),
          resumeTime: resumeSec
        });
      } else {
        openDetailsModal(hero);
      }
    };
    if (el.homeHeroDownload) {
      el.homeHeroDownload.onclick = () => startDownloadForCatalogItem(hero);
    }
    el.homeHeroInfo.onclick = () => openDetailsModal(hero);
    el.homeHeroMylist.onclick = () => {
      toggleSaved(hero);
      el.homeHeroMylist.textContent = isSaved(hero) ? "✓ In My List" : "+ My List";
    };
  } else {
    el.homeHeroImg.classList.add("hidden");
    el.homeHeroBadge.textContent = "NetFilla";
    el.homeHeroTitle.textContent = state.syncingSection ? "Loading Your Library" : "Movies, Series & Live TV";
    el.homeHeroSub.textContent = "Browse and stream directly from your catalog.";
    if (el.homeHeroPlayLabel) el.homeHeroPlayLabel.textContent = "Play";
    el.homeHeroPlay.disabled = true;
    if (el.homeHeroDownload) el.homeHeroDownload.disabled = true;
    el.homeHeroInfo.disabled = true;
    el.homeHeroMylist.disabled = true;
  }

  if (el.heroSwitcher && el.heroDots) {
    if (heroes.length > 1) {
      el.heroSwitcher.classList.remove("hidden");
      el.heroSwitcher.classList.add("flex");
      el.heroDots.textContent = "";
      heroes.forEach((_, idx) => {
        const dot = document.createElement("button");
        dot.type = "button";
        dot.className = idx === state.heroIndex ? "hero-dot-pill active" : "hero-dot-pill";
        dot.setAttribute("aria-label", `Show slide ${idx + 1}`);
        dot.addEventListener("click", () => {
          state.heroIndex = idx;
          renderActiveHeroSlide();
        });
        el.heroDots.appendChild(dot);
      });
    } else {
      el.heroSwitcher.classList.add("hidden");
      el.heroSwitcher.classList.remove("flex");
    }
  }
}

function renderHome() {
  state.dirtyTabs.delete("home");
  renderHistory();
  const movies = state.homePreview.latestMovies || [];
  const trendingSource =
    Array.isArray(state.homePreview.trendingMovies) && state.homePreview.trendingMovies.length > 0
      ? state.homePreview.trendingMovies
      : movies;
  const top10 = trendingSource.slice(0, 10);
  const top10Ids = new Set(top10.map((m) => String(m.id)));
  const extraMovies = movies.filter((m) => !top10Ids.has(String(m.id)));

  const internetList = Array.isArray(state.homePreview.internetTrending) ? state.homePreview.internetTrending : [];
  const heroPool = [...(internetList.length ? internetList.slice(0, 3) : top10.slice(0, 4)), ...extraMovies.slice(0, 2)].slice(0, 5);
  state.heroItems = heroPool;
  if (state.heroIndex >= heroPool.length) state.heroIndex = 0;
  renderActiveHeroSlide();

  if (top10.length > 0) {
    el.homeTop10Container.classList.remove("hidden");
    const frag = document.createDocumentFragment();
    top10.forEach((movie, idx) => {
      const card = document.createElement("div");
      card.className = "flex-shrink-0 flex items-end relative cursor-pointer group";
      card.addEventListener("click", () => openDetailsModal(movie));

      const num = document.createElement("span");
      num.className = "rank-numeral";
      num.textContent = String(idx + 1);

      const imgWrap = document.createElement("div");
      imgWrap.className = "relative z-10 w-[114px] aspect-[2/3] rounded-[4px] overflow-hidden border border-white/15 bg-[#121216] shadow-[0_12px_24px_rgba(0,0,0,0.88)] group-hover:border-white/40 transition";
      if (movie.poster && isSafeImageUrl(movie.poster)) {
        const img = document.createElement("img");
        img.src = movie.poster;
        img.alt = movie.name;
        img.loading = "lazy";
        img.decoding = "async";
        img.className = "w-full h-full object-cover";
        img.addEventListener("error", () => img.replaceWith(createPosterFallback(movie)));
        imgWrap.appendChild(img);
      } else {
        imgWrap.appendChild(createPosterFallback(movie));
      }

      card.append(num, imgWrap);
      frag.appendChild(card);
    });
    el.homeTop10Grid.textContent = "";
    el.homeTop10Grid.appendChild(frag);
  } else {
    el.homeTop10Container.classList.add("hidden");
  }

  const worldwideList = internetList.length > 0 ? internetList : extraMovies.slice(0, 14);
  if (el.homeInternetTrendingContainer && el.homeInternetTrendingGrid && worldwideList.length > 0) {
    el.homeInternetTrendingContainer.classList.remove("hidden");
    if (el.internetTrendingBadge) {
      el.internetTrendingBadge.textContent = state.homePreview.internetTrendingSource === "internet" ? "Live Charts" : "Popular Now";
    }
    const frag = document.createDocumentFragment();
    for (const m of worldwideList) {
      const card = createPosterCard(m, () => openDetailsModal(m));
      card.classList.add("flex-shrink-0", "w-[132px]", "sm:w-[146px]");
      frag.appendChild(card);
    }
    el.homeInternetTrendingGrid.textContent = "";
    el.homeInternetTrendingGrid.appendChild(frag);
  } else if (el.homeInternetTrendingContainer) {
    el.homeInternetTrendingContainer.classList.add("hidden");
  }

  const latestList = (extraMovies.length >= 6 ? extraMovies : movies).slice(0, 18);
  if (latestList.length > 0) {
    el.homeMoviesContainer.classList.remove("hidden");
    const frag = document.createDocumentFragment();
    for (const m of latestList) {
      frag.appendChild(createPosterCard(m, () => openDetailsModal(m)));
    }
    el.homeMoviesGrid.textContent = "";
    el.homeMoviesGrid.appendChild(frag);
  } else {
    el.homeMoviesContainer.classList.add("hidden");
  }
}

const ACTIVE_TAB_CLS = "cat-chip-active";
const INACTIVE_TAB_CLS = "cat-chip-inactive";

function renderCategoryTabs(container, categories, activeCatId, allLabel, onSelect) {
  const sig = `${allLabel}|${categories.map((c) => `${c.id}:${c.name}`).join("|")}`;
  if (container.dataset.catSig !== sig) {
    container.dataset.catSig = sig;
    container._onSelectTab = onSelect;
    const frag = document.createDocumentFragment();
    const makeBtn = (id, name) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.dataset.catId = id;
      btn.className = activeCatId === id ? ACTIVE_TAB_CLS : INACTIVE_TAB_CLS;
      btn.textContent = name;
      btn.addEventListener("click", () => container._onSelectTab?.(id));
      return btn;
    };
    frag.appendChild(makeBtn("ALL", allLabel));
    for (const cat of categories) {
      frag.appendChild(makeBtn(cat.id, cat.name));
    }
    container.textContent = "";
    container.appendChild(frag);
  } else {
    container._onSelectTab = onSelect;
    for (const btn of container.children) {
      btn.className = btn.dataset.catId === activeCatId ? ACTIVE_TAB_CLS : INACTIVE_TAB_CLS;
    }
  }
}

async function renderPosterSection(sectionKey, reset = true) {
  const isSeries = sectionKey === "series";
  const tabKey = isSeries ? "series" : "movies";
  const tabsEl = isSeries ? el.seriesTabs : el.moviesTabs;
  const gridEl = isSeries ? el.seriesGrid : el.moviesGrid;
  const countEl = isSeries ? el.seriesCount : el.moviesCount;
  const emptyEl = isSeries ? el.seriesEmpty : el.moviesEmpty;
  const loaderEl = isSeries ? el.seriesLoader : el.moviesLoader;
  const cats = isSeries ? state.categories.seriesCategories : state.categories.vodCategories;
  const activeCat = isSeries ? state.seriesCat : state.moviesCat;
  const activeQuery = isSeries ? state.seriesQuery : state.moviesQuery;
  const activeSort = isSeries ? state.seriesSort : state.moviesSort;
  const paging = state.viewPaging[sectionKey];
  const unit = isSeries ? "shows" : "titles";

  renderCategoryTabs(tabsEl, cats, activeCat, isSeries ? "All Series" : "All Movies", (catId) => {
    if (isSeries) state.seriesCat = catId;
    else state.moviesCat = catId;
    state.dirtyTabs.add(tabKey);
    renderPosterSection(sectionKey, true);
  });

  if (!state.configured) return;

  if (reset) {
    paging.offset = 0;
    paging.total = 0;
    paging.hasMore = false;
    paging.seq += 1;
    paging.loading = false;
    gridEl.textContent = "";
    state.dirtyTabs.delete(tabKey);
  } else if (paging.loading || !paging.hasMore) {
    return;
  }

  const reqSeq = paging.seq;
  paging.loading = true;
  loaderEl?.classList.remove("hidden");
  emptyEl.classList.add("hidden");

  try {
    const useQuickCat =
      activeCat === "ALL" &&
      !activeQuery.trim() &&
      activeSort === "default" &&
      state.syncingSections.has(sectionKey) &&
      cats.length > 0;
    const effectiveCat = useQuickCat ? cats[0].id : activeCat;
    const data = await browseSectionPage(sectionKey, {
      categoryId: effectiveCat,
      q: activeQuery.trim(),
      sort: activeSort,
      offset: paging.offset,
      limit: PAGE_SIZE
    });
    if (paging.seq !== reqSeq) return;

    const items = Array.isArray(data.items) ? data.items : [];
    paging.total = Number(data.total || 0);
    paging.hasMore = useQuickCat ? false : Boolean(data.hasMore);
    paging.offset += items.length;
    countEl.textContent = useQuickCat
      ? `Quick preview • Loading full library...`
      : `${paging.total} ${unit}`;

    if (paging.offset === 0 && items.length === 0) {
      emptyEl.classList.remove("hidden");
      emptyEl.textContent =
        state.syncingSections.has(sectionKey)
          ? `Loading ${isSeries ? "Web Series" : "Movies"}... (Pick any category above to load immediately)`
          : `No ${isSeries ? "web series" : "movies"} available in this category.`;
      return;
    }

    const frag = document.createDocumentFragment();
    for (const item of items) {
      frag.appendChild(createPosterCard(item, () => openDetailsModal(item)));
    }
    gridEl.appendChild(frag);
    const rootEl = gridEl.parentElement;
    const sentEl = isSeries ? el.seriesSentinel : el.moviesSentinel;
    if (paging.hasMore && rootEl && sentEl) {
      requestAnimationFrame(() => {
        if (state.activeTab === tabKey && !paging.loading && paging.hasMore) {
          if (sentEl.getBoundingClientRect().top <= rootEl.getBoundingClientRect().bottom + 450) {
            renderPosterSection(sectionKey, false);
          }
        }
      });
    }
  } catch {
    if (paging.seq === reqSeq && paging.offset === 0) {
      emptyEl.classList.remove("hidden");
      emptyEl.textContent = `Could not load ${isSeries ? "Web Series" : "Movies"} right now.`;
    }
  } finally {
    if (paging.seq === reqSeq) {
      paging.loading = false;
      loaderEl?.classList.add("hidden");
    }
  }
}

function renderMovies(reset = true) {
  return renderPosterSection("vod", reset);
}

function renderSeries(reset = true) {
  return renderPosterSection("series", reset);
}

function createLiveChannelCard(ch) {
  const card = document.createElement("div");
  card.className = "live-card";
  card.addEventListener("click", () => {
    addHistory(ch);
    openVideoPlayer({
      title: ch.name,
      subtitle: ch.categoryName || "Live TV",
      url: ch.url,
      mediaType: "live"
    });
  });

  const logoWrap = document.createElement("div");
  logoWrap.className = "w-10 h-10 rounded-lg bg-black/70 border border-white/10 flex items-center justify-center overflow-hidden flex-shrink-0 text-xs font-bold text-[#E50914]";
  if (ch.logo && isSafeImageUrl(ch.logo)) {
    const img = document.createElement("img");
    img.src = ch.logo;
    img.alt = "";
    img.loading = "lazy";
    img.decoding = "async";
    img.className = "w-full h-full object-contain";
    img.addEventListener("error", () => {
      logoWrap.textContent = (ch.name || "TV").slice(0, 2).toUpperCase();
    });
    logoWrap.appendChild(img);
  } else {
    logoWrap.textContent = (ch.name || "TV").slice(0, 2).toUpperCase();
  }

  const info = document.createElement("div");
  info.className = "min-w-0 flex-1";
  const nameEl = document.createElement("div");
  nameEl.className = "text-sm font-bold text-white truncate";
  nameEl.textContent = ch.name;
  const catEl = document.createElement("div");
  catEl.className = "text-xs text-gray-400 truncate";
  catEl.textContent = ch.categoryName || "Live TV";
  info.append(nameEl, catEl);

  const favBtn = document.createElement("button");
  favBtn.type = "button";
  favBtn.className = `text-base px-1.5 ${isSaved(ch) ? "text-yellow-400" : "text-gray-400 hover:text-yellow-400"}`;
  favBtn.textContent = isSaved(ch) ? "★" : "☆";
  favBtn.addEventListener("click", (evt) => {
    evt.stopPropagation();
    toggleSaved(ch);
    favBtn.textContent = isSaved(ch) ? "★" : "☆";
    favBtn.className = `text-base px-1.5 ${isSaved(ch) ? "text-yellow-400" : "text-gray-400 hover:text-yellow-400"}`;
  });

  card.append(logoWrap, info, favBtn);
  return card;
}

async function renderLiveTv(reset = true) {
  el.livetvGridBtn.className = state.liveViewMode === "grid"
    ? "px-3 py-1.5 text-xs font-medium bg-white text-black"
    : "px-3 py-1.5 text-xs font-medium text-zinc-300";
  el.livetvListBtn.className = state.liveViewMode === "list"
    ? "px-3 py-1.5 text-xs font-medium bg-white text-black"
    : "px-3 py-1.5 text-xs font-medium text-zinc-300";

  renderCategoryTabs(el.livetvTabs, state.categories.liveCategories, state.liveCat, "All Channels", (catId) => {
    state.liveCat = catId;
    state.dirtyTabs.add("livetv");
    renderLiveTv(true);
  });

  el.livetvGrid.className = state.liveViewMode === "grid" ? "livetv-grid pb-6" : "livetv-list pb-6";
  if (!state.configured) return;

  const paging = state.viewPaging.live;
  if (reset) {
    paging.offset = 0;
    paging.total = 0;
    paging.hasMore = false;
    paging.seq += 1;
    paging.loading = false;
    el.livetvGrid.textContent = "";
    state.dirtyTabs.delete("livetv");
  } else if (paging.loading || !paging.hasMore) {
    return;
  }

  const reqSeq = paging.seq;
  paging.loading = true;
  el.livetvEmpty.classList.add("hidden");

  try {
    const liveCats = state.categories.liveCategories || [];
    const useQuickCat =
      state.liveCat === "ALL" &&
      !state.liveSearch.trim() &&
      state.syncingSections.has("live") &&
      liveCats.length > 0;
    const data = await browseSectionPage("live", {
      categoryId: useQuickCat ? liveCats[0].id : state.liveCat,
      q: state.liveSearch.trim(),
      offset: paging.offset,
      limit: PAGE_SIZE
    });
    if (paging.seq !== reqSeq) return;

    const items = Array.isArray(data.items) ? data.items : [];
    paging.total = Number(data.total || 0);
    paging.hasMore = useQuickCat ? false : Boolean(data.hasMore);
    paging.offset += items.length;
    el.livetvCount.textContent = useQuickCat ? "Quick preview • Loading channels..." : `${paging.total} channels`;

    if (paging.offset === 0 && items.length === 0) {
      el.livetvEmpty.classList.remove("hidden");
      el.livetvEmpty.textContent =
        state.syncingSections.has("live")
          ? "Loading TV channels..."
          : "No TV channels found in this category.";
      return;
    }

    const frag = document.createDocumentFragment();
    for (const ch of items) {
      frag.appendChild(createLiveChannelCard(ch));
    }
    el.livetvGrid.appendChild(frag);
  } catch {
    if (paging.seq === reqSeq && paging.offset === 0) {
      el.livetvEmpty.classList.remove("hidden");
      el.livetvEmpty.textContent = "Could not load TV channels right now.";
    }
  } finally {
    if (paging.seq === reqSeq) {
      paging.loading = false;
    }
  }
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return "0 MB";
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function sanitizeDownloadFilename(title, url = "", fallbackExt = "mp4") {
  const cleanPath = String(url || "").split("?")[0].split("#")[0];
  const extMatch = cleanPath.match(/\.([a-zA-Z0-9]{2,5})$/);
  const ext = (extMatch ? extMatch[1] : fallbackExt).toLowerCase();
  const base = String(title || "netfilla-video")
    .replace(/[^a-zA-Z0-9 ._-]+/g, " ")
    .trim()
    .replace(/\s+/g, "_")
    .slice(0, 80) || "netfilla_video";
  return `${base}.${ext}`;
}

function saveDownloadsState() {
  writeJsonStorage(STORAGE_DOWNLOADS_KEY, state.downloads.slice(0, 60));
}

async function getOpfsRootSafe() {
  try {
    if (typeof navigator !== "undefined" && navigator.storage && typeof navigator.storage.getDirectory === "function") {
      return await navigator.storage.getDirectory();
    }
  } catch {
    // OPFS not available
  }
  return null;
}

function triggerBlobDownload(blobOrUrl, filename) {
  const isBlob = blobOrUrl instanceof Blob;
  const href = isBlob ? URL.createObjectURL(blobOrUrl) : blobOrUrl;
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  if (isBlob) {
    setTimeout(() => URL.revokeObjectURL(href), 15000);
  }
}

async function startDownloadForCatalogItem(item) {
  if (!item) return;
  if (item.mediaType === "series") {
    try {
      if (state.detailItem?.id === item.id && state.detailEpisodes.length > 0) {
        const ep = state.detailEpisodes[0];
        return startMediaDownload({
          key: `series:${ep.id}`,
          title: `${item.name} - S${state.detailActiveSeason || 1}E${ep.episodeNum}`,
          subtitle: ep.title || item.name,
          url: ep.url,
          poster: item.backdrop || item.poster || "",
          mediaType: "series"
        });
      }
      const res = await fetch("/api/catalog/details", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mediaType: "series", id: item.id })
      });
      const info = await res.json().catch(() => null);
      const firstSeason = info?.seasons?.[0]?.seasonNumber;
      const ep = firstSeason ? info?.episodesBySeason?.[firstSeason]?.[0] : null;
      if (ep?.url) {
        return startMediaDownload({
          key: `series:${ep.id}`,
          title: `${item.name} - S${firstSeason}E${ep.episodeNum}`,
          subtitle: ep.title || item.name,
          url: ep.url,
          poster: item.backdrop || item.poster || "",
          mediaType: "series"
        });
      }
    } catch {
      // Fallback below
    }
    openDetailsModal(item);
    return;
  }
  if (!item.url) {
    openDetailsModal(item);
    return;
  }
  return startMediaDownload({
    key: `movie:${item.id}`,
    title: item.name,
    subtitle: item.categoryName || "Movie",
    url: item.url,
    poster: item.backdrop || item.poster || "",
    mediaType: "movie"
  });
}

async function startMediaDownload({ key, title, subtitle = "", url, poster = "", mediaType = "movie" }) {
  if (!isSafeMediaUrl(url) || mediaType === "live") return;
  const dlKey = key || `${mediaType}:${url}`;
  const existing = state.downloads.find((d) => d.key === dlKey);
  if (existing && (existing.status === "downloading" || existing.status === "completed")) {
    switchTab("downloads");
    return;
  }

  const filename = sanitizeDownloadFilename(title, url);
  const opfsName = `nf_${dlKey.replace(/[^a-zA-Z0-9_-]/g, "_")}_${filename}`.slice(0, 110);
  const record = existing || {
    id: `dl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    key: dlKey,
    title: title || "Video",
    subtitle,
    url,
    filename,
    poster,
    mediaType,
    status: "downloading",
    receivedBytes: 0,
    totalBytes: 0,
    opfsName: "",
    error: "",
    createdAt: Date.now()
  };

  Object.assign(record, {
    title: title || record.title,
    subtitle,
    url,
    filename,
    status: "downloading",
    receivedBytes: 0,
    totalBytes: 0,
    error: ""
  });
  state.downloads = [record, ...state.downloads.filter((d) => d.id !== record.id)];
  saveDownloadsState();
  renderDownloads();
  if (state.detailItem) syncDetailDownloadLabel();

  const ac = new AbortController();
  activeDownloadAbort.set(record.id, ac);

  try {
    const probe = await fetch(url, { headers: { Range: "bytes=0-0" }, signal: ac.signal });
    if (!probe.ok && probe.status !== 206) {
      throw new Error(`HTTP ${probe.status}`);
    }
    const cr = probe.headers.get("Content-Range") || "";
    const totalMatch = cr.match(/\/(\d+)\s*$/);
    const totalBytes = totalMatch ? Number(totalMatch[1]) : Number(probe.headers.get("Content-Length") || 0) || 0;
    await probe.body?.cancel?.();
    record.totalBytes = totalBytes;
    saveDownloadsState();
    renderDownloads();

    const opfsRoot = await getOpfsRootSafe();
    let writable = null;
    let fileHandle = null;
    if (opfsRoot) {
      try {
        fileHandle = await opfsRoot.getFileHandle(opfsName, { create: true });
        if (typeof fileHandle.createWritable === "function") {
          writable = await fileHandle.createWritable();
        }
      } catch {
        writable = null;
      }
    }

    if (writable) {
      let offset = 0;
      const maxLen = totalBytes > 0 ? totalBytes : Infinity;
      while (offset < maxLen && !ac.signal.aborted) {
        const end = Number.isFinite(maxLen) ? Math.min(offset + DOWNLOAD_CHUNK_BYTES - 1, maxLen - 1) : offset + DOWNLOAD_CHUNK_BYTES - 1;
        const chunkRes = await fetch(url, {
          headers: { Range: `bytes=${offset}-${end}` },
          signal: ac.signal
        });
        if (!chunkRes.ok && chunkRes.status !== 206) {
          throw new Error(`Download interrupted (HTTP ${chunkRes.status})`);
        }
        const buf = new Uint8Array(await chunkRes.arrayBuffer());
        if (!buf.byteLength) break;
        await writable.write(buf);
        offset += buf.byteLength;
        record.receivedBytes = offset;
        renderDownloads();
        if (chunkRes.status === 200) break;
      }
      await writable.close();
      record.opfsName = opfsName;
      record.status = "completed";
      if (!record.totalBytes) record.totalBytes = record.receivedBytes;
      saveDownloadsState();
      renderDownloads();
      if (state.detailItem) syncDetailDownloadLabel();
    } else {
      const sep = url.includes("?") ? "&" : "?";
      const directDlUrl = `${url}${sep}download=1&filename=${encodeURIComponent(filename)}`;
      triggerBlobDownload(directDlUrl, filename);
      record.status = "browser";
      saveDownloadsState();
      renderDownloads();
    }
  } catch (err) {
    if (ac.signal.aborted) {
      record.status = "cancelled";
      record.error = "Download stopped.";
    } else {
      record.status = "error";
      record.error = err?.message || "Download failed. Try Copy Link or VLC.";
    }
    saveDownloadsState();
    renderDownloads();
    if (state.detailItem) syncDetailDownloadLabel();
  } finally {
    activeDownloadAbort.delete(record.id);
  }
}

function cancelMediaDownload(id) {
  const ac = activeDownloadAbort.get(id);
  if (ac) {
    ac.abort();
    activeDownloadAbort.delete(id);
  }
}

async function removeDownloadEntry(id) {
  cancelMediaDownload(id);
  const rec = state.downloads.find((d) => d.id === id);
  state.downloads = state.downloads.filter((d) => d.id !== id);
  saveDownloadsState();
  renderDownloads();
  if (state.detailItem) syncDetailDownloadLabel();
  if (rec?.opfsName) {
    const root = await getOpfsRootSafe();
    if (root) {
      try {
        await root.removeEntry(rec.opfsName);
      } catch {
        // ignore delete error
      }
    }
  }
}

async function playDownloadedEntry(rec) {
  if (!rec) return;
  if (rec.opfsName) {
    const root = await getOpfsRootSafe();
    if (root) {
      try {
        const fh = await root.getFileHandle(rec.opfsName);
        const file = await fh.getFile();
        openVideoPlayer({
          title: rec.title,
          subtitle: `${rec.subtitle ? `${rec.subtitle} • ` : ""}Offline`,
          url: rec.url,
          mediaType: rec.mediaType || "movie",
          mediaKey: rec.key,
          localFile: file,
          resumeTime: getWatchProgress(rec.key)?.position || 0
        });
        return;
      } catch {
        // Fallback to network stream URL below if OPFS entry evicted
      }
    }
  }
  openVideoPlayer({
    title: rec.title,
    subtitle: rec.subtitle || "",
    url: rec.url,
    mediaType: rec.mediaType || "movie",
    mediaKey: rec.key,
    resumeTime: getWatchProgress(rec.key)?.position || 0
  });
}

async function saveDownloadToDisk(rec) {
  if (!rec) return;
  if (rec.opfsName) {
    const root = await getOpfsRootSafe();
    if (root) {
      try {
        const fh = await root.getFileHandle(rec.opfsName);
        const file = await fh.getFile();
        triggerBlobDownload(file, rec.filename || `${rec.title}.mp4`);
        return;
      } catch {
        // Fallback below
      }
    }
  }
  const sep = rec.url.includes("?") ? "&" : "?";
  triggerBlobDownload(`${rec.url}${sep}download=1&filename=${encodeURIComponent(rec.filename || "netfilla.mp4")}`, rec.filename || "netfilla.mp4");
}

function renderDownloads() {
  if (!el.downloadsList) return;
  el.downloadsList.textContent = "";
  const count = state.downloads.length;
  if (el.downloadsSubtitle) {
    el.downloadsSubtitle.textContent = `${count} saved item${count === 1 ? "" : "s"}`;
  }
  if (el.profileDownloadsCount) {
    el.profileDownloadsCount.textContent = String(count);
  }
  if (!count) {
    const p = document.createElement("p");
    p.className = "text-center text-zinc-400 py-14 text-sm";
    p.textContent = "No downloads yet. Click Download next to any Play button to save movies or episodes.";
    el.downloadsList.appendChild(p);
    return;
  }

  const frag = document.createDocumentFragment();
  for (const rec of state.downloads) {
    const card = document.createElement("div");
    card.className = "download-card";

    const thumb = document.createElement("div");
    thumb.className = "w-20 aspect-[2/3] sm:w-24 rounded-[4px] overflow-hidden bg-zinc-900 border border-white/15 flex-shrink-0";
    if (rec.poster && isSafeImageUrl(rec.poster)) {
      const img = document.createElement("img");
      img.src = rec.poster;
      img.alt = "";
      img.className = "w-full h-full object-cover";
      thumb.appendChild(img);
    }

    const body = document.createElement("div");
    body.className = "min-w-0 flex-1";
    const t = document.createElement("div");
    t.className = "text-sm font-bold text-white truncate";
    t.textContent = rec.title || "Untitled";
    const sub = document.createElement("div");
    sub.className = "text-xs text-zinc-400 mt-0.5 truncate";
    const pct = rec.totalBytes > 0 ? Math.min(100, Math.round((rec.receivedBytes / rec.totalBytes) * 100)) : 0;
    if (rec.status === "downloading") {
      sub.textContent = `Downloading ${pct}% (${formatBytes(rec.receivedBytes)}${rec.totalBytes ? ` / ${formatBytes(rec.totalBytes)}` : ""})`;
    } else if (rec.status === "completed") {
      sub.textContent = `Ready Offline • ${formatBytes(rec.receivedBytes || rec.totalBytes)}`;
    } else if (rec.status === "browser") {
      sub.textContent = "Sent to browser download manager";
    } else {
      sub.textContent = rec.error || "Download stopped";
    }
    body.append(t, sub);

    if (rec.status === "downloading") {
      const track = document.createElement("div");
      track.className = "w-full h-1.5 bg-zinc-800 mt-2 overflow-hidden rounded-[2px]";
      const fill = document.createElement("div");
      fill.className = "h-full bg-[#e50914] transition-all";
      fill.style.width = `${Math.max(4, pct)}%`;
      track.appendChild(fill);
      body.appendChild(track);
    }

    const actions = document.createElement("div");
    actions.className = "flex flex-wrap gap-1.5 flex-shrink-0";
    if (rec.status === "completed") {
      const playBtn = document.createElement("button");
      playBtn.type = "button";
      playBtn.className = "strict-btn-primary px-3 py-1.5 text-xs";
      playBtn.textContent = "Play Offline";
      playBtn.addEventListener("click", () => playDownloadedEntry(rec));

      const saveBtn = document.createElement("button");
      saveBtn.type = "button";
      saveBtn.className = "strict-btn-secondary px-3 py-1.5 text-xs";
      saveBtn.textContent = "Save File";
      saveBtn.addEventListener("click", () => saveDownloadToDisk(rec));
      actions.append(playBtn, saveBtn);
    } else if (rec.status === "downloading") {
      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "strict-btn-secondary px-3 py-1.5 text-xs";
      cancelBtn.textContent = "Cancel";
      cancelBtn.addEventListener("click", () => cancelMediaDownload(rec.id));
      actions.appendChild(cancelBtn);
    } else {
      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "strict-btn-secondary px-3 py-1.5 text-xs";
      retryBtn.textContent = "Retry";
      retryBtn.addEventListener("click", () => startMediaDownload(rec));
      actions.appendChild(retryBtn);
    }

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "strict-btn-secondary px-2.5 py-1.5 text-xs";
    delBtn.textContent = "Delete";
    delBtn.addEventListener("click", () => removeDownloadEntry(rec.id));
    actions.appendChild(delBtn);

    card.append(thumb, body, actions);
    frag.appendChild(card);
  }
  el.downloadsList.appendChild(frag);
}

function renderMyList() {
  if (el.myListSubtitle) {
    el.myListSubtitle.textContent = `Saved titles for ${state.profileName || "NetFilla"} (${state.favorites.length})`;
  }
  if (el.profileMylistCount) {
    el.profileMylistCount.textContent = String(state.favorites.length);
  }
  el.myListGrid.textContent = "";
  if (!state.favorites.length) {
    const empty = document.createElement("p");
    empty.className = "col-span-full text-center text-gray-400 mt-10 text-sm";
    empty.textContent = "Your list is empty. Add movies, web series, or TV channels with + My List.";
    el.myListGrid.appendChild(empty);
    return;
  }

  const frag = document.createDocumentFragment();
  for (const item of state.favorites) {
    if (item.mediaType === "live") {
      frag.appendChild(
        createPosterCard({ ...item, poster: item.logo, rating: "LIVE" }, () => {
          addHistory(item);
          openVideoPlayer({ title: item.name, subtitle: item.categoryName || "Live TV", url: item.url, mediaType: "live" });
        })
      );
    } else {
      frag.appendChild(createPosterCard(item, () => openDetailsModal(item)));
    }
  }
  el.myListGrid.appendChild(frag);
}

let searchSeq = 0;

async function renderSearchResults() {
  const q = el.searchInput.value.trim();
  searchSeq += 1;
  const reqSeq = searchSeq;
  if (!q) {
    el.searchGrid.textContent = "";
    el.searchResultsMeta.textContent = "";
    return;
  }

  el.searchResultsMeta.textContent = "Searching...";
  try {
    const data = await browseSectionPage("all", { q, limit: 30 });
    if (searchSeq !== reqSeq) return;
    const matchedMovies = Array.isArray(data.movies) ? data.movies : [];
    const matchedSeries = Array.isArray(data.series) ? data.series : [];
    const matchedLive = Array.isArray(data.liveChannels) ? data.liveChannels : [];
    const total = matchedMovies.length + matchedSeries.length + matchedLive.length;

    el.searchResultsMeta.textContent = total > 0
      ? `Showing ${total} matches across Movies, Web Series & Live TV`
      : "No matching movies, series, or channels found.";

    const frag = document.createDocumentFragment();
    for (const item of [...matchedMovies, ...matchedSeries]) {
      frag.appendChild(createPosterCard(item, () => openDetailsModal(item)));
    }
    for (const ch of matchedLive) {
      frag.appendChild(
        createPosterCard({ ...ch, poster: ch.logo, rating: "LIVE" }, () => {
          addHistory(ch);
          openVideoPlayer({ title: ch.name, subtitle: ch.categoryName || "Live TV", url: ch.url, mediaType: "live" });
        })
      );
    }
    el.searchGrid.textContent = "";
    el.searchGrid.appendChild(frag);
  } catch {
    if (searchSeq === reqSeq) {
      el.searchResultsMeta.textContent = "Search failed. Please try again.";
    }
  }
}

function switchDetailTab(tab) {
  const showEp = tab === "episodes";
  el.btnTabEpisodes.classList.toggle("active", showEp);
  el.btnTabSimilar.classList.toggle("active", !showEp);
  el.tabContentEpisodes.classList.toggle("hidden", !showEp);
  el.tabContentEpisodes.classList.toggle("flex", showEp);
  el.tabContentSimilar.classList.toggle("hidden", showEp);
}

function renderEpisodesForSeason(show, seriesInfo, seasonKey) {
  state.detailActiveSeason = seasonKey;
  el.tabContentEpisodes.textContent = "";

  const seasons = seriesInfo.seasons || [];
  if (seasons.length > 1) {
    const seasonBar = document.createElement("div");
    seasonBar.className = "flex gap-2 overflow-x-auto no-scrollbar pb-1";
    for (const s of seasons) {
      const btn = document.createElement("button");
      btn.type = "button";
      const active = s.seasonNumber === seasonKey;
      btn.className = active
        ? "bg-white text-black px-3.5 py-1.5 rounded-lg text-xs font-bold flex-shrink-0"
        : "bg-white/10 text-gray-200 px-3.5 py-1.5 rounded-lg text-xs font-bold flex-shrink-0 hover:bg-white/20";
      btn.textContent = `${s.name} (${s.episodeCount})`;
      btn.addEventListener("click", () => renderEpisodesForSeason(show, seriesInfo, s.seasonNumber));
      seasonBar.appendChild(btn);
    }
    el.tabContentEpisodes.appendChild(seasonBar);
  }

  const eps = (seriesInfo.episodesBySeason && seriesInfo.episodesBySeason[seasonKey]) || [];
  state.detailEpisodes = eps;

  if (!eps.length) {
    const p = document.createElement("p");
    p.className = "text-gray-400 text-sm";
    p.textContent = "No episodes available for this season.";
    el.tabContentEpisodes.appendChild(p);
    return;
  }

  eps.forEach((ep, index) => {
    const row = document.createElement("div");
    row.className = "flex gap-3.5 bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl p-3 cursor-pointer transition";
    row.addEventListener("click", () => {
      addHistory(show);
      const epKey = `series:${ep.id}`;
      const saved = getWatchProgress(epKey);
      openVideoPlayer({
        title: show.name,
        subtitle: `S${seasonKey} E${ep.episodeNum} • ${ep.title}`,
        url: ep.url,
        mediaType: "series",
        mediaKey: epKey,
        resumeTime: saved?.position || 0,
        episodeList: eps.map((item) => ({
          title: show.name,
          subtitle: `S${seasonKey} E${item.episodeNum} • ${item.title}`,
          url: item.url,
          mediaKey: `series:${item.id}`
        })),
        episodeIndex: index
      });
    });

    const thumb = document.createElement("div");
    thumb.className = "relative w-32 aspect-video rounded-lg overflow-hidden bg-black flex-shrink-0 border border-white/10";
    const stillUrl = ep.still || show.backdrop || show.poster;
    if (stillUrl && isSafeImageUrl(stillUrl)) {
      const img = document.createElement("img");
      img.src = stillUrl;
      img.alt = "";
      img.loading = "lazy";
      img.decoding = "async";
      img.className = "w-full h-full object-cover opacity-85";
      thumb.appendChild(img);
    }
    const playIcon = document.createElement("div");
    playIcon.className = "absolute inset-0 bg-black/30 flex items-center justify-center";
    playIcon.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" fill="white"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>';
    thumb.appendChild(playIcon);

    const meta = document.createElement("div");
    meta.className = "min-w-0 flex-1";
    const epTitle = document.createElement("div");
    epTitle.className = "text-sm font-bold text-white truncate";
    epTitle.textContent = `Ep. ${ep.episodeNum} — ${ep.title}`;
    const epSub = document.createElement("div");
    epSub.className = "text-xs text-gray-400 mt-0.5";
    epSub.textContent = `${ep.duration || ""}${ep.ext ? ` • ${ep.ext.toUpperCase()}` : ""}`.replace(/^ • /, "");
    const epPlot = document.createElement("p");
    epPlot.className = "text-xs text-gray-300 mt-1 line-clamp-2";
    epPlot.textContent = ep.plot || "";

    meta.append(epTitle, epSub, epPlot);
    row.append(thumb, meta);

    const epActions = document.createElement("div");
    epActions.className = "self-center flex flex-wrap items-center gap-1.5 flex-shrink-0";

    const epPlayBtn = document.createElement("button");
    epPlayBtn.type = "button";
    epPlayBtn.className = "strict-btn-primary text-[11px] px-3 py-1.5";
    epPlayBtn.textContent = "Play";
    epPlayBtn.addEventListener("click", (evt) => {
      evt.stopPropagation();
      row.click();
    });
    epActions.appendChild(epPlayBtn);

    const epDlBtn = document.createElement("button");
    epDlBtn.type = "button";
    epDlBtn.className = "strict-btn-secondary text-[11px] px-2.5 py-1.5";
    epDlBtn.textContent = "Download";
    epDlBtn.addEventListener("click", (evt) => {
      evt.stopPropagation();
      startMediaDownload({
        key: `series:${ep.id}`,
        title: `${show.name} - S${seasonKey}E${ep.episodeNum}`,
        subtitle: ep.title,
        url: ep.url,
        poster: ep.still || show.backdrop || show.poster || "",
        mediaType: "series"
      });
    });
    epActions.appendChild(epDlBtn);

    if (canLaunchExternalPlayer() && !isNativeApkApp()) {
      const epVlcBtn = document.createElement("button");
      epVlcBtn.type = "button";
      epVlcBtn.className = "strict-btn-secondary text-[11px] px-2.5 py-1.5";
      epVlcBtn.textContent = "VLC";
      epVlcBtn.addEventListener("click", (evt) => {
        evt.stopPropagation();
        addHistory(show);
        openInVlc(ep.url, `${show.name} S${seasonKey}E${ep.episodeNum}`);
      });
      epActions.appendChild(epVlcBtn);
    }
    row.appendChild(epActions);
    el.tabContentEpisodes.appendChild(row);
  });
}

function syncDetailDownloadLabel() {
  if (!el.detailDownloadLabel || !state.detailItem) return;
  const item = state.detailItem;
  const key = item.mediaType === "series" && state.detailEpisodes[0]
    ? `series:${state.detailEpisodes[0].id}`
    : `movie:${item.id}`;
  const rec = state.downloads.find((d) => d.key === key);
  if (rec?.status === "downloading") {
    const pct = rec.totalBytes > 0 ? Math.round((rec.receivedBytes / rec.totalBytes) * 100) : 0;
    el.detailDownloadLabel.textContent = `Downloading ${pct}%`;
  } else if (rec?.status === "completed") {
    el.detailDownloadLabel.textContent = "Downloaded ✓";
  } else {
    el.detailDownloadLabel.textContent = item.mediaType === "series" ? "Download Ep 1" : "Download";
  }
}

async function openDetailsModal(item) {
  state.detailItem = item;
  state.detailEpisodes = [];
  const isSeries = item.mediaType === "series";
  if (!isNativeApkApp() && state.playerMode === "movi") {
    ensureMoviLoaded();
  }

  el.detailsModal.classList.remove("hidden");
  el.detailsModal.classList.add("flex");

  const initialImg = item.backdrop || item.poster;
  if (initialImg && isSafeImageUrl(initialImg)) {
    el.detailBackdrop.src = initialImg;
    el.detailBackdrop.classList.remove("hidden");
  } else {
    el.detailBackdrop.classList.add("hidden");
  }

  el.detailTitle.textContent = item.name || "Untitled";
  el.detailOverview.textContent = item.plot || "Loading details...";
  el.detailCast.textContent = item.cast ? `Starring: ${item.cast}` : "";
  el.detailDirector.textContent = "";
  el.detailMetadata.textContent = item.categoryName || "";

  el.detailMylistBtn.textContent = isSaved(item) ? "✓ In My List" : "+ My List";
  el.detailMylistBtn.onclick = () => {
    toggleSaved(item);
    el.detailMylistBtn.textContent = isSaved(item) ? "✓ In My List" : "+ My List";
    if (state.activeTab === "my-list") renderMyList();
  };

  const movieProgress = !isSeries ? getWatchProgress(`movie:${item.id}`) : null;
  const movieResumeSec = movieProgress?.position || 0;
  el.detailPlayLabel.textContent = isSeries
    ? "Play Episode 1"
    : (movieResumeSec > 15 ? `Resume ${formatClock(movieResumeSec)}` : "Play Movie");
  el.detailRestartBtn.classList.toggle("hidden", isSeries || movieResumeSec <= 15);
  el.detailPlayBtn.disabled = false;
  syncDetailDownloadLabel();
  if (el.detailDownloadBtn) {
    el.detailDownloadBtn.disabled = false;
    el.detailDownloadBtn.onclick = () => startDownloadForCatalogItem(item);
  }
  el.detailPlayBtn.onclick = () => {
    if (!isSeries && item.url) {
      addHistory(item);
      openVideoPlayer({
        title: item.name,
        subtitle: item.categoryName || "Movie",
        url: item.url,
        mediaType: "movie",
        mediaKey: `movie:${item.id}`,
        resumeTime: movieResumeSec
      });
    } else if (isSeries && state.detailEpisodes.length > 0) {
      addHistory(item);
      const first = state.detailEpisodes[0];
      const epKey = `series:${first.id}`;
      openVideoPlayer({
        title: item.name,
        subtitle: `S${state.detailActiveSeason} E${first.episodeNum} • ${first.title}`,
        url: first.url,
        mediaType: "series",
        mediaKey: epKey,
        resumeTime: getWatchProgress(epKey)?.position || 0,
        episodeList: state.detailEpisodes.map((ep) => ({
          title: item.name,
          subtitle: `S${state.detailActiveSeason} E${ep.episodeNum} • ${ep.title}`,
          url: ep.url,
          mediaKey: `series:${ep.id}`
        })),
        episodeIndex: 0
      });
    }
  };
  el.detailRestartBtn.onclick = () => {
    if (!isSeries && item.url) {
      addHistory(item);
      openVideoPlayer({
        title: item.name,
        subtitle: item.categoryName || "Movie",
        url: item.url,
        mediaType: "movie",
        mediaKey: `movie:${item.id}`,
        resumeTime: 0
      });
    }
  };

  el.detailVlcBtn.classList.toggle("hidden", !canLaunchExternalPlayer() || isNativeApkApp());
  el.detailVlcBtn.textContent = isIosDevice() && !state.vlcAvailable ? "Open in VLC (iOS)" : "Open in VLC";
  el.detailVlcBtn.onclick = () => {
    if (!isSeries && item.url) {
      addHistory(item);
      openInVlc(item.url, item.name);
    } else if (isSeries && state.detailEpisodes.length > 0) {
      addHistory(item);
      const first = state.detailEpisodes[0];
      openInVlc(first.url, `${item.name} S${state.detailActiveSeason}E${first.episodeNum}`);
    }
  };

  el.tabContentSimilar.textContent = "";
  browseSectionPage(isSeries ? "series" : "vod", {
    categoryId: item.categoryId || "ALL",
    offset: 0,
    limit: 16
  })
    .then((res) => {
      if (state.detailItem?.id !== item.id) return;
      const similar = (res.items || []).filter((x) => x.id !== item.id).slice(0, 12);
      const frag = document.createDocumentFragment();
      for (const sim of similar) {
        frag.appendChild(createPosterCard(sim, () => openDetailsModal(sim)));
      }
      el.tabContentSimilar.textContent = "";
      el.tabContentSimilar.appendChild(frag);
    })
    .catch(() => {});

  if (isSeries) {
    el.btnTabEpisodes.classList.remove("hidden");
    switchDetailTab("episodes");
    el.tabContentEpisodes.innerHTML = '<div class="py-6 text-center"><div class="animate-spin w-6 h-6 border-2 border-[#E50914] border-t-transparent rounded-full mx-auto"></div></div>';
  } else {
    el.btnTabEpisodes.classList.add("hidden");
    switchDetailTab("similar");
  }

  try {
    const res = await fetch("/api/catalog/details", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mediaType: isSeries ? "series" : "movie", id: item.id })
    });
    if (!res.ok) return;
    const info = await res.json();

    if (state.detailItem?.id !== item.id) return;
    if (info.backdrop && isSafeImageUrl(info.backdrop)) {
      el.detailBackdrop.src = info.backdrop;
      el.detailBackdrop.classList.remove("hidden");
    }
    el.detailOverview.textContent = info.plot || item.plot || "No description available.";
    el.detailCast.textContent = info.cast ? `Starring: ${info.cast}` : "";
    el.detailDirector.textContent = info.director ? `Director: ${info.director}` : "";

    const metaParts = [
      info.releaseDate ? info.releaseDate.slice(0, 4) : "",
      info.genre || item.categoryName || "",
      info.duration || "",
      info.rating ? `★ ${info.rating}` : "",
      info.ext ? info.ext.toUpperCase() : ""
    ].filter(Boolean);
    el.detailMetadata.textContent = metaParts.join(" • ");

    if (!isSeries && info.url) {
      item.url = info.url;
    }

    if (isSeries) {
      const firstSeason = info.seasons?.[0]?.seasonNumber;
      if (firstSeason) {
        renderEpisodesForSeason(item, info, firstSeason);
      } else {
        el.tabContentEpisodes.textContent = "";
        const empty = document.createElement("p");
        empty.className = "text-gray-400 text-sm";
        empty.textContent = "No episodes returned for this series.";
        el.tabContentEpisodes.appendChild(empty);
      }
    }
  } catch {
    // Keep basic metadata if detail fetch fails
  }
}

function switchTab(tabId) {
  state.activeTab = tabId;
  for (const btn of document.querySelectorAll("#main-bottom-nav .nav-item, #desktop-top-nav .top-nav-link")) {
    btn.classList.toggle("active", btn.dataset.tab === tabId);
  }
  for (const view of document.querySelectorAll(".app-view")) {
    view.classList.toggle("active", view.id === `view-${tabId}`);
  }
  const activeViewEl = document.getElementById(`view-${tabId}`);
  el.appHeader.classList.toggle("hidden", tabId === "search");
  el.appHeader.classList.toggle("scrolled", Boolean(activeViewEl && activeViewEl.scrollTop > 24));

  if (tabId === "home" && state.dirtyTabs.has("home")) renderHome();
  if (tabId === "movies" && state.dirtyTabs.has("movies")) renderMovies(true);
  if (tabId === "series" && state.dirtyTabs.has("series")) renderSeries(true);
  if (tabId === "livetv" && state.dirtyTabs.has("livetv")) renderLiveTv(true);
  if (tabId === "my-list") renderMyList();
  if (tabId === "downloads") renderDownloads();
  if (tabId === "search") {
    renderSearchResults();
    setTimeout(() => el.searchInput.focus(), 50);
  }
  requestAnimationFrame(() => refreshAllLiquidGlass());
}

function renderProfileModal() {
  const activeProf = getActiveProfile();
  if (el.profileNameInput) {
    el.profileNameInput.value = activeProf.name || state.profileName || "NetFilla";
  }
  if (el.profileMylistCount) el.profileMylistCount.textContent = String(state.favorites.length);
  if (el.profileDownloadsCount) el.profileDownloadsCount.textContent = String(state.downloads.length);

  if (el.profileSwitcherGrid) {
    el.profileSwitcherGrid.textContent = "";
    for (const prof of state.profiles) {
      const tile = document.createElement("button");
      tile.type = "button";
      const isCur = prof.id === state.activeProfileId;
      tile.className = `profile-tile ${isCur ? "active" : ""}`;
      tile.addEventListener("click", () => switchActiveProfile(prof.id));

      const avatar = document.createElement("div");
      avatar.className = "profile-avatar-box";
      avatar.style.backgroundColor = prof.color || "#e50914";
      avatar.innerHTML = createNetflixSmileSvg(34);

      const label = document.createElement("div");
      label.className = "text-xs font-bold text-white truncate max-w-full";
      label.textContent = prof.name;

      const sub = document.createElement("div");
      sub.className = "text-[10px] font-semibold " + (isCur ? "text-[#e50914]" : "text-zinc-400");
      sub.textContent = isCur ? "Active" : "Switch";

      tile.append(avatar, label, sub);
      el.profileSwitcherGrid.appendChild(tile);
    }
  }

  el.accountSummary.textContent = "";
  const lines = [
    `Active Profile: ${activeProf.name || "NetFilla"}`,
    `Movies: ${state.counts.movies.toLocaleString()} titles`,
    `Web Series: ${state.counts.series.toLocaleString()} shows`,
    `Live TV: ${state.counts.liveChannels.toLocaleString()} channels`,
    `My List: ${state.favorites.length} saved · Downloads: ${state.downloads.length} items`
  ];
  for (const line of lines) {
    const div = document.createElement("div");
    div.textContent = line;
    el.accountSummary.appendChild(div);
  }
}

function refreshAllLiquidGlass() {
  for (const inst of glassInstances) {
    try {
      inst.refresh();
    } catch {
      // ignore refresh errors
    }
  }
}

function destroyAllLiquidGlass() {
  while (glassInstances.length > 0) {
    const inst = glassInstances.pop();
    try {
      inst.destroy();
    } catch {
      // ignore cleanup errors
    }
  }
}

function initLiquidGlass() {
  destroyAllLiquidGlass();
  const baseOpts = {
    rimWidth: 38,
    bend: 1.4,
    dispersion: 0.22,
    zoom: 1.06,
    highlight: 0.9
  };
  if (el.mainBottomNav) {
    glassInstances.push(createLiquidGlass(el.mainBottomNav, baseOpts));
  }
  if (el.searchGlassStage) {
    glassInstances.push(createLiquidGlass(el.searchGlassStage, baseOpts));
  }
  if (el.headerSearchGlass) {
    glassInstances.push(createLiquidGlass(el.headerSearchGlass, { ...baseOpts, rimWidth: 26 }));
  }
}

async function fetchInternetTrending(syncId) {
  try {
    const res = await fetch("/api/catalog/trending");
    if (!res.ok) return;
    const data = await res.json().catch(() => null);
    if (state.syncId !== syncId || !data) return;
    if (Array.isArray(data.items) && data.items.length) {
      state.homePreview.internetTrending = data.items;
      state.homePreview.internetTrendingSource = data.source || "catalog";
      state.dirtyTabs.add("home");
      if (state.activeTab === "home") renderHome();
    }
  } catch {
    // Non-fatal internet chart fetch error
  }
}

function refreshActiveTabUi() {
  if (state.activeTab === "home") renderHome();
  else if (state.activeTab === "movies") renderMovies(true);
  else if (state.activeTab === "series") renderSeries(true);
  else if (state.activeTab === "livetv") renderLiveTv(true);
  else if (state.activeTab === "search") renderSearchResults();
  else if (state.activeTab === "my-list") renderMyList();
  else if (state.activeTab === "downloads") renderDownloads();
}

async function quickLoadStarterPreview(syncId) {
  const vodCats = state.categories.vodCategories || [];
  const firstVod = vodCats[0]?.id;
  const trendingVod =
    vodCats.find((c) => /\b(?:trending|popular|most[\s_-]*viewed|top[\s_-]*(?:10|movies|rated|hits))\b/i.test(c.name || ""))?.id ||
    firstVod;
  const tasks = [];

  if (firstVod && !state.homePreview.latestMovies?.length) {
    tasks.push(
      browseSectionPage("vod", { categoryId: firstVod, offset: 0, limit: 18 })
        .then((res) => {
          if (state.syncId !== syncId) return;
          if (!state.homePreview.latestMovies?.length && Array.isArray(res.items) && res.items.length) {
            state.homePreview.latestMovies = res.items;
            state.dirtyTabs.add("home");
            if (state.activeTab === "home") renderHome();
          }
        })
        .catch(() => {})
    );
  }

  if (trendingVod && !state.homePreview.trendingMovies?.length) {
    tasks.push(
      browseSectionPage("vod", { categoryId: trendingVod, sort: "rating", offset: 0, limit: 10 })
        .then((res) => {
          if (state.syncId !== syncId) return;
          if (!state.homePreview.trendingMovies?.length && Array.isArray(res.items) && res.items.length) {
            state.homePreview.trendingMovies = res.items;
            state.dirtyTabs.add("home");
            if (state.activeTab === "home") renderHome();
          }
        })
        .catch(() => {})
    );
  }

  await Promise.allSettled(tasks);
}

async function syncSectionsProgressively(syncId) {
  const sections = [
    { key: "vod", label: "Movies", cats: state.categories.vodCategories || [], dirty: "movies" },
    { key: "series", label: "Web Series", cats: state.categories.seriesCategories || [], dirty: "series" },
    { key: "live", label: "Live TV", cats: state.categories.liveCategories || [], dirty: "livetv" }
  ];

  state.syncingSections = new Set(sections.map((s) => s.key));
  state.syncingSection = "vod";
  let completed = 0;
  let anyLoaded = false;
  setSyncBanner("Loading Movies, Web Series & Live TV in background (0/3)...");

  // Load instant starter preview in parallel so Home/Movies/Series never make users wait
  quickLoadStarterPreview(syncId);

  // Sync all 3 sections concurrently so Movies never block Web Series or Live TV
  await Promise.allSettled(
    sections.map(async (sec) => {
      try {
        const res = await fetch("/api/catalog/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ section: sec.key, categories: sec.cats })
        });
        if (state.syncId !== syncId) return;
        if (res.ok) {
          const data = await res.json();
          if (data.counts) state.counts = data.counts;
          if (Array.isArray(data.trendingMovies) && data.trendingMovies.length) {
            state.homePreview.trendingMovies = data.trendingMovies;
          }
          if (Array.isArray(data.latestMovies) && data.latestMovies.length) {
            state.homePreview.latestMovies = data.latestMovies;
          }
          if (Array.isArray(data.topSeries) && data.topSeries.length) {
            state.homePreview.topSeries = data.topSeries;
          }
          if ((data.count || 0) > 0) {
            anyLoaded = true;
          }
        }
      } catch {
        // Ignore individual section failure; handled below if all fail
      } finally {
        if (state.syncId === syncId) {
          state.syncingSections.delete(sec.key);
          completed += 1;
          state.dirtyTabs.add("home");
          state.dirtyTabs.add(sec.dirty);
          if (completed < sections.length) {
            setSyncBanner(`Loading library in background (${completed}/${sections.length})...`);
          }
          if (state.activeTab === "home" || state.activeTab === sec.dirty) {
            refreshActiveTabUi();
          }
          if (sec.key === "vod") {
            fetchInternetTrending(syncId);
          }
        }
      }
    })
  );

  if (state.syncId !== syncId) return;

  if (!anyLoaded) {
    setSyncBanner("Finalizing library...");
    try {
      const res = await fetch("/api/catalog/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ section: "fallback" })
      });
      if (state.syncId === syncId && res.ok) {
        const payload = await res.json();
        if (payload.categories) state.categories = payload.categories;
        if (payload.counts) state.counts = payload.counts;
        if (payload.homePreview) {
          state.homePreview = {
            trendingMovies: [],
            latestMovies: [],
            topSeries: [],
            internetTrending: state.homePreview.internetTrending || [],
            internetTrendingSource: state.homePreview.internetTrendingSource || "",
            ...payload.homePreview
          };
        }
        state.dirtyTabs = new Set(["home", "movies", "series", "livetv"]);
        fetchInternetTrending(syncId);
      }
    } catch {
      // Ignore fallback error
    }
  }

  if (state.syncId !== syncId) return;
  state.syncingSections.clear();
  state.syncingSection = null;
  setSyncBanner(null);
  refreshActiveTabUi();
}

async function loadBackendCatalog({ refresh = false } = {}) {
  const url = refresh ? "/api/catalog/bootstrap?refresh=1" : "/api/catalog/bootstrap";
  const res = await fetch(url);
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload.error || `Could not reach backend (HTTP ${res.status})`);
  }

  state.vlcAvailable = Boolean(payload.vlcAvailable);
  let savedCustomName = "";
  try {
    savedCustomName = (localStorage.getItem(STORAGE_PROFILE_KEY) || "").trim();
  } catch {
    savedCustomName = "";
  }
  const activeProf = getActiveProfile();
  state.profileName = savedCustomName || activeProf?.name || payload.profileName || "NetFilla";

  if (!payload.configured) {
    state.configured = false;
    el.statusScreenTitle.textContent = "Server Not Configured";
    el.statusScreenMessage.textContent = "Set server environment credentials before opening this app.";
    el.mainApp.classList.add("hidden");
    el.statusScreen.classList.remove("hidden");
    return;
  }

  state.syncId += 1;
  const activeSyncId = state.syncId;
  state.configured = true;
  state.moviesCat = "ALL";
  state.seriesCat = "ALL";
  state.liveCat = "ALL";
  state.categories = payload.categories || { liveCategories: [], vodCategories: [], seriesCategories: [] };
  state.counts = payload.counts || { movies: 0, series: 0, liveChannels: 0 };
  state.homePreview = {
    trendingMovies: [],
    latestMovies: [],
    topSeries: [],
    internetTrending: [],
    internetTrendingSource: "",
    ...(payload.homePreview || {})
  };
  state.dirtyTabs = new Set(["home", "movies", "series", "livetv"]);

  if (payload.cached) {
    state.syncingSections.clear();
    state.syncingSection = null;
    setSyncBanner(null);
  }

  renderHeader();
  el.statusScreen.classList.add("hidden");
  el.mainApp.classList.remove("hidden");
  renderDownloads();
  switchTab("home");
  initLiquidGlass();
  requestAnimationFrame(() => refreshAllLiquidGlass());

  if (!payload.cached) {
    syncSectionsProgressively(activeSyncId);
  } else {
    fetchInternetTrending(activeSyncId);
  }
}

async function bootstrap() {
  el.loaderSubtitle.textContent = "Loading movies, series & TV shows...";
  try {
    await loadBackendCatalog({ refresh: false });
  } catch (err) {
    el.statusScreenTitle.textContent = "Library Unavailable";
    el.statusScreenMessage.textContent = err.message || "Could not connect to the media backend.";
    el.mainApp.classList.add("hidden");
    el.statusScreen.classList.remove("hidden");
  }

  el.globalLoader.style.opacity = "0";
  setTimeout(() => el.globalLoader.classList.add("hidden"), 300);
}

// Event bindings
el.statusRetryBtn.addEventListener("click", async () => {
  el.statusRetryBtn.disabled = true;
  el.statusRetryBtn.textContent = "Connecting...";
  try {
    await loadBackendCatalog({ refresh: false });
  } catch (err) {
    el.statusScreenMessage.textContent = err.message || "Could not connect to the media backend.";
  } finally {
    el.statusRetryBtn.disabled = false;
    el.statusRetryBtn.textContent = "Retry";
  }
});

for (const btn of document.querySelectorAll("#main-bottom-nav .nav-item, #desktop-top-nav .top-nav-link")) {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
}

for (const btn of document.querySelectorAll("[data-jump-tab]")) {
  btn.addEventListener("click", () => switchTab(btn.dataset.jumpTab));
}

el.headerSearchBtn.addEventListener("click", () => switchTab("search"));
el.searchBackBtn.addEventListener("click", () => switchTab("home"));
el.searchInput.addEventListener("input", debounce(renderSearchResults, 180));

function attachSentinelObserver(rootId, sentinelEl, onLoadMore) {
  const rootEl = document.getElementById(rootId);
  if (!rootEl || !sentinelEl || typeof IntersectionObserver === "undefined") return;
  const obs = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        onLoadMore();
      }
    },
    { root: rootEl, rootMargin: "450px 0px" }
  );
  obs.observe(sentinelEl);
}

attachSentinelObserver("view-movies", el.moviesSentinel, () => {
  if (state.activeTab === "movies") renderMovies(false);
});
attachSentinelObserver("view-series", el.seriesSentinel, () => {
  if (state.activeTab === "series") renderSeries(false);
});
attachSentinelObserver("view-livetv", el.livetvSentinel, () => {
  if (state.activeTab === "livetv") renderLiveTv(false);
});

const debouncedLiveFilter = debounce(() => {
  state.dirtyTabs.add("livetv");
  renderLiveTv(true);
}, 150);

el.livetvSearchInput.addEventListener("input", () => {
  state.liveSearch = el.livetvSearchInput.value;
  debouncedLiveFilter();
});

el.livetvGridBtn.addEventListener("click", () => {
  state.liveViewMode = "grid";
  writeJsonStorage(STORAGE_PREFS_KEY, { liveViewMode: "grid", playerMode: state.playerMode });
  renderLiveTv(true);
});

el.livetvListBtn.addEventListener("click", () => {
  state.liveViewMode = "list";
  writeJsonStorage(STORAGE_PREFS_KEY, { liveViewMode: "list", playerMode: state.playerMode });
  renderLiveTv(true);
});

el.clearMylistBtn.addEventListener("click", () => {
  state.favorites = [];
  writeJsonStorage(profileKey(STORAGE_FAVS_KEY, state.activeProfileId), []);
  renderMyList();
  renderActiveHeroSlide();
  if (el.accountModal.open) renderProfileModal();
});

el.clearDownloadsBtn?.addEventListener("click", async () => {
  const existing = [...state.downloads];
  for (const rec of existing) {
    await removeDownloadEntry(rec.id);
  }
  renderDownloads();
  if (el.accountModal.open) renderProfileModal();
});

el.closeDetailsBtn.addEventListener("click", () => {
  el.detailsModal.classList.add("hidden");
  el.detailsModal.classList.remove("flex");
});

el.btnTabEpisodes.addEventListener("click", () => switchDetailTab("episodes"));
el.btnTabSimilar.addEventListener("click", () => switchDetailTab("similar"));

el.closePlayerBtn.addEventListener("click", closeVideoPlayer);
el.playerBackBtn?.addEventListener("click", closeVideoPlayer);
el.playerRetryBtn?.addEventListener("click", () => {
  if (state.currentPlayContext) {
    openVideoPlayer(state.currentPlayContext);
  }
});

el.playerPrevBtn.addEventListener("click", () => {
  const ctx = state.currentPlayContext;
  if (ctx?.episodeList && ctx.episodeIndex > 0) {
    const nextIdx = ctx.episodeIndex - 1;
    const ep = ctx.episodeList[nextIdx];
    const epKey = ep.mediaKey || ctx.mediaKey || "";
    openVideoPlayer({
      ...ctx,
      title: ep.title,
      subtitle: ep.subtitle,
      url: ep.url,
      mediaKey: epKey,
      resumeTime: getWatchProgress(epKey)?.position || 0,
      episodeIndex: nextIdx
    });
  }
});

el.playerNextBtn.addEventListener("click", () => {
  const ctx = state.currentPlayContext;
  if (ctx?.episodeList && ctx.episodeIndex < ctx.episodeList.length - 1) {
    const nextIdx = ctx.episodeIndex + 1;
    const ep = ctx.episodeList[nextIdx];
    const epKey = ep.mediaKey || ctx.mediaKey || "";
    openVideoPlayer({
      ...ctx,
      title: ep.title,
      subtitle: ep.subtitle,
      url: ep.url,
      mediaKey: epKey,
      resumeTime: getWatchProgress(epKey)?.position || 0,
      episodeIndex: nextIdx
    });
  }
});

const copyCurrentStreamUrl = async () => {
  if (!state.currentPlayContext?.url) return;
  try {
    const fullUrl = new URL(state.currentPlayContext.url, window.location.origin).toString();
    await navigator.clipboard.writeText(fullUrl);
    el.playerCopyUrlBtn.textContent = "Copied!";
    el.playerCopyFallbackBtn.textContent = "Copied!";
    setTimeout(() => {
      el.playerCopyUrlBtn.textContent = "Copy Link";
      el.playerCopyFallbackBtn.textContent = "Copy Link";
    }, 1500);
  } catch {
    // Clipboard fallback
  }
};

el.playerCopyUrlBtn.addEventListener("click", copyCurrentStreamUrl);
el.playerCopyFallbackBtn.addEventListener("click", copyCurrentStreamUrl);

el.playerDownloadBtn?.addEventListener("click", () => {
  const ctx = state.currentPlayContext;
  if (!ctx?.url || ctx.localFile || ctx.mediaType === "live") return;
  el.playerDownloadBtn.textContent = "Queued";
  setTimeout(() => {
    if (el.playerDownloadBtn) el.playerDownloadBtn.textContent = "Download";
  }, 1500);
  startMediaDownload({
    key: ctx.mediaKey || ctx.url,
    title: ctx.title || "NetFilla Video",
    subtitle: ctx.subtitle || "",
    url: ctx.url,
    poster: ctx.poster || "",
    mediaType: ctx.mediaType || "movie"
  });
});

el.playerVlcBtn.addEventListener("click", () => {
  if (state.currentPlayContext?.url) {
    openInVlc(state.currentPlayContext.url, state.currentPlayContext.title);
  }
});

el.playerOutplayerBtn?.addEventListener("click", () => {
  if (state.currentPlayContext?.url) {
    openInOutplayer(state.currentPlayContext.url);
  }
});

el.playerVlcFallbackBtn.addEventListener("click", () => {
  if (state.currentPlayContext?.url) {
    openInVlc(state.currentPlayContext.url, state.currentPlayContext.title);
  }
});

const debouncedMoviesFilter = debounce(() => {
  state.dirtyTabs.add("movies");
  renderMovies(true);
}, 180);

el.moviesFilterInput?.addEventListener("input", () => {
  state.moviesQuery = el.moviesFilterInput.value;
  debouncedMoviesFilter();
});

el.moviesSortSelect?.addEventListener("change", () => {
  state.moviesSort = el.moviesSortSelect.value || "default";
  state.dirtyTabs.add("movies");
  renderMovies(true);
});

const debouncedSeriesFilter = debounce(() => {
  state.dirtyTabs.add("series");
  renderSeries(true);
}, 180);

el.seriesFilterInput?.addEventListener("input", () => {
  state.seriesQuery = el.seriesFilterInput.value;
  debouncedSeriesFilter();
});

el.seriesSortSelect?.addEventListener("change", () => {
  state.seriesSort = el.seriesSortSelect.value || "default";
  state.dirtyTabs.add("series");
  renderSeries(true);
});

el.heroPrevBtn?.addEventListener("click", () => {
  const len = state.heroItems?.length || 0;
  if (len <= 1) return;
  state.heroIndex = (state.heroIndex - 1 + len) % len;
  renderActiveHeroSlide();
});

el.heroNextBtn?.addEventListener("click", () => {
  const len = state.heroItems?.length || 0;
  if (len <= 1) return;
  state.heroIndex = (state.heroIndex + 1) % len;
  renderActiveHeroSlide();
});

for (const viewEl of document.querySelectorAll(".app-view")) {
  viewEl.addEventListener("scroll", () => {
    if (viewEl.classList.contains("active")) {
      el.appHeader.classList.toggle("scrolled", viewEl.scrollTop > 24);
    }
  });
}

el.playerModeMovi?.addEventListener("click", () => applyPlayerMode("movi"));
el.playerModeClassic.addEventListener("click", () => applyPlayerMode("classic"));
el.playerModePro.addEventListener("click", () => applyPlayerMode("pro"));

el.playerAudioSelect.addEventListener("change", () => {
  const val = el.playerAudioSelect.value;
  const targetVideo = getActiveVideoEl();
  if (val.startsWith("movi:") && state.moviInstance?.player) {
    state.moviInstance.player.selectAudioTrack?.(Number(val.slice(5)));
  } else if (val.startsWith("hls:") && state.hlsInstance) {
    state.hlsInstance.audioTrack = Number(val.slice(4));
  } else if (val.startsWith("native:") && targetVideo?.audioTracks) {
    const targetIdx = Number(val.slice(7));
    for (let i = 0; i < targetVideo.audioTracks.length; i += 1) {
      targetVideo.audioTracks[i].enabled = i === targetIdx;
    }
  }
});

el.playerSubSelect.addEventListener("change", () => {
  const val = el.playerSubSelect.value;
  const targetVideo = getActiveVideoEl();
  const textTracks = targetVideo?.textTracks || [];
  if (val === "-1") {
    state.activeExternalSubIdx = -1;
    if (state.moviInstance?.player) {
      state.moviInstance.player.selectSubtitleTrack?.(null);
      return;
    }
    if (state.artInstance) state.artInstance.subtitle.show = false;
    if (state.hlsInstance) state.hlsInstance.subtitleTrack = -1;
    for (let i = 0; i < textTracks.length; i += 1) textTracks[i].mode = "disabled";
    return;
  }
  if (val.startsWith("movi:") && state.moviInstance?.player) {
    state.activeExternalSubIdx = -1;
    state.moviInstance.player.selectSubtitleTrack?.(Number(val.slice(5)));
    return;
  }
  if (val.startsWith("ext:")) {
    const subIdx = Number(val.slice(4));
    const sub = state.externalSubs[subIdx];
    if (!sub) return;
    state.activeExternalSubIdx = subIdx;
    if (state.hlsInstance) state.hlsInstance.subtitleTrack = -1;
    if (state.artInstance) {
      state.artInstance.subtitle.switch(sub.url, { name: sub.label, type: "vtt" });
      state.artInstance.subtitle.show = true;
    } else {
      for (let i = 0; i < textTracks.length; i += 1) {
        textTracks[i].mode = textTracks[i].label === `File: ${sub.label}` ? "showing" : "disabled";
      }
    }
    return;
  }
  if (val.startsWith("hls:") && state.hlsInstance) {
    state.activeExternalSubIdx = -1;
    if (state.artInstance) state.artInstance.subtitle.show = false;
    for (let i = 0; i < textTracks.length; i += 1) {
      if (textTracks[i].label?.startsWith("File:")) textTracks[i].mode = "disabled";
    }
    state.hlsInstance.subtitleTrack = Number(val.slice(4));
    state.hlsInstance.subtitleDisplay = true;
    return;
  }
  if (val.startsWith("text:")) {
    state.activeExternalSubIdx = -1;
    if (state.artInstance) state.artInstance.subtitle.show = false;
    if (state.hlsInstance) state.hlsInstance.subtitleTrack = -1;
    const targetIdx = Number(val.slice(5));
    for (let i = 0; i < textTracks.length; i += 1) {
      textTracks[i].mode = i === targetIdx ? "showing" : "disabled";
    }
  }
});

el.playerSubFileBtn.addEventListener("click", () => el.playerSubFileInput.click());
el.playerSubFileInput.addEventListener("change", async () => {
  const file = el.playerSubFileInput.files?.[0];
  if (!file) return;
  try {
    const label = file.name.replace(/\.[^.]+$/, "");
    if (state.moviInstance && typeof state.moviInstance.addSubtitleFile === "function") {
      await state.moviInstance.addSubtitleFile(file, label);
      refreshSubtitleSelect();
      return;
    }
    const raw = await file.text();
    const isSrt = file.name.toLowerCase().endsWith(".srt") || !raw.trim().startsWith("WEBVTT");
    const vttText = isSrt ? convertSrtToVtt(raw) : raw;
    const blobUrl = URL.createObjectURL(new Blob([vttText], { type: "text/vtt" }));
    state.externalSubUrls.push(blobUrl);

    const subIdx = state.externalSubs.length;
    state.externalSubs.push({ label, url: blobUrl });
    state.activeExternalSubIdx = subIdx;

    if (state.hlsInstance) state.hlsInstance.subtitleTrack = -1;

    if (state.artInstance) {
      state.artInstance.subtitle.switch(blobUrl, { name: label, type: "vtt" });
      state.artInstance.subtitle.show = true;
      refreshSubtitleSelect();
    } else {
      const track = document.createElement("track");
      track.kind = "subtitles";
      track.label = `File: ${label}`;
      track.srclang = "en";
      track.src = blobUrl;
      track.dataset.customSub = "1";
      track.default = true;
      el.video.appendChild(track);
      setTimeout(() => {
        const tracks = el.video.textTracks || [];
        for (let i = 0; i < tracks.length; i += 1) {
          tracks[i].mode = tracks[i].label === track.label ? "showing" : "disabled";
        }
        refreshSubtitleSelect();
      }, 30);
    }
  } catch {
    alert("Could not read subtitle file.");
  } finally {
    el.playerSubFileInput.value = "";
  }
});

el.playerQualitySelect.addEventListener("change", () => {
  if (!state.hlsInstance) return;
  state.hlsInstance.currentLevel = Number(el.playerQualitySelect.value);
});

const togglePlayPause = () => {
  const v = getActiveVideoEl();
  if (!v) return;
  if (v.paused) Promise.resolve(v.play()).catch(() => {});
  else v.pause();
};

const seekBy = (deltaSec) => {
  const v = getActiveVideoEl();
  if (!v || !Number.isFinite(v.duration)) return;
  v.currentTime = Math.max(0, Math.min(v.duration, (v.currentTime || 0) + deltaSec));
};

document.addEventListener("keydown", (evt) => {
  if (["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName)) return;
  if (evt.key === "/" && el.playerModal.classList.contains("hidden") && el.detailsModal.classList.contains("hidden")) {
    evt.preventDefault();
    switchTab("search");
    return;
  }
  if (el.playerModal.classList.contains("hidden")) return;
  const v = getActiveVideoEl();
  if (evt.key === " " || evt.key.toLowerCase() === "k") {
    evt.preventDefault();
    togglePlayPause();
  } else if (evt.key === "ArrowLeft") {
    evt.preventDefault();
    seekBy(-10);
  } else if (evt.key === "ArrowRight") {
    evt.preventDefault();
    seekBy(10);
  } else if (evt.key.toLowerCase() === "m") {
    if (v) v.muted = !v.muted;
  } else if (evt.key.toLowerCase() === "f") {
    if (state.moviInstance) {
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      } else {
        Promise.resolve(state.moviInstance.requestFullscreen?.()).catch(() => {});
      }
    } else if (state.artInstance) {
      state.artInstance.fullscreen = !state.artInstance.fullscreen;
    } else if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      el.playerStage.requestFullscreen?.().catch(() => {});
    }
  } else if (evt.key === "Escape") {
    closeVideoPlayer();
  }
});

el.profileNameForm.addEventListener("submit", (evt) => {
  evt.preventDefault();
  const nextName = el.profileNameInput.value.trim() || "NetFilla";
  const activeProf = getActiveProfile();
  if (activeProf) {
    activeProf.name = nextName;
    writeJsonStorage(STORAGE_PROFILES_KEY, state.profiles);
  }
  state.profileName = nextName;
  try {
    localStorage.setItem(STORAGE_PROFILE_KEY, nextName);
  } catch {
    // ignore storage errors
  }
  renderHeader();
  renderProfileModal();
});

el.profileAddBtn?.addEventListener("click", () => {
  const activeProf = getActiveProfile();
  const typed = (el.profileNameInput?.value || "").trim();
  const nextNum = state.profiles.length + 1;
  const newName = typed && typed !== activeProf?.name ? typed : `Profile ${nextNum}`;
  const theme = PROFILE_THEMES[state.profiles.length % PROFILE_THEMES.length] || PROFILE_THEMES[0];
  const newProf = {
    id: `p_${Date.now().toString(36)}`,
    name: newName,
    color: theme.bg
  };
  state.profiles = [...state.profiles, newProf];
  writeJsonStorage(STORAGE_PROFILES_KEY, state.profiles);
  switchActiveProfile(newProf.id);
});

el.profileOpenMylistBtn?.addEventListener("click", () => {
  el.accountModal.close();
  switchTab("my-list");
});

el.profileOpenDownloadsBtn?.addEventListener("click", () => {
  el.accountModal.close();
  switchTab("downloads");
});

el.headerAccountBtn.addEventListener("click", () => {
  renderProfileModal();
  el.accountModal.showModal();
});

for (const btn of document.querySelectorAll("[data-close-dialog]")) {
  btn.addEventListener("click", () => {
    document.getElementById(btn.dataset.closeDialog)?.close();
  });
}

el.accountRefreshBtn.addEventListener("click", async () => {
  el.accountRefreshBtn.disabled = true;
  el.accountRefreshBtn.textContent = "Refreshing...";
  try {
    await loadBackendCatalog({ refresh: true });
    el.accountModal.close();
  } catch (err) {
    alert(`Refresh failed: ${err.message}`);
  } finally {
    el.accountRefreshBtn.disabled = false;
    el.accountRefreshBtn.textContent = "Refresh Library";
  }
});

el.accountClearHistoryBtn?.addEventListener("click", () => {
  state.history = [];
  state.progressMap = {};
  writeJsonStorage(profileKey(STORAGE_HISTORY_KEY, state.activeProfileId), []);
  writeJsonStorage(profileKey(STORAGE_PROGRESS_KEY, state.activeProfileId), {});
  renderHistory();
  renderActiveHeroSlide();
  el.accountModal.close();
});

window.addEventListener("pagehide", destroyAllLiquidGlass);

if (typeof navigator !== "undefined" && "serviceWorker" in navigator && window.location.protocol.startsWith("http")) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}

bootstrap();
