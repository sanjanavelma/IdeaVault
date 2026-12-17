/**
 * IdeaVault v2.0.0: brain-dump & idea prioritizer.
 *
 * Architecture (no frameworks, no build step):
 *   - Two interchangeable stores share one async API: list / create / update / remove / importMany.
 *       CloudStore → Supabase `ideas` table (when js/config.js has valid keys)
 *       LocalStore → localStorage (fallback; seeded with sample ideas)
 *   - `state` holds the in-memory ideas plus UI settings; render() redraws from it.
 */
(function () {
  "use strict";

  const APP_VERSION = "v2.0.0";
  const LS_IDEAS = "ideavault.ideas.v2";
  const LS_THEME = "ideavault.theme";
  const LS_SORT = "ideavault.sort";

  // ---------------------------------------------------------------------------
  // Scoring model
  // ---------------------------------------------------------------------------
  const URGENCY = {
    do_now: { weight: 50, label: "Do now" },
    weekend: { weight: 30, label: "Weekend" },
    someday: { weight: 15, label: "Someday" }
  };
  const EFFORT = {
    quick: { bonus: 20, rank: 0, label: "Quick win" },
    medium: { bonus: 10, rank: 1, label: "Medium" },
    big: { bonus: 0, rank: 2, label: "Big project" }
  };

  const COOLNESS_POINTS = 6; // per flower, so 1–5 flowers = 6–30 points

  /**
   * Priority = urgency weight + coolness × 6 + effort bonus.
   * Max 50 + 30 + 20 = 100 (do now, 5 flowers, quick win); min 15 + 6 + 0 = 21.
   */
  function priorityScore(idea) {
    const u = URGENCY[idea.urgency] ? URGENCY[idea.urgency].weight : 0;
    const e = EFFORT[idea.effort] ? EFFORT[idea.effort].bonus : 0;
    return u + (Number(idea.coolness) || 0) * COOLNESS_POINTS + e;
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function uuid() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") return window.crypto.randomUUID();
    // RFC4122-ish fallback for non-secure contexts (e.g. file://)
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
    });
  }

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[ch]));
  }

  /** Coerce any object (form data, imported JSON, DB row) into a valid idea. */
  function normalizeIdea(raw) {
    const r = raw || {};
    const coolness = Math.min(5, Math.max(1, parseInt(r.coolness, 10) || 3));
    const created = r.created_at && !isNaN(Date.parse(r.created_at)) ? new Date(r.created_at).toISOString() : new Date().toISOString();
    return {
      id: typeof r.id === "string" && UUID_RE.test(r.id) ? r.id : uuid(),
      title: String(r.title || "").trim().slice(0, 200),
      notes: String(r.notes || "").trim().slice(0, 1000),
      urgency: URGENCY[r.urgency] ? r.urgency : "someday",
      coolness: coolness,
      effort: EFFORT[r.effort] ? r.effort : "medium",
      tag: String(r.tag || "").trim().toLowerCase().slice(0, 30),
      done: Boolean(r.done),
      created_at: created
    };
  }

  function timeAgo(iso) {
    const s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 60) return "just now";
    const units = [["y", 31536000], ["mo", 2592000], ["d", 86400], ["h", 3600], ["m", 60]];
    for (const [label, secs] of units) {
      if (s >= secs) return Math.floor(s / secs) + label + " ago";
    }
    return "just now";
  }

  let toastTimer = null;
  function toast(msg) {
    const el = $("#toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
  }

  // ---------------------------------------------------------------------------
  // Stores
  // ---------------------------------------------------------------------------
  const SAMPLE_IDEAS = [
    { title: "Build a CLI that roasts my git commit messages", notes: "Node + a list of snarky templates. Ship it to npm for clout.", urgency: "weekend", coolness: 5, effort: "medium", tag: "coding" },
    { title: "Reply to that email I've been ignoring", notes: "It's been 9 days. It's getting awkward.", urgency: "do_now", coolness: 1, effort: "quick", tag: "life" },
    { title: "Learn to make proper ramen from scratch", notes: "Tonkotsu broth takes 12 hours. Commit.", urgency: "someday", coolness: 4, effort: "big", tag: "fun" },
    { title: "Finish the CSS Grid crash course", notes: "Only 2 videos left!", urgency: "do_now", coolness: 3, effort: "quick", tag: "learning" }
  ];

  /** localStorage-backed store. Seeds sample ideas the first time it runs. */
  const LocalStore = {
    mode: "local",
    _read() {
      try {
        const raw = localStorage.getItem(LS_IDEAS);
        if (raw === null) return null;
        const arr = JSON.parse(raw);
        return Array.isArray(arr) ? arr.map(normalizeIdea) : [];
      } catch (e) {
        return [];
      }
    },
    _write(ideas) {
      localStorage.setItem(LS_IDEAS, JSON.stringify(ideas));
    },
    async list() {
      let ideas = this._read();
      if (ideas === null) {
        // First visit: stagger timestamps so "Newest First" looks natural.
        ideas = SAMPLE_IDEAS.map((s, i) => normalizeIdea(Object.assign({}, s, {
          created_at: new Date(Date.now() - i * 3600 * 1000).toISOString()
        })));
        this._write(ideas);
      }
      return ideas;
    },
    async create(idea) {
      const ideas = this._read() || [];
      ideas.push(idea);
      this._write(ideas);
      return idea;
    },
    async update(id, patch) {
      const ideas = (this._read() || []).map((i) => (i.id === id ? normalizeIdea(Object.assign({}, i, patch)) : i));
      this._write(ideas);
      return ideas.find((i) => i.id === id);
    },
    async remove(id) {
      this._write((this._read() || []).filter((i) => i.id !== id));
    },
    async importMany(incoming) {
      // Merge by id: imported versions overwrite existing ones.
      const byId = new Map((this._read() || []).map((i) => [i.id, i]));
      incoming.forEach((i) => byId.set(i.id, i));
      this._write(Array.from(byId.values()));
    }
  };

  /** Supabase-backed store. */
  function createCloudStore(client) {
    const table = () => client.from("ideas");
    const check = ({ data, error }) => {
      if (error) throw error;
      return data;
    };
    return {
      mode: "cloud",
      async list() {
        return (check(await table().select("*").order("created_at", { ascending: false })) || []).map(normalizeIdea);
      },
      async create(idea) {
        return normalizeIdea(check(await table().insert(idea).select().single()));
      },
      async update(id, patch) {
        return normalizeIdea(check(await table().update(patch).eq("id", id).select().single()));
      },
      async remove(id) {
        check(await table().delete().eq("id", id));
      },
      async importMany(incoming) {
        check(await table().upsert(incoming, { onConflict: "id" }));
      }
    };
  }

  /** Decide which store to use. Falls back to LocalStore on any problem. */
  async function initStore() {
    const cfg = window.APP_CONFIG || {};
    const url = (cfg.SUPABASE_URL || "").trim();
    const key = (cfg.SUPABASE_ANON_KEY || "").trim();
    const hasKeys = /^https:\/\/.+/.test(url) && key.length > 20;

    if (!hasKeys) return { store: LocalStore, note: null };
    if (!window.supabase || typeof window.supabase.createClient !== "function") {
      return { store: LocalStore, note: "Supabase library failed to load: using Local Mode." };
    }
    try {
      const cloud = createCloudStore(window.supabase.createClient(url, key));
      const ideas = await cloud.list(); // also verifies the table & policies exist
      return { store: cloud, ideas: ideas, note: null };
    } catch (err) {
      console.error("[IdeaVault] Supabase unavailable, falling back to localStorage:", err);
      return { store: LocalStore, note: "Couldn't reach Supabase: using Local Mode." };
    }
  }

  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------
  const state = {
    store: LocalStore,
    ideas: [],
    filter: "all",
    search: "",
    sort: localStorage.getItem(LS_SORT) || "smart",
    pickedId: null
  };

  // ---------------------------------------------------------------------------
  // Sorting & filtering
  // ---------------------------------------------------------------------------
  const byNewest = (a, b) => new Date(b.created_at) - new Date(a.created_at);
  const byScore = (a, b) => priorityScore(b) - priorityScore(a) || byNewest(a, b);

  const SORTERS = {
    smart: byScore,
    coolest: (a, b) => b.coolness - a.coolness || byScore(a, b),
    quickest: (a, b) => EFFORT[a.effort].rank - EFFORT[b.effort].rank || byScore(a, b),
    newest: byNewest
  };

  function visibleIdeas() {
    const q = state.search.trim().toLowerCase();
    const sorter = SORTERS[state.sort] || SORTERS.smart;

    return state.ideas
      .filter((i) => {
        if (state.filter === "done") return i.done;
        if (state.filter !== "all") return !i.done && i.urgency === state.filter;
        return true;
      })
      .filter((i) => !q || (i.title + " " + i.notes + " " + i.tag).toLowerCase().includes(q))
      .sort((a, b) => (a.done - b.done) || sorter(a, b)); // done ideas sink to the bottom
  }

  // ---------------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------------
  /** Five little flowers, `level` of them in bloom. */
  function bloomsHtml(level) {
    let out = "";
    for (let n = 1; n <= 5; n++) out += '<span class="bloom' + (n <= level ? " lit" : "") + '"></span>';
    return out;
  }

  function ideaHtml(idea) {
    const u = URGENCY[idea.urgency];
    const e = EFFORT[idea.effort];
    const classes = ["idea", "tier-" + idea.urgency];
    if (idea.done) classes.push("is-done");
    if (idea.id === state.pickedId) classes.push("picked");
    const added = "Added " + timeAgo(idea.created_at) + " (" + new Date(idea.created_at).toLocaleString() + ")";

    return (
      '<li class="' + classes.join(" ") + '" data-id="' + idea.id + '">' +
        '<div class="idea-head">' +
          '<span class="tier-label">' + u.label + "</span>" +
          '<span class="effort-label">' + e.label + "</span>" +
          '<span class="score" title="Priority score">' + priorityScore(idea) + "</span>" +
        "</div>" +
        '<p class="idea-title" title="' + escapeHtml(added) + '">' + escapeHtml(idea.title) + "</p>" +
        (idea.notes ? '<p class="idea-notes">' + escapeHtml(idea.notes) + "</p>" : "") +
        '<div class="idea-foot">' +
          '<input class="done-toggle" type="checkbox" data-action="toggle" ' + (idea.done ? "checked" : "") +
            ' aria-label="Mark ' + escapeHtml(idea.title) + ' as done">' +
          '<span class="bloom-row" role="img" aria-label="Coolness ' + idea.coolness + ' of 5">' + bloomsHtml(idea.coolness) + "</span>" +
          (idea.tag ? '<span class="tag">#' + escapeHtml(idea.tag) + "</span>" : "") +
          '<span class="idea-actions">' +
            '<button type="button" data-action="edit" aria-label="Edit idea" title="Edit"><span class="icon icon-edit" aria-hidden="true"></span></button>' +
            '<button type="button" data-action="delete" aria-label="Delete idea" title="Delete"><span class="icon icon-trash" aria-hidden="true"></span></button>' +
          "</span>" +
        "</div>" +
      "</li>"
    );
  }

  function renderStats() {
    const active = state.ideas.filter((i) => !i.done);
    $("#statTotal").textContent = state.ideas.length;
    $("#statNow").textContent = active.filter((i) => i.urgency === "do_now").length;
    $("#statWeekend").textContent = active.filter((i) => i.urgency === "weekend").length;
    $("#statDone").textContent = state.ideas.length - active.length;
  }

  /**
   * Pinboard masonry: the list is a CSS grid with tiny rows (grid-auto-rows),
   * and each pin spans as many rows as its height needs. Unlike CSS columns,
   * this keeps the sort order reading left → right.
   */
  function layoutMasonry() {
    const list = $("#ideaList");
    const styles = getComputedStyle(list);
    const rowH = parseFloat(styles.gridAutoRows) || 6;
    const rowGap = parseFloat(styles.rowGap) || 0;
    list.querySelectorAll(".idea").forEach((pin) => {
      const cs = getComputedStyle(pin);
      const h = pin.offsetHeight + parseFloat(cs.marginTop) + parseFloat(cs.marginBottom);
      pin.style.gridRowEnd = "span " + Math.max(1, Math.ceil((h + rowGap) / (rowH + rowGap)));
    });
  }

  let masonryFrame = 0;
  function scheduleMasonry() {
    cancelAnimationFrame(masonryFrame);
    masonryFrame = requestAnimationFrame(layoutMasonry);
  }

  function render() {
    const list = visibleIdeas();
    $("#ideaList").innerHTML = list.map(ideaHtml).join("");
    $("#emptyState").hidden = list.length > 0;
    renderStats();
    layoutMasonry();
  }

  function renderMode(note) {
    const cloud = state.store.mode === "cloud";
    const badge = $("#syncBadge");
    badge.textContent = cloud ? "Cloud Synced" : "Local Mode";
    badge.className = "sync-badge " + (cloud ? "cloud" : "local");
    badge.title = cloud ? "Ideas are stored in Supabase" : "Ideas are stored in this browser (localStorage)";
    $("#footerMode").textContent = cloud ? "synced with Supabase" : "saved in this browser";
    $("#appVersion").textContent = APP_VERSION;
    if (note) toast(note);
  }

  // ---------------------------------------------------------------------------
  // Form handling
  // ---------------------------------------------------------------------------
  const form = $("#ideaForm");

  function readForm() {
    const fd = new FormData(form);
    return {
      title: fd.get("title"),
      notes: fd.get("notes"),
      urgency: fd.get("urgency"),
      coolness: fd.get("coolness"),
      effort: fd.get("effort"),
      tag: fd.get("tag")
    };
  }

  function setRadio(name, value) {
    const input = form.querySelector('input[name="' + name + '"][value="' + value + '"]');
    if (input) input.checked = true;
  }

  /** Bloom the flowers ≤ selected value and refresh the live score preview. */
  function syncFormVisuals() {
    const data = readForm();
    const level = parseInt(data.coolness, 10) || 0;
    $$("#blooms label").forEach((label, idx) => label.classList.toggle("lit", idx < level));
    $("#coolnessOut").textContent = level + " / 5";
    $("#scorePreview").textContent = priorityScore(normalizeIdea(data));
  }

  function resetForm() {
    form.reset();
    $("#editId").value = "";
    $("#submitBtn").textContent = "Add idea";
    $("#cancelEditBtn").hidden = true;
    $("#title").classList.remove("invalid");
    syncFormVisuals();
  }

  function startEdit(idea) {
    $("#editId").value = idea.id;
    $("#title").value = idea.title;
    $("#notes").value = idea.notes;
    $("#tag").value = idea.tag;
    setRadio("urgency", idea.urgency);
    setRadio("coolness", idea.coolness);
    setRadio("effort", idea.effort);
    $("#submitBtn").textContent = "Save changes";
    $("#cancelEditBtn").hidden = false;
    syncFormVisuals();
    form.scrollIntoView({ behavior: "smooth", block: "start" });
    $("#title").focus({ preventScroll: true });
  }

  async function onSubmit(ev) {
    ev.preventDefault();
    const titleInput = $("#title");
    if (!titleInput.value.trim()) {
      titleInput.classList.add("invalid");
      titleInput.focus();
      toast("Give your idea a title first");
      return;
    }
    titleInput.classList.remove("invalid");

    const editId = $("#editId").value;
    const submitBtn = $("#submitBtn");
    submitBtn.disabled = true;

    try {
      if (editId) {
        const existing = state.ideas.find((i) => i.id === editId);
        const merged = normalizeIdea(Object.assign({}, existing, readForm()));
        const patch = {
          title: merged.title, notes: merged.notes, urgency: merged.urgency,
          coolness: merged.coolness, effort: merged.effort, tag: merged.tag
        };
        const saved = await state.store.update(editId, patch);
        state.ideas = state.ideas.map((i) => (i.id === editId ? saved : i));
        toast("Idea updated");
      } else {
        const idea = normalizeIdea(readForm());
        const saved = await state.store.create(idea);
        state.ideas.push(saved);
        toast("Saved, with a score of " + priorityScore(saved));
      }
      resetForm();
      render();
    } catch (err) {
      console.error(err);
      toast("Save failed: " + (err.message || "unknown error"));
    } finally {
      submitBtn.disabled = false;
    }
  }

  // ---------------------------------------------------------------------------
  // List actions (event delegation)
  // ---------------------------------------------------------------------------
  async function onListAction(ev) {
    const target = ev.target.closest("[data-action]");
    if (!target) return;
    const li = target.closest(".idea");
    const idea = state.ideas.find((i) => i.id === li.dataset.id);
    if (!idea) return;

    try {
      switch (target.dataset.action) {
        case "toggle": {
          const saved = await state.store.update(idea.id, { done: !idea.done });
          state.ideas = state.ideas.map((i) => (i.id === idea.id ? saved : i));
          if (saved.done) toast("Nice, one less thing on your mind");
          break;
        }
        case "edit":
          startEdit(idea);
          return;
        case "delete":
          if (!window.confirm('Delete "' + idea.title + '"?')) return;
          await state.store.remove(idea.id);
          state.ideas = state.ideas.filter((i) => i.id !== idea.id);
          if ($("#editId").value === idea.id) resetForm();
          toast("Idea deleted");
          break;
      }
      render();
    } catch (err) {
      console.error(err);
      toast("Action failed: " + (err.message || "unknown error"));
      render(); // restore checkbox state on failure
    }
  }

  // ---------------------------------------------------------------------------
  // Random pick
  // ---------------------------------------------------------------------------
  function burstConfetti(el) {
    const rect = el.getBoundingClientRect();
    const colors = ["var(--now)", "var(--weekend)", "var(--someday)", "var(--accent)", "var(--primary)"];
    for (let n = 0; n < 14; n++) {
      const c = document.createElement("span");
      c.className = "petal";
      c.style.background = colors[n % colors.length];
      c.style.left = rect.left + rect.width / 2 + "px";
      c.style.top = rect.top + rect.height / 2 + "px";
      const angle = (Math.PI * 2 * n) / 14;
      c.style.setProperty("--dx", Math.cos(angle) * (60 + Math.random() * 80) + "px");
      c.style.setProperty("--dy", Math.sin(angle) * (40 + Math.random() * 60) + "px");
      c.style.setProperty("--rot", Math.random() * 360 + "deg");
      document.body.appendChild(c);
      c.addEventListener("animationend", () => c.remove());
    }
  }

  function pickRandom() {
    const active = state.ideas.filter((i) => !i.done);
    if (!active.length) {
      toast("No open ideas to pick from yet");
      return;
    }
    const pick = active[Math.floor(Math.random() * active.length)];

    // Make sure the pick is visible: reset search and filter if needed.
    if (!visibleIdeas().some((i) => i.id === pick.id)) {
      state.search = "";
      $("#search").value = "";
      setFilter("all");
    }
    state.pickedId = pick.id;
    render();

    const el = document.querySelector('.idea[data-id="' + pick.id + '"]');
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      setTimeout(() => burstConfetti(el), 250);
    }
    toast("How about: " + pick.title);

    // Remove the highlight after a while so it stays subtle.
    setTimeout(() => {
      if (state.pickedId === pick.id) {
        state.pickedId = null;
        const node = document.querySelector('.idea[data-id="' + pick.id + '"]');
        if (node) node.classList.remove("picked");
      }
    }, 4000);
  }

  // ---------------------------------------------------------------------------
  // Filters / search / sort
  // ---------------------------------------------------------------------------
  function setFilter(filter) {
    state.filter = filter;
    $$(".pill").forEach((p) => {
      const on = p.dataset.filter === filter;
      p.classList.toggle("active", on);
      p.setAttribute("aria-pressed", String(on));
    });
  }

  // ---------------------------------------------------------------------------
  // Export / Import
  // ---------------------------------------------------------------------------
  function exportJson() {
    const payload = {
      app: "IdeaVault",
      version: APP_VERSION,
      exported_at: new Date().toISOString(),
      ideas: state.ideas
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "ideavault-backup-" + new Date().toISOString().slice(0, 10) + ".json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast("Exported " + state.ideas.length + " ideas");
  }

  async function importJson(file) {
    try {
      const parsed = JSON.parse(await file.text());
      const rawList = Array.isArray(parsed) ? parsed : parsed && parsed.ideas;
      if (!Array.isArray(rawList)) throw new Error("expected an array of ideas");

      const incoming = rawList.map(normalizeIdea).filter((i) => i.title);
      if (!incoming.length) throw new Error("no valid ideas found");

      await state.store.importMany(incoming);
      state.ideas = await state.store.list();
      render();
      toast("Imported " + incoming.length + " ideas");
    } catch (err) {
      console.error(err);
      toast("Import failed: " + err.message);
    }
  }

  // ---------------------------------------------------------------------------
  // Theme
  // ---------------------------------------------------------------------------
  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    $("#themeToggle").setAttribute("aria-label", "Switch to " + (theme === "dark" ? "light" : "dark") + " mode");
  }

  function toggleTheme() {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    try { localStorage.setItem(LS_THEME, next); } catch (e) { /* ignore */ }
    applyTheme(next);
  }

  // ---------------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------------
  function bindEvents() {
    form.addEventListener("submit", onSubmit);
    form.addEventListener("change", syncFormVisuals);
    $("#title").addEventListener("input", () => $("#title").classList.remove("invalid"));
    $("#cancelEditBtn").addEventListener("click", resetForm);

    $("#ideaList").addEventListener("click", onListAction);

    $("#search").addEventListener("input", (e) => {
      state.search = e.target.value;
      render();
    });
    $("#sortSelect").addEventListener("change", (e) => {
      state.sort = e.target.value;
      try { localStorage.setItem(LS_SORT, state.sort); } catch (err) { /* ignore */ }
      render();
    });
    $$(".pill").forEach((p) => p.addEventListener("click", () => {
      setFilter(p.dataset.filter);
      render();
    }));

    $("#randomBtn").addEventListener("click", pickRandom);
    $("#exportBtn").addEventListener("click", exportJson);
    $("#importBtn").addEventListener("click", () => $("#importFile").click());
    $("#importFile").addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) importJson(file);
      e.target.value = ""; // allow re-importing the same file
    });

    $("#themeToggle").addEventListener("click", toggleTheme);

    // Re-flow the pinboard when the width changes or web fonts finish loading.
    window.addEventListener("resize", scheduleMasonry);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(scheduleMasonry);

    // Keyboard shortcut: "/" focuses search, "n" focuses the title field.
    document.addEventListener("keydown", (e) => {
      if (e.target.matches("input, textarea, select")) return;
      if (e.key === "/") { e.preventDefault(); $("#search").focus(); }
      if (e.key === "n") { e.preventDefault(); $("#title").focus(); }
    });
  }

  async function boot() {
    applyTheme(document.documentElement.getAttribute("data-theme") || "dark");
    if (!SORTERS[state.sort]) state.sort = "smart";
    $("#sortSelect").value = state.sort;
    setFilter("all");
    bindEvents();
    syncFormVisuals();

    const { store, ideas, note } = await initStore();
    state.store = store;
    state.ideas = ideas || (await store.list());
    renderMode(note);
    render();
  }

  // Expose the scoring function for quick console experiments / tests.
  window.IdeaVault = { priorityScore: priorityScore, version: APP_VERSION };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
