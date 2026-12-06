  let videos = JSON.parse(localStorage.getItem("yt-db") || "[]");
  let activeTags = [];
  let currentView = "grid";
  let pendingTagVideoId = null;
  let searchQuery = "";
  let statusFilter = localStorage.getItem("yt-db-status") || "all";
  let lastFiltered = [];
  let sortMode = localStorage.getItem("yt-db-sort") || "newest";

  let suggestedTags = JSON.parse(localStorage.getItem("yt-db-tags")) || [
    "Technology",
    "Movies",
    "Music",
    "Gaming",
    "News",
    "Education",
    "Comedy",
    "Sports",
    "Travel",
    "Food",
    "Science",
    "Business",
    "Health",
    "Immigration",
    "Country",
    "Entertainment",
    "Figures",
    "Self Improvement",
  ];

  function save() {
    localStorage.setItem("yt-db", JSON.stringify(videos));
    if (typeof scheduleCloudSync === "function") scheduleCloudSync();
  }

  // ── Automatic tagging ──────────────────────────────────────────
  // 1) Channel memory: whenever you tag a video by hand, that tag is
  //    remembered for the channel and applied to its future videos.
  // 2) Keyword rules: title/channel words map to tags (edit freely).
  const KEYWORD_RULES = {
    Technology: ["javascript", "python", "react", "css", "html", "coding", "programming", "developer", "software", "tech", "ai", "linux", "api", "github", "web dev", "android", "iphone", "laptop", "computer"],
    Gaming: ["gameplay", "gaming", "playthrough", "walkthrough", "minecraft", "fortnite", "ps5", "xbox", "steam", "speedrun", "esports"],
    Music: ["official video", "official audio", "lyrics", "song", "album", "live performance", "remix", "concert", "playlist mix"],
    Movies: ["trailer", "movie", "film", "cinema", "box office", "netflix", "imdb", "review of", "scene"],
    News: ["breaking", "news", "headlines", "election", "politics", "report", "update today"],
    Education: ["tutorial", "lecture", "course", "learn", "explained", "how to", "lesson", "crash course", "beginner", "university"],
    Comedy: ["funny", "comedy", "stand up", "stand-up", "prank", "meme", "sketch", "standup"],
    Sports: ["football", "soccer", "nba", "highlights", "match", "goals", "premier league", "fifa", "workout", "ufc", "tennis"],
    Travel: ["travel", "vlog", "trip", "tour", "visit", "airport", "hotel", "destination", "backpacking"],
    Food: ["recipe", "cooking", "food", "restaurant", "chef", "baking", "kitchen", "meal"],
    Science: ["science", "physics", "chemistry", "biology", "space", "nasa", "quantum", "astronomy", "experiment"],
    Business: ["business", "startup", "entrepreneur", "marketing", "investing", "stock", "finance", "money", "economy", "sales"],
    Health: ["health", "fitness", "nutrition", "diet", "mental health", "sleep", "doctor", "medical", "yoga"],
    Immigration: ["immigration", "visa", "green card", "citizenship", "migrate", "relocate", "work abroad"],
    "Self Improvement": ["productivity", "motivation", "habits", "self improvement", "mindset", "discipline", "success", "growth"],
  };

  function escapeRegex(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  const KEYWORD_REGEX = Object.fromEntries(
    Object.entries(KEYWORD_RULES).map(([tag, words]) => [
      tag,
      new RegExp("\\b(" + words.map(escapeRegex).join("|") + ")\\b", "i"),
    ]),
  );

  function getChannelTags() {
    try {
      return JSON.parse(localStorage.getItem("yt-db-channel-tags") || "{}");
    } catch {
      return {};
    }
  }

  function learnChannelTag(author, tag) {
    if (!author || author === "Playlist") return;
    const map = getChannelTags();
    map[author] = [...new Set([...(map[author] || []), tag])];
    localStorage.setItem("yt-db-channel-tags", JSON.stringify(map));
  }

  function unlearnChannelTag(author, tag) {
    const map = getChannelTags();
    if (!map[author]) return;
    map[author] = map[author].filter((t) => t !== tag);
    if (!map[author].length) delete map[author];
    localStorage.setItem("yt-db-channel-tags", JSON.stringify(map));
  }

  function autoTags(title, author) {
    const found = new Set(getChannelTags()[author] || []);
    const text = (title || "") + " " + (author || "");
    for (const [tag, re] of Object.entries(KEYWORD_REGEX)) {
      if (re.test(text)) found.add(tag);
    }
    // Keep at most 3 tags; channel-learned tags come first.
    const result = [...found].slice(0, 3);
    let changed = false;
    result.forEach((t) => {
      if (!suggestedTags.includes(t)) {
        suggestedTags.push(t);
        changed = true;
      }
    });
    if (changed)
      localStorage.setItem("yt-db-tags", JSON.stringify(suggestedTags));
    return result;
  }

  // Tags existing videos that have never been auto-tagged (runs once per video).
  function backfillAutoTags() {
    let changed = false;
    videos.forEach((v) => {
      if (v.autoTagged) return;
      v.autoTagged = true;
      if (!v.tags || !v.tags.length) {
        v.tags = autoTags(v.title, v.author);
      }
      changed = true;
    });
    if (changed) save();
  }

  // Escapes text before it's dropped into innerHTML. Video titles/authors
  // come from YouTube's oEmbed response and tags come from free-text
  // input, so neither can be trusted to be safe HTML.
  function escapeHtml(str) {
    return String(str ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  }

  // Escapes text for safe use inside a single-quoted JS string that
  // itself sits inside an HTML attribute (e.g. onclick="fn('${...}')").
  function escapeJsAttr(str) {
    return String(str ?? "")
      .replace(/\\/g, "\\\\")
      .replace(/'/g, "\\'")
      .replace(/"/g, "&quot;")
      .replace(/\n/g, "\\n");
  }

  function extractItem(url) {
    try {
      url = url.trim();

      const playlistMatch = url.match(/[?&]list=([^&]+)/);
      if (playlistMatch) {
        return { type: "playlist", id: playlistMatch[1] };
      }

      const videoMatch = url.match(
        /(?:youtube\.com\/(?:watch\?v=|shorts\/)|youtu\.be\/)([^&?\n]+)/,
      );

      if (videoMatch) {
        return { type: "video", id: videoMatch[1] };
      }

      return null;
    } catch {
      return null;
    }
  }

  let statusTimer;
  function showStatus(msg, isError) {
    const el = document.getElementById("statusBar");
    el.textContent = msg;
    el.className = "show" + (isError ? " error" : "");
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => (el.className = ""), 3000);
  }

  // ── Duration lookup via the hidden YouTube IFrame Player API ──
  // oEmbed doesn't expose duration, so we spin up a tiny hidden player
  // per video (one at a time), read player.getDuration(), cache it on
  // the video object, then destroy the player.
  let ytApiReady = false;
  let ytApiLoading = false;
  const durationQueue = [];
  let durationQueueRunning = false;

  function formatDuration(totalSeconds) {
    totalSeconds = Math.round(totalSeconds);
    const h = Math.floor(totalSeconds / 3600);
    const m = Math.floor((totalSeconds % 3600) / 60);
    const s = totalSeconds % 60;
    if (h > 0) {
      return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    }
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  function ensureYouTubeApi() {
    if (ytApiReady || ytApiLoading) return;
    ytApiLoading = true;

    window.onYouTubeIframeAPIReady = function () {
      ytApiReady = true;
      ytApiLoading = false;
      processDurationQueue();
    };

    const tag = document.createElement("script");
    tag.src = "https://www.youtube.com/iframe_api";
    tag.onerror = () => {
      console.warn(
        "[duration] could not load the YouTube IFrame API script — check your internet connection or ad-blocker/content-blocker settings",
      );
      ytApiLoading = false;
    };
    document.head.appendChild(tag);
  }

  function queueDurationFetch(videoId) {
    if (durationQueue.includes(videoId)) return;
    const v = videos.find((v) => v.id === videoId);
    if (!v || v.type === "playlist" || v.duration) return;
    durationQueue.push(videoId);
    ensureYouTubeApi();
    if (ytApiReady) processDurationQueue();
  }

  function processDurationQueue() {
    if (durationQueueRunning) return;
    if (!ytApiReady) return;
    const videoId = durationQueue.shift();
    if (!videoId) return;
    durationQueueRunning = true;

    const host = document.getElementById("durationPlayerHost");
    const mount = document.createElement("div");
    host.appendChild(mount);

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      try {
        player.destroy();
      } catch {}
      mount.remove();
      durationQueueRunning = false;
      processDurationQueue();
    };

    const safetyTimer = setTimeout(() => {
      console.warn(
        `[duration] timed out waiting for video ${videoId} (if you opened this file by double-clicking it, YouTube's player often can't report back over a file:// address — try serving the folder with e.g. "python3 -m http.server" and opening it via http://localhost instead)`,
      );
      updateDurationBadge(videoId, null, true);
      finish();
    }, 8000);

    let player;
    try {
      player = new YT.Player(mount, {
        width: 200,
        height: 113,
        videoId,
        events: {
          onReady: (e) => {
            const dur = e.target.getDuration();
            if (dur && dur > 0) {
              const v = videos.find((v) => v.id === videoId);
              if (v) {
                v.duration = dur;
                save();
                updateDurationBadge(videoId, dur);
              }
            } else {
              console.warn(
                `[duration] got a zero/empty duration for ${videoId}`,
              );
              updateDurationBadge(videoId, null, true);
            }
            clearTimeout(safetyTimer);
            finish();
          },
          onError: (e) => {
            console.warn(
              `[duration] YT player error for ${videoId}:`,
              e.data,
            );
            updateDurationBadge(videoId, null, true);
            clearTimeout(safetyTimer);
            finish();
          },
        },
      });
    } catch (err) {
      console.warn(
        `[duration] failed to create player for ${videoId}:`,
        err,
      );
      updateDurationBadge(videoId, null, true);
      clearTimeout(safetyTimer);
      finish();
    }
  }

  function updateDurationBadge(videoId, dur, failed) {
    const badge = document.querySelector(
      `.duration-badge[data-video-id="${CSS.escape(videoId)}"]`,
    );
    if (!badge) return;
    if (failed) {
      badge.textContent = "N/A";
    } else if (dur) {
      badge.textContent = formatDuration(dur);
    }
  }

  async function addVideo() {
    const input = document.getElementById("urlInput");
    const url = input.value.trim();
    if (!url) return;

    const item = extractItem(url);

    if (!item) {
      showStatus("❌ Could not parse YouTube URL", true);
      return;
    }

    if (
      videos.find(
        (v) => v.id === item.id && (v.type || "video") === item.type,
      )
    ) {
      showStatus("⚠️ Already in your database", true);
      return;
    }

    const btn = document.getElementById("addBtn");
    const btnText = document.getElementById("addBtnText");
    btn.disabled = true;
    btnText.innerHTML = '<span class="spinner"></span>';

    try {
      if (item.type === "playlist") {
        let title = "YouTube Playlist";
        let author = "Playlist";
        let thumb = "";

        try {
          const res = await fetch(
            `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`,
          );

          if (res.ok) {
            const data = await res.json();
            title = data.title || title;
            author = data.author_name || author;
            thumb = data.thumbnail_url || "";
          }
        } catch {}

        videos.unshift({
          type: "playlist",
          id: item.id,
          title,
          author,
          thumb,
          url,
          tags: autoTags(title, author),
          autoTagged: true,
          addedAt: Date.now(),
        });

        save();
        render();
        input.value = "";
        showStatus("✓ Playlist added");
      } else {
        const res = await fetch(
          `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${item.id}&format=json`,
        );

        if (!res.ok) throw new Error("Video not found or private");

        const data = await res.json();

        videos.unshift({
          type: "video",
          id: item.id,
          title: data.title,
          author: data.author_name,
          thumb:
            data.thumbnail_url ||
            `https://img.youtube.com/vi/${item.id}/mqdefault.jpg`,
          url: `https://www.youtube.com/watch?v=${item.id}`,
          tags: autoTags(data.title, data.author_name),
          autoTagged: true,
          addedAt: Date.now(),
        });

        save();
        render();
        input.value = "";
        showStatus("✓ Added: " + data.title);
        queueDurationFetch(item.id);
      }
    } catch (e) {
      showStatus("❌ " + e.message, true);
    }

    btn.disabled = false;
    btnText.textContent = "+ Add Video";
  }

  function deleteVideo(id) {
    if (!confirm("Remove this video from your database?")) return;
    videos = videos.filter((v) => v.id !== id);
    save();
    render();
  }

  // ── Tag picker ─────────────────────────────────────────────────
  // Click any tag to add it. Type to filter; Enter adds the highlighted
  // match (↑/↓ to move), "," or Shift+Enter creates a brand-new tag.
  let tagItems = [];
  let tagHighlight = 0;
  let tagNavigated = false;
  let tagManage = false;

  function normalizeTag(s) {
    return String(s || "").trim().replace(/\s+/g, " ");
  }

  function findExistingTag(s) {
    const l = normalizeTag(s).toLowerCase();
    return suggestedTags.find((t) => t.toLowerCase() === l);
  }

  function openTagModal(id) {
    pendingTagVideoId = id;
    tagHighlight = 0;
    tagNavigated = false;
    tagManage = false;
    const input = document.getElementById("tagInput");
    input.value = "";
    renderTagModal();
    document.getElementById("tagModal").classList.add("open");
    setTimeout(() => input.focus(), 50);
  }

  function closeModal(e) {
    if (e.target.id === "tagModal")
      document.getElementById("tagModal").classList.remove("open");
  }

  function renderTagModal() {
    const v = videos.find((x) => x.id === pendingTagVideoId);
    const raw = document.getElementById("tagInput").value;
    const q = normalizeTag(raw).toLowerCase();
    const applied = v ? v.tags : [];
    const used = new Set(applied.map((t) => t.toLowerCase()));
    const counts = allTagCounts();

    document.getElementById("tagModalVideo").textContent = v ? v.title : "";

    // Tags already on this video (click to remove)
    document.getElementById("tagApplied").innerHTML = applied.length
      ? applied
          .map(
            (t, i) =>
              `<span class="tm-chip on" onclick="removeAppliedTag(${i})" title="Click to remove">${escapeHtml(t)}<span class="tm-x">✕</span></span>`,
          )
          .join("")
      : `<span class="tm-empty">No tags yet</span>`;

    // Suggestions: hide used ones, best matches first, then most-used
    const list = suggestedTags
      .filter((t) => !used.has(t.toLowerCase()))
      .filter((t) => !q || t.toLowerCase().includes(q))
      .sort((a, b) => {
        if (q) {
          const as = a.toLowerCase().startsWith(q);
          const bs = b.toLowerCase().startsWith(q);
          if (as !== bs) return as ? -1 : 1;
        }
        return (counts[b] || 0) - (counts[a] || 0) || a.localeCompare(b);
      });

    tagItems = list.map((t) => ({ tag: t }));
    if (q && !findExistingTag(q) && !used.has(q)) {
      tagItems.push({ tag: normalizeTag(raw), create: true });
    }
    if (tagHighlight >= tagItems.length)
      tagHighlight = Math.max(0, tagItems.length - 1);

    const showHl = !!q || tagNavigated;
    const box = document.getElementById("quickTags");
    box.innerHTML = tagItems.length
      ? tagItems
          .map((it, i) => {
            const cls =
              "tm-chip" +
              (it.create ? " create" : "") +
              (showHl && i === tagHighlight ? " hl" : "");
            if (it.create)
              return `<span class="${cls}" onclick="pickTag(${i})">+ Create “${escapeHtml(it.tag)}”</span>`;
            const n = counts[it.tag]
              ? `<span class="tm-n">${counts[it.tag]}</span>`
              : "";
            const del = tagManage
              ? `<span class="tm-x del" onclick="event.stopPropagation();deleteTagIdx(${i})" title="Delete this tag everywhere">✕</span>`
              : "";
            return `<span class="${cls}" onclick="pickTag(${i})">${escapeHtml(it.tag)}${n}${del}</span>`;
          })
          .join("")
      : `<div class="tm-empty">${q ? "Already on this video" : "No more tags. Type to create one."}</div>`;

    document.getElementById("tagManageBtn").textContent = tagManage
      ? "Done managing"
      : "Manage";

    const hl = box.querySelector(".hl");
    if (hl) hl.scrollIntoView({ block: "nearest" });
  }

  function pickTag(i) {
    const it = tagItems[i];
    if (it) commitTag(it.tag);
  }

  function commitTag(raw) {
    const typed = normalizeTag(raw);
    const v = videos.find((x) => x.id === pendingTagVideoId);
    if (!typed || !v) return;

    const tag = findExistingTag(typed) || typed; // reuse existing capitalisation
    if (v.tags.some((t) => t.toLowerCase() === tag.toLowerCase())) {
      showStatus("Already tagged: " + tag);
    } else {
      v.tags.push(tag);
      learnChannelTag(v.author, tag);
      if (!findExistingTag(tag)) {
        suggestedTags.push(tag);
        localStorage.setItem("yt-db-tags", JSON.stringify(suggestedTags));
      }
      save();
      render();
      showStatus("Tag added: " + tag);
    }

    const input = document.getElementById("tagInput");
    input.value = "";
    tagHighlight = 0;
    tagNavigated = false;
    renderTagModal();
    input.focus();
  }

  function removeAppliedTag(i) {
    const v = videos.find((x) => x.id === pendingTagVideoId);
    if (!v || !v.tags[i]) return;
    removeTag(v.id, v.tags[i]);
    renderTagModal();
  }

  function toggleTagManage() {
    tagManage = !tagManage;
    renderTagModal();
    document.getElementById("tagInput").focus();
  }

  function deleteTagIdx(i) {
    const it = tagItems[i];
    if (it && !it.create) deleteGlobalTag(it.tag);
  }

  function removeTag(videoId, tag) {
    const v = videos.find((v) => v.id === videoId);
    if (v) {
      v.tags = v.tags.filter((t) => t !== tag);
      unlearnChannelTag(v.author, tag);
      save();
      render();
    }
  }

  function setTag(tag) {
    if (tag === null) {
      activeTags = [];
    } else {
      if (activeTags.includes(tag)) {
        activeTags = activeTags.filter((t) => t !== tag);
      } else {
        activeTags.push(tag);
      }
    }
    render();
  }
  function setView(v) {
    currentView = v;
    localStorage.setItem("yt-db-view", v);
    document.getElementById("grid").className =
      v === "list" ? "list-view" : "";
    document.getElementById("gridBtn").className =
      "view-btn" + (v === "grid" ? " active" : "");
    document.getElementById("listBtn").className =
      "view-btn" + (v === "list" ? " active" : "");
  }

  function openVideo(url) {
    window.open(url, "_blank", "noopener");
  }

  function allTagCounts() {
    const counts = {};
    videos.forEach((v) =>
      v.tags.forEach((t) => {
        counts[t] = (counts[t] || 0) + 1;
      }),
    );
    return counts;
  }

  function render() {
    let filtered = activeTags.length
      ? videos.filter((v) =>
          activeTags.every((tag) => v.tags.includes(tag)),
        )
      : videos.slice();

    if (statusFilter === "unwatched") filtered = filtered.filter((v) => !v.watched);
    else if (statusFilter === "watched") filtered = filtered.filter((v) => v.watched);
    else if (statusFilter === "fav") filtered = filtered.filter((v) => v.fav);

    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      filtered = filtered.filter(
        (v) =>
          v.title.toLowerCase().includes(q) ||
          v.author.toLowerCase().includes(q) ||
          v.tags.some((t) => t.toLowerCase().includes(q)),
      );
    }

    filtered.sort((a, b) => {
      switch (sortMode) {
        case "oldest":
          return (a.addedAt || 0) - (b.addedAt || 0);
        case "title":
          return a.title.localeCompare(b.title);
        case "author":
          return a.author.localeCompare(b.author);
        case "shortest":
        case "longest": {
          // Items with no known duration (playlists, still loading) go last.
          const da = a.duration || 0;
          const db = b.duration || 0;
          if (!da && !db) return 0;
          if (!da) return 1;
          if (!db) return -1;
          return sortMode === "shortest" ? da - db : db - da;
        }
        case "newest":
        default:
          return (b.addedAt || 0) - (a.addedAt || 0);
      }
    });

    lastFiltered = filtered;
    const sc = {
      all: videos.length,
      unwatched: videos.filter((v) => !v.watched).length,
      watched: videos.filter((v) => v.watched).length,
      fav: videos.filter((v) => v.fav).length,
    };
    document.getElementById("statusList").innerHTML = [
      ["all", "All"],
      ["unwatched", "To watch"],
      ["watched", "Watched"],
      ["fav", "★ Favorites"],
    ]
      .map(
        ([k, l]) =>
          `<div class="tag-item${statusFilter === k ? " active" : ""}" onclick="setStatus('${k}')"><span>${l}</span><span class="tag-count">${sc[k]}</span></div>`,
      )
      .join("");
    const totalSec = filtered.reduce((s, v) => s + (v.duration || 0), 0);
    const totalTxt = totalSec
      ? " · " + (totalSec >= 3600 ? Math.floor(totalSec / 3600) + "h " : "") + Math.round((totalSec % 3600) / 60) + "m total"
      : "";
    const counts = allTagCounts();
    const allTags = Object.keys(counts).sort();

    document.getElementById("tag-all-count").textContent = videos.length;
    document.getElementById("headerCount").textContent =
      videos.length + " video" + (videos.length !== 1 ? "s" : "");
    document.getElementById("tag-all").className =
      "tag-item" + (activeTags.length === 0 ? " active" : "");

    document.getElementById("tagList").innerHTML = allTags
      .map(
        (t) =>
          `<div class="tag-item${activeTags.includes(t) ? " active" : ""}" onclick="setTag('${escapeJsAttr(t)}')">
    <span>${escapeHtml(t)}</span>
    <span class="tag-count">${counts[t]}</span>
  </div>`,
      )
      .join("");

    const toolbarLeft = document.getElementById("toolbarLeft");

    toolbarLeft.innerHTML = activeTags.length
      ? `<span class="active-filter-pill" onclick="setTag(null)">
  🏷 ${escapeHtml(activeTags.join(", "))} ×
 </span>
 <span style="font-size:13px;color:var(--text3)">
  ${filtered.length} video${filtered.length !== 1 ? "s" : ""}${totalTxt}
 </span>`
      : `<span style="font-size:13px;color:var(--text3)">
  ${filtered.length} video${filtered.length !== 1 ? "s" : ""}${totalTxt}
 </span>`;
    const emptyStateEl = document.getElementById("emptyState");
    emptyStateEl.style.display = filtered.length === 0 ? "block" : "none";
    document.getElementById("grid").style.display =
      filtered.length === 0 ? "none" : "";

    if (filtered.length === 0 && videos.length > 0) {
      emptyStateEl.querySelector("h2").textContent = "No matches";
      emptyStateEl.querySelector("p").textContent =
        "Try a different search term or clear your filters";
    } else {
      emptyStateEl.querySelector("h2").textContent = "No videos yet";
      emptyStateEl.querySelector("p").textContent =
        "Paste a YouTube link above to start building your database";
    }

    document.getElementById("grid").innerHTML = filtered
      .map(
        (v) => `
  <div class="card${v.watched ? " watched" : ""}">
    <button class="card-del" onclick="deleteVideo('${escapeJsAttr(v.id)}')" title="Remove video">✕</button>
    <div class="card-flags">
      <button class="card-flag fav${v.fav ? " on" : ""}" onclick="toggleFlag('${escapeJsAttr(v.id)}','fav')" title="Favorite">★</button>
      <button class="card-flag seen${v.watched ? " on" : ""}" onclick="toggleFlag('${escapeJsAttr(v.id)}','watched')" title="Mark as watched">✓</button>
    </div>
    <div class="card-thumb-wrap">
      <img class="card-thumb" src="${escapeHtml(v.thumb)}" alt="${escapeHtml(v.title)}"
        onerror="this.style.display='none';this.nextElementSibling.style.display='flex'"
        onclick="openVideo('${escapeJsAttr(v.url)}')" />
      <div class="card-thumb-placeholder" style="display:none" onclick="openVideo('${escapeJsAttr(v.url)}')">▶</div>
      ${
        v.type !== "playlist"
          ? `<span class="duration-badge" data-video-id="${escapeHtml(v.id)}">${v.duration ? formatDuration(v.duration) : "…"}</span>`
          : ""
      }
    </div>
    <div class="card-body">
      <div class="card-title" onclick="openVideo('${escapeJsAttr(v.url)}')">${escapeHtml(v.title)}</div>
      <div class="card-author">${escapeHtml(v.author)}</div>
      <div class="card-tags">
        ${v.tags
          .map(
            (t) => `
          <span class="chip" onclick="setTag('${escapeJsAttr(t)}')">
            ${escapeHtml(t)}
            <button class="chip-del" onclick="event.stopPropagation();removeTag('${escapeJsAttr(v.id)}','${escapeJsAttr(t)}')">✕</button>
          </span>`,
          )
          .join("")}
        <button class="add-tag-btn" onclick="openTagModal('${escapeJsAttr(v.id)}')">+ Add Tag</button>
      </div>
    </div>
  </div>
`,
      )
      .join("");

    // Kick off duration lookups for any video that doesn't have one cached yet.
    videos
      .filter((v) => v.type !== "playlist" && !v.duration)
      .forEach((v) => queueDurationFetch(v.id));
  }

  function deleteGlobalTag(tag) {
    if (!confirm(`Delete "${tag}" everywhere?`)) return;

    // Remove from global suggestions
    suggestedTags = suggestedTags.filter((t) => t !== tag);

    // Remove from all videos
    videos.forEach((video) => {
      video.tags = video.tags.filter((t) => t !== tag);
    });

    localStorage.setItem("yt-db-tags", JSON.stringify(suggestedTags));

    save();
    render();

    showStatus(`Deleted tag: ${tag}`);
    if (document.getElementById("tagModal").classList.contains("open"))
      renderTagModal();
  }
  document.getElementById("urlInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") addVideo();
  });
  const tagInputEl = document.getElementById("tagInput");
  tagInputEl.addEventListener("input", () => {
    tagHighlight = 0;
    tagNavigated = false;
    renderTagModal();
  });
  tagInputEl.addEventListener("keydown", (e) => {
    const typed = tagInputEl.value.trim();
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!tagItems.length) return;
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      tagHighlight =
        (tagHighlight + step + tagItems.length) % tagItems.length;
      tagNavigated = true;
      renderTagModal();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (e.shiftKey && typed) commitTag(typed);
      else if ((typed || tagNavigated) && tagItems[tagHighlight])
        commitTag(tagItems[tagHighlight].tag);
      else if (!typed)
        document.getElementById("tagModal").classList.remove("open");
    } else if (e.key === ",") {
      e.preventDefault();
      if (typed) commitTag(typed);
    }
  });

  document.getElementById("searchInput").addEventListener("input", (e) => {
    searchQuery = e.target.value;
    render();
  });

  const sortSelectEl = document.getElementById("sortSelect");
  sortSelectEl.value = sortMode;
  sortSelectEl.addEventListener("change", (e) => {
    sortMode = e.target.value;
    localStorage.setItem("yt-db-sort", sortMode);
    render();
  });

  // Escape key closes the tag modal, matching click-outside-to-close.
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      document.getElementById("tagModal").classList.remove("open");
    }
  });

  function exportData() {
    const payload = {
      exportedAt: new Date().toISOString(),
      videos,
      suggestedTags,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `yt-database-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showStatus("✓ Exported database");
  }

  document
    .getElementById("importFile")
    .addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if (!file) return;

      try {
        const text = await file.text();
        const data = JSON.parse(text);

        const importedVideos = Array.isArray(data)
          ? data // support importing a raw array too
          : Array.isArray(data.videos)
            ? data.videos
            : null;

        if (!importedVideos) {
          throw new Error("File doesn't look like a valid export");
        }

        const existingKeys = new Set(
          videos.map((v) => `${v.type || "video"}:${v.id}`),
        );
        let added = 0;

        importedVideos.forEach((v) => {
          if (!v || !v.id || !v.title) return;
          const key = `${v.type || "video"}:${v.id}`;
          if (existingKeys.has(key)) return;
          existingKeys.add(key);
          videos.push({
            type: v.type || "video",
            id: v.id,
            title: v.title,
            author: v.author || "",
            thumb: v.thumb || "",
            url: v.url || "",
            tags: Array.isArray(v.tags) ? v.tags : [],
            addedAt: v.addedAt || Date.now(),
            duration: v.duration || undefined,
            watched: !!v.watched,
            fav: !!v.fav,
          });
          added++;
        });

        if (Array.isArray(data.suggestedTags)) {
          data.suggestedTags.forEach((t) => {
            if (typeof t === "string" && !suggestedTags.includes(t)) {
              suggestedTags.push(t);
            }
          });
          localStorage.setItem("yt-db-tags", JSON.stringify(suggestedTags));
        }

        save();
        render();
        showStatus(`✓ Imported ${added} video${added !== 1 ? "s" : ""}`);
      } catch (err) {
        showStatus("❌ Import failed: " + err.message, true);
      }

      e.target.value = "";
    });

  function toggleFlag(id, key) {
    const v = videos.find((v) => v.id === id);
    if (!v) return;
    v[key] = !v[key];
    save();
    render();
  }

  function setStatus(k) {
    statusFilter = k;
    localStorage.setItem("yt-db-status", k);
    render();
  }

  function randomPick() {
    const pool = lastFiltered.filter((v) => !v.watched);
    const list = pool.length ? pool : lastFiltered;
    if (!list.length) return showStatus("Nothing to pick from", true);
    const v = list[Math.floor(Math.random() * list.length)];
    showStatus("🎲 " + v.title);
    openVideo(v.url);
  }

  // Press "/" anywhere to jump to search.
  document.addEventListener("keydown", (e) => {
    const tag = document.activeElement.tagName;
    if (e.key === "/" && tag !== "INPUT" && tag !== "TEXTAREA") {
      e.preventDefault();
      document.getElementById("searchInput").focus();
    }
  });

  setView(localStorage.getItem("yt-db-view") || "grid");
  backfillAutoTags();
  render();
