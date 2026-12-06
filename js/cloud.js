// ── Cloud sync (Supabase) ────────────────────────────────────────
// localStorage stays the fast local copy. When you are signed in, the
// same data (videos, tags, channel memory) is mirrored to one row in
// the `user_data` table, so every device you sign in on sees it.
// View/sort/filter preferences stay per-device on purpose.

const cloud = {
  client: null,
  user: null,
  lastSeen: null, // server updated_at we last saw or wrote
  dirty: false, // local changes not yet pushed
  pushing: false,
  timer: null,
  state: "off", // off | out | syncing | synced | error
};

function cloudConfigured() {
  return (
    window.supabase &&
    window.SUPABASE_URL &&
    window.SUPABASE_ANON_KEY &&
    !window.SUPABASE_URL.includes("YOUR-PROJECT") &&
    !window.SUPABASE_ANON_KEY.includes("YOUR-ANON-KEY")
  );
}

function cloudKey(v) {
  return `${v.type || "video"}:${v.id}`;
}

function persistLocal() {
  localStorage.setItem("yt-db", JSON.stringify(videos));
  localStorage.setItem("yt-db-tags", JSON.stringify(suggestedTags));
}

// Union merge: used when this device has changes the cloud hasn't seen.
function mergeRemote(remote) {
  const byKey = new Map(videos.map((v) => [cloudKey(v), v]));
  (remote.videos || []).forEach((rv) => {
    if (!rv || !rv.id) return;
    const lv = byKey.get(cloudKey(rv));
    if (!lv) {
      videos.push(rv);
      byKey.set(cloudKey(rv), rv);
      return;
    }
    const seen = new Set();
    lv.tags = [...(lv.tags || []), ...(rv.tags || [])].filter((t) => {
      const k = t.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    lv.watched = !!(lv.watched || rv.watched);
    lv.fav = !!(lv.fav || rv.fav);
    if (!lv.duration && rv.duration) lv.duration = rv.duration;
  });

  (remote.suggested_tags || []).forEach((t) => {
    if (!suggestedTags.some((x) => x.toLowerCase() === t.toLowerCase()))
      suggestedTags.push(t);
  });

  const map = getChannelTags();
  Object.entries(remote.channel_tags || {}).forEach(([author, tags]) => {
    map[author] = [...new Set([...(map[author] || []), ...tags])];
  });
  localStorage.setItem("yt-db-channel-tags", JSON.stringify(map));
  persistLocal();
}

// Replace: used when this device has no unsynced changes (so cloud is newer).
function replaceWithRemote(remote) {
  videos = Array.isArray(remote.videos) ? remote.videos : [];
  suggestedTags = Array.isArray(remote.suggested_tags)
    ? remote.suggested_tags
    : suggestedTags;
  localStorage.setItem(
    "yt-db-channel-tags",
    JSON.stringify(remote.channel_tags || {}),
  );
  persistLocal();
}

async function fetchRemote() {
  const { data, error } = await cloud.client
    .from("user_data")
    .select("*")
    .eq("user_id", cloud.user.id)
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function pushCloud() {
  if (!cloud.user || cloud.pushing) return;
  cloud.pushing = true;
  setCloudState("syncing");
  try {
    const remote = await fetchRemote();
    // Someone (another device) wrote since we last looked: fold it in first.
    if (remote && remote.updated_at !== cloud.lastSeen) {
      mergeRemote(remote);
      render();
    }
    cloud.dirty = false;
    const { data, error } = await cloud.client
      .from("user_data")
      .upsert({
        user_id: cloud.user.id,
        videos,
        suggested_tags: suggestedTags,
        channel_tags: getChannelTags(),
      })
      .select("updated_at")
      .single();
    if (error) throw error;
    cloud.lastSeen = data.updated_at;
    setCloudState("synced");
  } catch (err) {
    cloud.dirty = true;
    console.error("Cloud sync failed:", err);
    setCloudState("error", err.message);
  } finally {
    cloud.pushing = false;
    if (cloud.dirty && cloud.state !== "error") scheduleCloudSync();
  }
}

// Called by save() in app.js after every local change.
function scheduleCloudSync() {
  if (!cloud.user) return;
  cloud.dirty = true;
  clearTimeout(cloud.timer);
  cloud.timer = setTimeout(pushCloud, 1500);
}

// Pick up changes made on another device (when you come back to the tab).
async function pullIfClean() {
  if (!cloud.user || cloud.dirty || cloud.pushing) return;
  try {
    const remote = await fetchRemote();
    if (remote && remote.updated_at !== cloud.lastSeen && !cloud.dirty) {
      replaceWithRemote(remote);
      cloud.lastSeen = remote.updated_at;
      render();
      showStatus("☁ Updated from cloud");
    }
    setCloudState("synced");
  } catch (err) {
    setCloudState("error", err.message);
  }
}

async function onSignedIn(user) {
  if (cloud.user && cloud.user.id === user.id) return;
  cloud.user = user;
  cloud.lastSeen = null;
  setCloudState("syncing");
  await pushCloud(); // first sync merges this device's data with the cloud's
  render();
  if (cloud.state === "synced") showStatus("☁ Signed in and synced");
}

async function initCloud() {
  setCloudState(cloudConfigured() ? "out" : "off");
  if (!cloudConfigured()) return;

  cloud.client = window.supabase.createClient(
    window.SUPABASE_URL,
    window.SUPABASE_ANON_KEY,
  );
  cloud.client.auth.onAuthStateChange((event, session) => {
    // Defer: don't call Supabase from inside this callback.
    setTimeout(() => {
      if (session && session.user) onSignedIn(session.user);
      else if (event === "SIGNED_OUT") {
        cloud.user = null;
        cloud.lastSeen = null;
        cloud.dirty = false;
        setCloudState("out");
      }
    }, 0);
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") pullIfClean();
    else if (cloud.dirty) pushCloud();
  });
}

// ── Account UI ──
function setCloudState(state, detail) {
  cloud.state = state;
  const btn = document.getElementById("cloudBtn");
  if (btn) {
    const labels = {
      off: "☁ Sign in",
      out: "☁ Sign in",
      syncing: "☁ Syncing…",
      synced: "☁ Synced",
      error: "☁ Sync error",
    };
    btn.textContent = labels[state];
    btn.className = "cloud-btn " + state;
    btn.title = detail || "";
  }
  if (document.getElementById("cloudModal")?.classList.contains("open"))
    renderCloudModal();
}

function openCloudModal() {
  document.getElementById("cloudModal").classList.add("open");
  renderCloudModal();
}

function closeCloudModal(e) {
  if (!e || e.target.id === "cloudModal")
    document.getElementById("cloudModal").classList.remove("open");
}

function renderCloudModal() {
  const body = document.getElementById("cloudBody");
  if (cloud.state === "off") {
    body.innerHTML = `<p class="tm-empty">Cloud sync isn't set up yet. Add your Supabase URL and anon key to <b>js/config.js</b> (see README).</p>`;
  } else if (cloud.user) {
    body.innerHTML = `
      <p class="cloud-line">Signed in as <b>${escapeHtml(cloud.user.email)}</b></p>
      <p class="tm-empty">${cloud.state === "error" ? "Last sync failed. It will retry on your next change." : "Your videos and tags sync across your devices."}</p>
      <div class="modal-btns">
        <button class="btn" onclick="cloudSignOut()">Sign out</button>
        <button class="btn btn-primary" onclick="pushCloud()">Sync now</button>
      </div>`;
  } else {
    body.innerHTML = `
      <input id="cloudEmail" type="email" placeholder="Email" autocomplete="email" />
      <input id="cloudPass" type="password" placeholder="Password (6+ characters)" autocomplete="current-password" />
      <p class="tm-empty" id="cloudMsg"></p>
      <div class="modal-btns">
        <button class="btn" onclick="cloudSignUp()">Create account</button>
        <button class="btn btn-primary" onclick="cloudSignIn()">Sign in</button>
      </div>`;
    document.getElementById("cloudPass").addEventListener("keydown", (e) => {
      if (e.key === "Enter") cloudSignIn();
    });
  }
}

function cloudMsg(text) {
  const el = document.getElementById("cloudMsg");
  if (el) el.textContent = text;
}

function cloudCreds() {
  return {
    email: document.getElementById("cloudEmail").value.trim(),
    password: document.getElementById("cloudPass").value,
  };
}

async function cloudSignIn() {
  const creds = cloudCreds();
  if (!creds.email || !creds.password) return cloudMsg("Enter email and password.");
  cloudMsg("Signing in…");
  const { error } = await cloud.client.auth.signInWithPassword(creds);
  if (error) return cloudMsg(error.message);
  closeCloudModal();
}

async function cloudSignUp() {
  const creds = cloudCreds();
  if (!creds.email || creds.password.length < 6)
    return cloudMsg("Enter an email and a password of 6+ characters.");
  cloudMsg("Creating account…");
  const { data, error } = await cloud.client.auth.signUp(creds);
  if (error) return cloudMsg(error.message);
  if (!data.session)
    return cloudMsg("Check your email to confirm, then sign in.");
  closeCloudModal();
}

async function cloudSignOut() {
  await cloud.client.auth.signOut();
  closeCloudModal();
  showStatus("Signed out. Your data stays on this device.");
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeCloudModal();
});

initCloud();
