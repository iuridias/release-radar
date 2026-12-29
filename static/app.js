"use strict";

const $ = (sel, root = document) => root.querySelector(sel);

const state = {
  repos: [],
  status: null,
  editing: null,        // repo em edição (null = novo)
  imageFile: null,      // imagem escolhida no formulário
  imageUrl: null,       // imagem escolhida na busca (baixada pelo servidor ao salvar)
  removeImage: false,
  showPre: loadPref("showPre", true),
  jobs: [],                            // downloads locais (desta sessão do servidor)
  releaseIndex: new Map(),             // releases do repositório aberto nos detalhes
  dlSkip: new Map(),                   // release id -> índices de assets desmarcados para baixar no PC
  categories: [],
  filter: loadPref("filter", "all"),   // "all" | "none" | id da categoria
  favOnly: loadPref("favOnly", false), // mostrar só favoritos (combina com a categoria)
  errOnly: false,                      // mostrar só repositórios com erro na última verificação
  formCats: new Set(),                 // categorias marcadas no formulário
};

const CAT_PALETTE = ["#7c5cff", "#20c4f4", "#3ee08f", "#ffb547", "#ff5c7a", "#f472b6", "#a3e635", "#fb923c", "#c084fc", "#2dd4bf"];

/* ------------------------------------------------------------ utilidades */

function loadPref(key, fallback) {
  try { const v = localStorage.getItem("rr." + key); return v === null ? fallback : JSON.parse(v); }
  catch { return fallback; }
}
function savePref(key, value) {
  try { localStorage.setItem("rr." + key, JSON.stringify(value)); } catch { /* ignora */ }
}

function esc(str) {
  return String(str ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

async function api(path, opts = {}) {
  const resp = await fetch(path, opts);
  if (!resp.ok) {
    let msg = resp.statusText;
    try { const body = await resp.json(); msg = typeof body.detail === "string" ? body.detail : msg; } catch { /* sem json */ }
    throw new Error(tServer(msg) || t("Unexpected error"));
  }
  return resp.status === 204 ? null : resp.json();
}

const rtf = new Intl.RelativeTimeFormat(LOCALE, { numeric: "auto" });
function timeAgo(iso) {
  if (!iso) return "—";
  const diff = (new Date(iso) - Date.now()) / 1000;
  const units = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]];
  for (const [unit, secs] of units) {
    if (Math.abs(diff) >= secs) return rtf.format(Math.round(diff / secs), unit);
  }
  return t("just now");
}
function fullDate(iso) {
  return iso ? new Date(iso).toLocaleString(LOCALE, { dateStyle: "medium", timeStyle: "short" }) : "";
}
function fmtSize(bytes) {
  if (bytes == null) return "";
  const units = ["B", "KB", "MB", "GB"];
  let i = 0, n = bytes;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}
function fmtNum(n) { return n == null ? "" : n.toLocaleString(LOCALE); }
function initials(name) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
}

let toastTimer;
function toast(msg, isError = false) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.toggle("error", isError);
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), isError ? 5000 : 2800);
}

const ICONS = {
  edit: '<svg viewBox="0 0 24 24"><path d="m14.06 6.19 3.75 3.75L7.75 20H4v-3.75L14.06 6.19Zm1.41-1.41 1.83-1.84a1 1 0 0 1 1.42 0l2.34 2.34a1 1 0 0 1 0 1.42l-1.84 1.83-3.75-3.75Z"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M9 3h6l1 2h4v2H4V5h4l1-2Zm-3 6h12l-1 12H7L6 9Z"/></svg>',
  refresh: '<svg viewBox="0 0 24 24"><path d="M12 4a8 8 0 0 1 7.4 5H17v2h6V5h-2v2.3A10 10 0 0 0 2 12h2a8 8 0 0 1 8-8Zm8 8a8 8 0 0 1-15.4 3H7v-2H1v6h2v-2.3A10 10 0 0 0 22 12h-2Z"/></svg>',
  download: '<svg viewBox="0 0 24 24"><path d="M11 3h2v9.17l3.59-3.58L18 10l-6 6-6-6 1.41-1.41L11 12.17V3ZM5 18h14v2H5v-2Z"/></svg>',
  github: '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.45-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.6.07-.6 1 .07 1.53 1.03 1.53 1.03.9 1.52 2.34 1.08 2.91.83.09-.65.35-1.09.63-1.34-2.22-.25-4.55-1.11-4.55-4.94 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.65 0 0 .84-.27 2.75 1.02a9.58 9.58 0 0 1 5 0c1.91-1.29 2.75-1.02 2.75-1.02.55 1.38.2 2.4.1 2.65.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.68-4.57 4.93.36.31.68.92.68 1.85v2.74c0 .27.18.58.69.48A10 10 0 0 0 12 2Z"/></svg>',
  star: '<svg viewBox="0 0 24 24"><path d="m12 17.27 6.18 3.73-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg>',
  starOutline: '<svg viewBox="0 0 24 24"><path d="m12 17.27 6.18 3.73-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21 12 17.27Zm0-2.35-3.76 2.27 1-4.28-3.32-2.88 4.38-.37L12 5.97l1.71 4.04 4.38.37-3.32 2.88 1 4.28L12 14.92Z"/></svg>',
  link: '<svg viewBox="0 0 24 24"><path d="M10.6 13.4a1 1 0 0 1 0-1.4l3.5-3.5a3 3 0 0 1 4.2 4.2l-2.1 2.1-1.4-1.4 2.1-2.1a1 1 0 1 0-1.4-1.4L12 13.4a1 1 0 0 1-1.4 0Zm2.8-2.8a1 1 0 0 1 0 1.4l-3.5 3.5a3 3 0 0 1-4.2-4.2l2.1-2.1 1.4 1.4-2.1 2.1a1 1 0 1 0 1.4 1.4L12 10.6a1 1 0 0 1 1.4 0Z"/></svg>',
  folder: '<svg viewBox="0 0 24 24"><path d="M3 5h7l2 2h9v12H3V5Zm2 4v8h14V9H5Z"/></svg>',
  chev: '<svg class="chev" viewBox="0 0 24 24"><path d="M9 6l6 6-6 6-1.4-1.4 4.6-4.6-4.6-4.6z"/></svg>',
};

/* ------------------------------------------------------------- dados */

async function loadRepos() {
  state.repos = await api("/api/repos");
  renderGrid();
  renderStatus(); // o aviso de repositórios com erro depende da lista
}

async function loadCategories() {
  state.categories = await api("/api/categories");
  const valid = state.filter === "all" || state.filter === "none" || state.categories.some((c) => c.id === state.filter);
  if (!valid) setFilter("all");
}

async function reloadAll() {
  await loadCategories();
  await loadRepos();
}

function catById(id) { return state.categories.find((c) => c.id === id); }

function catChip(cat) {
  return `<span class="cat-chip" style="--c:${esc(cat.color)}"><i></i>${esc(cat.name)}</span>`;
}

function repoCatsHtml(repo, cls = "card-cats") {
  const cats = repo.categories.map(catById).filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name, LOCALE));
  return cats.length ? `<div class="${cls}">${cats.map(catChip).join("")}</div>` : "";
}

function nextPaletteColor() {
  const used = new Set(state.categories.map((c) => c.color.toLowerCase()));
  return CAT_PALETTE.find((c) => !used.has(c)) || CAT_PALETTE[state.categories.length % CAT_PALETTE.length];
}

/* ------------------------------------------------------------- filtro */

function setFilter(value) {
  state.filter = value;
  savePref("filter", value);
}

function renderFilterbar() {
  const bar = $("#filterbar");
  if (!state.repos.length) { bar.hidden = true; return; }
  bar.hidden = false;
  const count = (fn) => state.repos.filter(fn).length;
  const uncategorized = count((r) => r.categories.length === 0);
  const favCount = count((r) => r.favorite);
  const errCount = count((r) => r.last_error);
  if (!errCount) state.errOnly = false;
  const chip = (value, label, n, color) => `
    <button type="button" class="filter-chip ${state.filter === value ? "active" : ""}" data-filter="${value}"
            ${color ? `style="--c:${esc(color)}"` : ""}>
      ${color ? "<i></i>" : ""}${esc(label)}<span class="n">${n}</span>
    </button>`;
  bar.innerHTML = [
    chip("all", t("All"), state.repos.length),
    favCount || state.favOnly
      ? `<button type="button" class="filter-chip fav-chip ${state.favOnly ? "active" : ""}" id="favOnlyBtn"
                 aria-pressed="${state.favOnly}" title="${t("Show only favorites (combines with the chosen category)")}">
           ${ICONS.star}${t("Favorites")}<span class="n">${favCount}</span>
         </button><span class="filter-sep"></span>`
      : "",
    errCount
      ? `<button type="button" class="filter-chip err-chip ${state.errOnly ? "active" : ""}" id="errOnlyBtn"
                 aria-pressed="${state.errOnly}" title="${t("Show only repositories that failed in the last check")}">
           ⚠ ${t("With errors")}<span class="n">${errCount}</span>
         </button><span class="filter-sep"></span>`
      : "",
    ...state.categories.map((c) => chip(c.id, c.name, count((r) => r.categories.includes(c.id)), c.color)),
    uncategorized ? chip("none", t("No category"), uncategorized) : "",
    `<button type="button" class="filter-chip manage" id="manageCatsBtn" title="${t("Create, rename, recolor or delete categories")}">
       <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h11v2H3V5Zm0 6h7v2H3v-2Zm0 6h11v2H3v-2Zm14-9h2v3h3v2h-3v3h-2v-3h-3v-2h3V8Z"/></svg>
       ${t("Manage")}
     </button>`,
  ].join("");
}

let statusTimer;
async function loadStatus() {
  clearTimeout(statusTimer);
  const wasRefreshing = state.status?.refreshing;
  try {
    state.status = await api("/api/status");
    renderStatus();
  } catch { return; /* servidor fora do ar */ }
  // Enquanto o servidor verifica, acompanha de perto e mostra as novidades assim que terminar.
  if (state.status.refreshing) statusTimer = setTimeout(loadStatus, 1500);
  else if (wasRefreshing && !document.querySelector("dialog[open]")) loadRepos().catch(() => {});
}

/* ------------------------------------------------------------- render */

function renderStatus() {
  const s = state.status;
  if (!s) return;
  const parts = [];
  parts.push(s.token_configured
    ? `<span><span class="dot"></span>${t("GitHub token configured")}</span>`
    : `<span title="${t("Create the .env file with GITHUB_TOKEN=...")}"><span class="dot warn"></span>${t("No token (limit of 60 requests/hour)")}</span>`);
  if (s.rate_limit?.remaining != null) parts.push(`<span>${t("API: {left}/{limit} requests left", { left: fmtNum(s.rate_limit.remaining), limit: fmtNum(s.rate_limit.limit) })}</span>`);
  parts.push(`<span>${s.refreshing ? t("Checking now…") : t("Last check: {when}", { when: s.last_refresh ? timeAgo(s.last_refresh) : "—" })}</span>`);
  parts.push(`<span>${t("Automatic check every {n} min", { n: s.interval_minutes })}</span>`);
  const errCount = state.repos.filter((r) => r.last_error).length;
  if (errCount && !s.refreshing) {
    parts.push(`<button type="button" class="status-err" id="statusErrBtn" title="${t("Show only repositories with errors")}">
      ⚠ ${t(errCount === 1 ? "{n} repository with errors" : "{n} repositories with errors", { n: errCount })}</button>`);
  }
  $("#statusbar").innerHTML = parts.join("");
}

function sortedFilteredRepos() {
  const q = $("#search").value.trim().toLowerCase();
  const sort = $("#sort").value;
  const f = state.filter;
  let list = state.repos.filter((r) =>
    (!state.favOnly || r.favorite) &&
    (!state.errOnly || r.last_error) &&
    (f === "all" || (f === "none" ? r.categories.length === 0 : r.categories.includes(f))) &&
    (!q || `${r.name} ${r.owner}/${r.repo} ${r.description ?? ""}`.toLowerCase().includes(q)));
  const byUpdated = (a, b) => (b.updated_at || "").localeCompare(a.updated_at || "");
  const byName = (a, b) => a.name.localeCompare(b.name, LOCALE, { sensitivity: "base" });
  const byNew = (a, b) => (b.new_count > 0) - (a.new_count > 0) || byUpdated(a, b);
  const base = sort === "name" ? byName : sort === "updated" ? byUpdated : byNew;
  // Favoritos sempre no topo; dentro de cada grupo vale a ordenação escolhida.
  list.sort((a, b) => (b.favorite - a.favorite) || base(a, b));
  return list;
}

function coverHtml(repo) {
  if (!repo.image_url) return `<div class="placeholder">${esc(initials(repo.name))}</div>`;
  const url = esc(repo.image_url);
  return `<div class="blur" style="background-image:url('${url}')"></div>
          <img src="${url}" alt="" loading="lazy" data-cover>`;
}

// "git.notrexed.dev/Hookshot/Hookshot" (sem https://)
function linkLabel(repo) {
  return `${repo.owner}${repo.repo === "/" ? "" : repo.repo}`;
}

function cardHtml(repo) {
  const latest = repo.latest;
  const isLink = repo.kind === "link";
  const isNew = !isLink && repo.new_count > 0;
  return `
  <article class="card ${isNew ? "is-new" : ""} ${isLink ? "is-link" : ""} ${repo.last_error ? "has-error" : ""}" tabindex="0" data-id="${repo.id}"
           ${isLink ? `title="${esc(t("Open {name}", { name: repo.url }))}"` : ""}>
    <div class="cover">
      ${coverHtml(repo)}
      ${isNew ? `<span class="badge-new">${repo.new_count === 1 ? t("NEW RELEASE") : t("{n} NEW", { n: repo.new_count })}</span>` : ""}
      <div class="card-menu">
        <button class="icon-btn" data-action="edit" title="${t("Edit")}">${ICONS.edit}</button>
        <button class="icon-btn" data-action="delete" title="${t("Remove")}">${ICONS.trash}</button>
      </div>
    </div>
    <div class="card-body">
      <div class="card-title-row">
        <h3 class="card-title">${esc(repo.name)}</h3>
        ${starButton(repo, 'data-action="favorite"')}
      </div>
      <p class="card-slug">${isLink ? esc(linkLabel(repo)) : `${esc(repo.owner)}/${esc(repo.repo)}`}</p>
      ${repoCatsHtml(repo)}
      ${repo.description ? `<p class="card-desc" title="${esc(repo.description)}">${esc(repo.description)}</p>` : ""}
      ${repo.last_error ? `<span class="card-error" title="${esc(tServer(repo.last_error))}">⚠ ${esc(tServer(repo.last_error))}</span>` : ""}
      <div class="card-foot">
        ${isLink
          ? `<span class="pill link-pill" title="${t("Site outside GitHub: versions are not followed")}">${ICONS.link}${t("External link")}</span>
             <span class="open-site">${t("Open site")} ↗</span>`
          : latest
            ? `<span class="tag" title="${esc(latest.tag_name)}">${esc(latest.tag_name)}</span>
               <span title="${esc(fullDate(latest.published_at))}">${esc(timeAgo(latest.published_at))}</span>`
            : `<span>${t("No published releases")}</span>`}
      </div>
    </div>
  </article>`;
}

function starButton(repo, attr, extraClass = "") {
  const label = repo.favorite ? t("Remove from favorites") : t("Add to favorites");
  return `<button type="button" class="star-btn ${extraClass} ${repo.favorite ? "on" : ""}" ${attr}
                  title="${label}" aria-label="${label}" aria-pressed="${repo.favorite}">
            ${repo.favorite ? ICONS.star : ICONS.starOutline}
          </button>`;
}

async function toggleFavorite(repo) {
  const value = !repo.favorite;
  // Atualiza na hora (no card e nos detalhes); desfaz se o servidor falhar.
  const apply = (v) => {
    repo.favorite = v;
    const current = state.repos.find((r) => r.id === repo.id);
    if (current) current.favorite = v;
    renderGrid();
    const detailStar = $('#detailContent [data-detail="favorite"]');
    if (detailStar && state.detailRepoId === repo.id) {
      detailStar.outerHTML = starButton({ favorite: v }, 'data-detail="favorite"', "icon-btn");
    }
  };
  apply(value);
  try {
    await api(`/api/repos/${repo.id}/favorite`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ favorite: value }),
    });
  } catch (err) {
    apply(!value);
    toast(err.message, true);
  }
}

function renderGrid() {
  renderFilterbar();
  const list = sortedFilteredRepos();
  const grid = $("#grid");
  grid.innerHTML = list.map(cardHtml).join("");
  $("#empty").hidden = state.repos.length > 0;

  if (state.repos.length && !list.length) {
    grid.innerHTML = $("#search").value.trim()
      ? `<p class="loading">${t("No repository matches this search.")}</p>`
      : `<p class="loading">${t("No repository in this category yet. Edit a repository to add it.")}</p>`;
  }

  // Imagens largas (fotos) preenchem a capa; logos/avatares ficam inteiros.
  grid.querySelectorAll("img[data-cover]").forEach((img) => {
    const apply = () => {
      const ratio = img.naturalWidth / img.naturalHeight;
      if (ratio > 1.3) img.parentElement.classList.add("photo");
    };
    img.complete ? apply() : img.addEventListener("load", apply, { once: true });
    img.addEventListener("error", () => { img.remove(); }, { once: true });
  });

  const newRepos = state.repos.filter((r) => r.new_count > 0);
  $("#newBanner").hidden = newRepos.length === 0;
  if (newRepos.length) {
    $("#newBannerText").textContent = newRepos.length === 1
      ? t("{name} has a new release", { name: newRepos[0].name })
      : t("{n} repositories with new releases", { n: newRepos.length });
  }
  document.title = newRepos.length ? `(${newRepos.length}) Release Radar` : "Release Radar";
}

/* ------------------------------------------------------------- formulário */

function openForm(repo = null) {
  state.editing = repo;
  state.imageFile = null;
  state.imageUrl = null;
  state.removeImage = false;
  $("#formTitle").textContent = repo ? t("Edit repository") : t("Add repository");
  $("#nameInput").value = repo?.name ?? "";
  $("#urlInput").value = repo?.url ?? "";
  $("#descInput").value = repo?.custom_description ?? "";
  renderUrlKind();
  // Novo repositório já vem com a categoria do filtro atual marcada.
  state.formCats = new Set(repo ? repo.categories : (typeof state.filter === "number" ? [state.filter] : []));
  renderCatPicker();
  $("#descInput").placeholder = repo?.github_description
    ? t(repo.kind === "link" ? "Empty = use the one from the site: \"{text}\"" : "Empty = use the one from GitHub: \"{text}\"", { text: repo.github_description })
    : t("What do you use this project for? If empty, the description from GitHub or the site is used.");
  $("#formError").hidden = true;
  setPreview(repo?.has_custom_image ? repo.image_url : null);
  $("#formDialog").showModal();
  state.formInitial = formSnapshot();
  $("#nameInput").focus();
}

// Estado atual do formulário, para saber se há alterações não salvas.
function formSnapshot() {
  return JSON.stringify([
    $("#nameInput").value.trim(),
    $("#urlInput").value.trim(),
    $("#descInput").value.trim(),
    [...state.formCats].sort(),
    state.imageFile ? `${state.imageFile.name}:${state.imageFile.size}` : null,
    state.imageUrl,
    state.removeImage,
  ]);
}

function requestCloseForm() {
  const dirty = formSnapshot() !== state.formInitial;
  if (dirty && !confirm(t("Discard the changes to this repository?"))) return;
  $("#formDialog").close();
}

function setPreview(src) {
  const img = $("#imagePreview");
  img.hidden = !src;
  if (src) img.src = src; else img.removeAttribute("src");
  $("#dropzoneHint").hidden = !!src;
  $("#removeImageBtn").hidden = !src;
}

function acceptImage(file) {
  if (!file) return;
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) return toast(t("Use PNG, JPG, WEBP or GIF."), true);
  if (file.size > 5 * 1024 * 1024) return toast(t("Image too large (maximum 5 MB)."), true);
  state.imageFile = file;
  state.imageUrl = null;
  state.removeImage = false;
  setPreview(URL.createObjectURL(file));
}

/* ------------------------------------------------------------- categorias */

function renderCatPicker() {
  const box = $("#catPicker");
  box.innerHTML = state.categories.map((c) => `
    <button type="button" class="pick-chip ${state.formCats.has(c.id) ? "on" : ""}" data-cat="${c.id}"
            style="--c:${esc(c.color)}" aria-pressed="${state.formCats.has(c.id)}">
      <i></i>${esc(c.name)}
    </button>`).join("") + `
    <span class="pick-new">
      <button type="button" class="pick-chip add" id="pickNewBtn">+ ${t("New")}</button>
      <input id="pickNewInput" maxlength="40" placeholder="${t("Name, then Enter")}" hidden autocomplete="off">
    </span>`;
}

async function createCategory(name, color) {
  const cat = await api("/api/categories", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, color }),
  });
  await loadCategories();
  return cat;
}

async function createCategoryFromPicker() {
  const input = $("#pickNewInput");
  const name = input.value.trim();
  if (!name) { renderCatPicker(); return; }
  try {
    const cat = await createCategory(name, nextPaletteColor());
    state.formCats.add(cat.id);
    renderCatPicker();
    renderGrid();
  } catch (err) { toast(err.message, true); input.focus(); }
}

function openCatManager() {
  renderCatList();
  $("#newCatColor").value = nextPaletteColor();
  $("#newCatName").value = "";
  $("#catDialog").showModal();
}

function renderCatList() {
  const list = $("#catList");
  if (!state.categories.length) {
    list.innerHTML = `<p class="loading">${t("No categories. Create the first one below.")}</p>`;
    return;
  }
  list.innerHTML = state.categories.map((c) => `
    <div class="cat-row" data-id="${c.id}">
      <input type="color" value="${esc(c.color)}" data-field="color" aria-label="${esc(t("Color of {name}", { name: c.name }))}">
      <input value="${esc(c.name)}" maxlength="40" data-field="name" aria-label="${t("Category name")}">
      <span class="cat-count">${c.repo_count} ${c.repo_count === 1 ? "repo" : "repos"}</span>
      <button type="button" class="icon-btn" data-cat-delete title="${t("Delete category")}">${ICONS.trash}</button>
    </div>`).join("");
}

async function saveCatRow(row) {
  const id = Number(row.dataset.id);
  const cat = catById(id);
  const name = row.querySelector('[data-field="name"]').value.trim();
  const color = row.querySelector('[data-field="color"]').value;
  if (!cat || (name === cat.name && color === cat.color)) return;
  try {
    await api(`/api/categories/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, color }),
    });
    await reloadAll();
    toast(t("Category saved"));
  } catch (err) {
    toast(err.message, true);
    renderCatList();
  }
}

async function deleteCatRow(row) {
  const cat = catById(Number(row.dataset.id));
  if (!cat) return;
  const extra = cat.repo_count ? "\n\n" + t("Repositories that will lose this category: {n} (they stay in the list).", { n: cat.repo_count }) : "";
  if (!confirm(t("Delete the category \"{name}\"?", { name: cat.name }) + extra)) return;
  try {
    await api(`/api/categories/${cat.id}`, { method: "DELETE" });
    await reloadAll();
    renderCatList();
  } catch (err) { toast(err.message, true); }
}

/* ------------------------------------------------------------- busca de imagem */

// Mesmo critério do servidor: GitHub acompanha releases; outro site vira link.
function detectUrlKind(url) {
  url = url.trim();
  if (!url) return "";
  if (/^(https?:\/\/)?(www\.)?github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+/i.test(url)) return "github";
  if (/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+\/?$/.test(url)) return "github";
  if (/^(https?:\/\/)?(www\.)?github\.com\/?/i.test(url)) return "invalid";
  if (/^(https?:\/\/)?[^\s/.]+\.[^\s/]+/i.test(url)) return "link";
  return "invalid";
}

function repoNameFromUrl(url) {
  url = url.trim();
  if (detectUrlKind(url) === "github") {
    const m = url.match(/github\.com\/[^/]+\/([^/?#]+)/i) || url.match(/^[^/\s]+\/([^/\s]+)$/);
    return m ? m[1].replace(/\.git$/, "") : "";
  }
  if (detectUrlKind(url) === "link") {
    const clean = url.replace(/^https?:\/\//i, "").replace(/[?#].*$/, "").replace(/\/+$/, "");
    const parts = clean.split("/");
    return parts.length > 1 ? decodeURIComponent(parts.at(-1)) : parts[0].replace(/^www\./, "").split(".")[0];
  }
  return "";
}

function renderUrlKind() {
  const kind = detectUrlKind($("#urlInput").value);
  const el = $("#urlKind");
  el.className = `url-kind ${kind}`;
  el.hidden = !kind;
  el.innerHTML = {
    github: `${ICONS.github}<span>${t("<strong>GitHub repository</strong>: its releases will be followed.")}</span>`,
    link: `${ICONS.link}<span>${t("<strong>Other site</strong>: saved as a shortcut (versions are not followed).")}</span>`,
    invalid: `<span>${t("Paste the full address, e.g. https://github.com/owner/repo or https://site.com/project")}</span>`,
  }[kind] || "";
}

function openImageSearch() {
  const q = $("#nameInput").value.trim() || repoNameFromUrl($("#urlInput").value.trim());
  $("#imgQuery").value = q;
  $("#imgUrlInput").value = "";
  $("#imageDialog").showModal();
  if (q || $("#urlInput").value.trim()) runImageSearch();
  else $("#imgResults").innerHTML = `<div class="loading">${t("Type a name to search.")}</div>`;
}

let searchSeq = 0;
async function runImageSearch() {
  const q = $("#imgQuery").value.trim();
  const repo = $("#urlInput").value.trim();
  $("#googleImagesLink").href = `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(q)}`;
  const box = $("#imgResults");
  box.innerHTML = `<div class="loading">${t("Searching images…")}</div>`;
  const seq = ++searchSeq;
  try {
    const { results, notes } = await api(`/api/image-search?q=${encodeURIComponent(q)}&repo=${encodeURIComponent(repo)}`);
    if (seq !== searchSeq) return; // outra busca começou depois
    $("#imgNotes").hidden = !notes.length;
    $("#imgNotes").textContent = notes.map(tServer).join(" ");
    if (!results.length) {
      box.innerHTML = `<div class="loading">${t("Nothing found. Try another term or use Google Images below.")}</div>`;
      return;
    }
    box.innerHTML = results.map((r) => `
      <button type="button" class="img-result" data-url="${esc(r.url)}" title="${esc(tServer(r.title || r.source))}">
        <img src="${esc(r.thumb)}" alt="${esc(r.title)}" loading="lazy" referrerpolicy="no-referrer">
        <span class="src">${esc(r.source)}</span>
      </button>`).join("");
    // Some com imagens que não carregam.
    box.querySelectorAll("img").forEach((img) =>
      img.addEventListener("error", () => img.closest(".img-result").remove(), { once: true }));
  } catch (err) {
    if (seq === searchSeq) box.innerHTML = `<div class="loading">${esc(err.message)}</div>`;
  }
}

function pickImageUrl(url) {
  state.imageUrl = url;
  state.imageFile = null;
  state.removeImage = false;
  setPreview(url);
  $("#imageDialog").close();
}

async function useTypedImageUrl() {
  const url = $("#imgUrlInput").value.trim();
  if (!url) return;
  if (url.startsWith("data:image/")) {
    // O Google às vezes copia a miniatura como "data:" — converte em arquivo.
    try {
      const blob = await (await fetch(url)).blob();
      const ext = (blob.type.split("/")[1] || "png").replace("jpeg", "jpg");
      acceptImage(new File([blob], `image.${ext}`, { type: blob.type }));
      $("#imageDialog").close();
    } catch { toast(t("Could not read this image."), true); }
    return;
  }
  if (!/^https?:\/\//i.test(url)) return toast(t("Paste a link starting with http:// or https://"), true);
  pickImageUrl(url);
}

async function submitForm(ev) {
  ev.preventDefault();
  const fd = new FormData();
  fd.append("name", $("#nameInput").value.trim());
  fd.append("url", $("#urlInput").value.trim());
  fd.append("description", $("#descInput").value.trim());
  fd.append("categories", [...state.formCats].join(","));
  if (state.imageFile) fd.append("image", state.imageFile);
  else if (state.imageUrl) fd.append("image_url", state.imageUrl);
  if (state.removeImage) fd.append("remove_image", "true");

  const btn = $("#saveBtn");
  btn.disabled = true;
  btn.textContent = state.editing ? t("Saving…")
    : detectUrlKind($("#urlInput").value) === "link" ? t("Reading the site…") : t("Fetching releases…");
  $("#formError").hidden = true;
  try {
    const isEdit = !!state.editing;
    await api(isEdit ? `/api/repos/${state.editing.id}` : "/api/repos", { method: isEdit ? "PUT" : "POST", body: fd });
    $("#formDialog").close();
    toast(isEdit ? t("Repository updated") : t("Repository added"));
    await loadRepos();
  } catch (err) {
    $("#formError").textContent = err.message;
    $("#formError").hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = t("Save");
  }
}

/* ------------------------------------------------------------- detalhes */

function assetKind(name) {
  const n = name.toLowerCase();
  if (/(win|windows|\.exe$|\.msi$|\.msix|\.appx)/.test(n)) return "win";
  if (/(mac|darwin|osx|\.dmg$|\.pkg$)/.test(n)) return "mac";
  if (/(linux|\.deb$|\.rpm$|\.appimage$|\.snap$|\.flatpak$)/.test(n)) return "linux";
  return "";
}
function assetExt(name) {
  const m = name.toLowerCase().match(/\.(tar\.gz|tar\.xz|tar\.bz2|[a-z0-9]{1,8})$/);
  const ext = m ? m[1].replace("tar.", "t") : "file";
  return ext === "appimage" ? "img" : ext.slice(0, 5);
}

function sourceUrl(repo, tag, format) {
  const safeTag = tag.split("/").map(encodeURIComponent).join("/");
  return `https://github.com/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}/archive/refs/tags/${safeTag}.${format}`;
}

function sourceHtml(repo, rel) {
  return `
    <div class="asset source">
      <label class="pick locked" title="${t("The source code is always included in downloads to the PC")}">
        <input type="checkbox" checked disabled>
      </label>
      <span class="ext src" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8.7 16.6 4.1 12l4.6-4.6L7.3 6l-6 6 6 6 1.4-1.4Zm6.6 0 4.6-4.6-4.6-4.6L16.7 6l6 6-6 6-1.4-1.4Z"/></svg></span>
      <div class="info">
        <div class="aname">${t("Source code")}</div>
        <div class="asub">${esc(rel.tag_name)} · ${t("generated by GitHub · always included")}</div>
      </div>
      <div class="source-btns">
        <a class="btn small" href="${esc(sourceUrl(repo, rel.tag_name, "zip"))}" rel="noopener">${ICONS.download}ZIP</a>
        <a class="btn small" href="${esc(sourceUrl(repo, rel.tag_name, "tar.gz"))}" rel="noopener">${ICONS.download}TAR.GZ</a>
      </div>
    </div>`;
}

/* ------------------------------------------------------------- downloads locais */

const ACTIVE = new Set(["queued", "running"]);

function jobForRelease(releaseId) {
  return state.jobs.find((j) => j.release_id === releaseId); // lista vem do mais novo pro mais antigo
}

function jobProgress(job) {
  const pct = job.total_bytes ? Math.min(100, Math.round((job.done_bytes / job.total_bytes) * 100)) : null;
  const bytes = job.total_bytes ? t("{done} of {total}", { done: fmtSize(job.done_bytes), total: fmtSize(job.total_bytes) }) : "";
  return { pct, text: t("{done}/{total} files", { done: job.files_done, total: job.files.length }) + (bytes ? ` · ${bytes}` : "") };
}

function progressBar(job) {
  const { pct } = jobProgress(job);
  return `<div class="progress ${pct == null || job.status === "queued" ? "indeterminate" : ""}">
            <div style="width:${pct ?? 30}%"></div>
          </div>`;
}

function relActionsHtml(rel) {
  const job = jobForRelease(rel.id);
  if (job && ACTIVE.has(job.status)) {
    const { pct, text } = jobProgress(job);
    return `
      <div class="dl-live">
        <div class="dl-live-head">
          <strong>${job.status === "queued" ? t("Queued…") : `${t("Downloading")}${pct != null ? ` ${pct}%` : "…"}`}</strong>
          <span>${esc(text)}</span>
          <button type="button" class="btn small ghost" data-dl-cancel="${job.id}">${t("Cancel")}</button>
        </div>
        ${progressBar(job)}
      </div>`;
  }
  const failed = job && job.status === "error" ? `<span class="dl-error">⚠ ${t("Failed")}: ${esc(tServer(job.error))}</span>` : "";
  const local = rel.local
    ? `<button type="button" class="btn small" data-open-folder="${esc(rel.local.path)}">${ICONS.folder}${t("Open folder")}</button>`
    : "";
  const { picked, total } = dlSelection(rel);
  let label;
  if (total === 0) label = t("Download source code to the PC");
  else if (picked.length === 0) label = t("Download only the source code");
  else if (picked.length < total) label = t("Download {n} of {total} + source code", { n: picked.length, total });
  else label = rel.local ? t("Download again") : job?.status === "error" ? t("Try again") : t("Download all to the PC");
  return `
    <button type="button" class="btn small ${rel.local && picked.length === total ? "" : "primary"}" data-dl-start="${rel.id}"
            title="${t("Downloads the selected files + the source code to the app's downloads folder")}">
      ${ICONS.download}${label}
    </button>
    ${local}${failed}`;
}

/** Assets marcados para baixar no PC (por padrão, todos). O código-fonte vai sempre. */
function downloadable(rel) {
  return rel.assets.map((a, i) => (a.url ? i : -1)).filter((i) => i >= 0);
}
function dlSelection(rel) {
  const all = downloadable(rel);
  const skip = state.dlSkip.get(rel.id);
  return { picked: skip ? all.filter((i) => !skip.has(i)) : all, total: all.length };
}
function setDlPick(rel, indices, checked) {
  const skip = state.dlSkip.get(rel.id) || new Set();
  for (const i of indices) checked ? skip.delete(i) : skip.add(i);
  if (skip.size) state.dlSkip.set(rel.id, skip); else state.dlSkip.delete(rel.id);
  document.querySelectorAll(`[data-dl-pick="${rel.id}"]`).forEach((cb) => { cb.checked = !skip.has(Number(cb.dataset.idx)); });
  const box = document.querySelector(`[data-rel-actions="${rel.id}"]`);
  if (box) box.innerHTML = relActionsHtml(rel);
}

function refreshReleaseActions() {
  document.querySelectorAll("[data-rel-actions]").forEach((el) => {
    const rel = state.releaseIndex.get(Number(el.dataset.relActions));
    if (rel) el.innerHTML = relActionsHtml(rel);
  });
  document.querySelectorAll("[data-local-pill]").forEach((el) => {
    const rel = state.releaseIndex.get(Number(el.dataset.localPill));
    if (rel) el.hidden = !rel.local;
  });
}

function renderDownloadPanel() {
  const active = state.jobs.filter((j) => ACTIVE.has(j.status)).length;
  const badge = $("#dlBadge");
  badge.hidden = active === 0;
  badge.textContent = active;
  $("#dlList").innerHTML = state.jobs.length
    ? state.jobs.map((j) => {
        const { text } = jobProgress(j);
        const status = {
          queued: t("Queued"), running: t("Downloading"), done: t("Done"), error: t("Failed"), cancelled: t("Cancelled"),
        }[j.status];
        return `
          <div class="dl-item ${j.status}">
            <div class="dl-item-head">
              <div class="dl-item-title">
                <strong>${esc(j.repo_name)}</strong>
                <span class="tag">${esc(j.tag)}</span>
              </div>
              ${ACTIVE.has(j.status)
                ? `<button type="button" class="icon-btn" data-dl-cancel="${j.id}" title="${t("Cancel")}">✕</button>`
                : j.status === "done"
                  ? `<button type="button" class="icon-btn" data-open-folder="${esc(j.dest)}" title="${t("Open folder")}">${ICONS.folder}</button>`
                  : ""}
            </div>
            ${ACTIVE.has(j.status) ? progressBar(j) : ""}
            <div class="dl-item-sub">${status} · ${esc(text)}${j.error ? ` · ${esc(tServer(j.error))}` : ""}</div>
          </div>`;
      }).join("")
    : `<p class="dl-empty">${t("No downloads in this session.<br>Use “Download all to the PC” in a release.")}</p>`;
}

let dlTimer = null;
async function pollDownloads() {
  clearTimeout(dlTimer);
  let jobs;
  try { jobs = await api("/api/downloads"); } catch { dlTimer = setTimeout(pollDownloads, 3000); return; }

  // Avisa quando um download termina e marca a release como "no PC".
  const before = new Map(state.jobs.map((j) => [j.id, j.status]));
  for (const j of jobs) {
    const was = before.get(j.id);
    if (was && ACTIVE.has(was) && !ACTIVE.has(j.status)) {
      if (j.status === "done") {
        toast(t("{name} downloaded", { name: `${j.repo_name} ${j.tag}` }));
        const rel = state.releaseIndex.get(j.release_id);
        if (rel) {
          rel.local = { path: j.dest };
          const got = new Set(j.files.map((f) => f.name));
          rel.assets.forEach((a, i) => {
            if (!got.has(a.name)) return;
            a.on_pc = true;
            const mark = document.querySelector(`[data-on-pc="${rel.id}:${i}"]`);
            if (mark) mark.hidden = false;
          });
        }
      } else if (j.status === "error") {
        toast(t("Could not download {name}", { name: `${j.repo_name} ${j.tag}` }), true);
      }
    }
  }
  state.jobs = jobs;
  renderDownloadPanel();
  refreshReleaseActions();
  if (jobs.some((j) => ACTIVE.has(j.status))) dlTimer = setTimeout(pollDownloads, 1000);
}

async function startDownload(releaseId) {
  const rel = state.releaseIndex.get(releaseId);
  const sel = rel ? dlSelection(rel) : null;
  const body = sel && sel.picked.length < sel.total ? { assets: sel.picked } : {};
  try {
    const job = await api(`/api/releases/${releaseId}/download`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    state.jobs = [job, ...state.jobs.filter((j) => j.id !== job.id)];
    renderDownloadPanel();
    refreshReleaseActions();
    $("#dlPanel").hidden = false;
    pollDownloads();
  } catch (err) { toast(err.message, true); }
}

/* ------------------------------------------------------------- limpeza de versões antigas */

const cleanup = { repos: [], sel: new Set(), open: new Set(), sort: loadPref("cleanupSort", "size") };

/** Espaço que as versões antigas de um projeto liberam no modo atual (marcadas ou não). */
function repoFreeable(repo) {
  return repo.versions.filter((v) => !v.newest).reduce((s, v) => s + cleanFreed(v), 0);
}
function sortedCleanupRepos() {
  const list = [...cleanup.repos];
  if (cleanup.sort === "size") list.sort((a, b) => repoFreeable(b) - repoFreeable(a) || a.name.localeCompare(b.name));
  return list;
}

const cleanMode = () => document.querySelector('input[name="cleanMode"]:checked').value;
/** Quanto a versão libera no modo atual (0 = nada a apagar, ex.: já só tem o código-fonte). */
function cleanFreed(v) {
  if (cleanMode() === "all") return v.size;
  return v.has_source ? (v.only_source ? 0 : v.size - v.source_size) : v.size;
}

async function openCleanup() {
  $("#cleanupList").innerHTML = `<p class="dl-empty">${t("Looking for downloaded versions…")}</p>`;
  $("#cleanupSort").value = cleanup.sort;
  if (!$("#cleanupDialog").open) $("#cleanupDialog").showModal();
  try {
    const res = await api("/api/cleanup");
    cleanup.repos = res.repos;
    cleanup.sel = new Set(res.repos.flatMap((r) => r.versions.filter((v) => !v.newest).map((v) => v.path)));
    renderCleanup();
  } catch (err) {
    $("#cleanupList").innerHTML = `<p class="dl-empty">${esc(err.message)}</p>`;
  }
}

function renderCleanup() {
  if (!cleanup.repos.length) {
    $("#cleanupList").innerHTML = `<p class="dl-empty">${t("Nothing to clean up: no project has more than one downloaded version.")}</p>`;
    return renderCleanupTotal();
  }
  $("#cleanupList").innerHTML = sortedCleanupRepos().map((repo) => {
    const ri = cleanup.repos.indexOf(repo);
    const olds = repo.versions.filter((v) => !v.newest && cleanFreed(v) > 0);
    const picked = olds.filter((v) => cleanup.sel.has(v.path));
    const freed = picked.reduce((s, v) => s + cleanFreed(v), 0);
    const rows = repo.versions.map((v) => {
      const amount = cleanFreed(v);
      let right;
      if (v.newest) right = `<span class="cl-keep">${v.dev ? t("dev build · kept") : t("newest · kept")}</span>`;
      else if (!amount) right = `<span class="cl-keep">${t("source code only")}</span>`;
      else right = `<span class="cl-size">${fmtSize(amount)}</span>`;
      const box = v.newest || !amount
        ? '<span class="cl-box-spacer"></span>'
        : `<input type="checkbox" data-cl-path="${esc(v.path)}" ${cleanup.sel.has(v.path) ? "checked" : ""}>`;
      return `
        <label class="cl-row ${v.newest ? "newest" : ""}">
          ${box}
          <span class="tag">${esc(v.tag)}</span>
          <span class="cl-date">${v.published_at ? esc(fullDate(v.published_at)) : ""}</span>
          ${right}
        </label>`;
    }).join("");
    return `
      <div class="cl-repo">
        <label class="cl-repo-head">
          <input type="checkbox" data-cl-repo="${ri}" ${olds.length ? "" : "disabled"}
                 ${olds.length && picked.length === olds.length ? "checked" : ""}>
          <strong>${esc(repo.name)}</strong>
          <span>${t("{n} of {total} old", { n: picked.length, total: olds.length })}${freed ? ` · ${fmtSize(freed)}` : ""}</span>
        </label>
        <details data-cl-open="${esc(repo.slug)}" ${cleanup.open.has(repo.slug) ? "open" : ""}><summary>${t("Show {n} versions", { n: repo.versions.length })}</summary>${rows}</details>
      </div>`;
  }).join("");
  // indeterminado quando só parte do projeto está marcada
  cleanup.repos.forEach((repo, ri) => {
    const olds = repo.versions.filter((v) => !v.newest && cleanFreed(v) > 0);
    const n = olds.filter((v) => cleanup.sel.has(v.path)).length;
    const cb = document.querySelector(`[data-cl-repo="${ri}"]`);
    if (cb) cb.indeterminate = n > 0 && n < olds.length;
  });
  renderCleanupTotal();
}

function cleanupPicked() {
  return cleanup.repos.flatMap((r) => r.versions).filter((v) => !v.newest && cleanup.sel.has(v.path) && cleanFreed(v) > 0);
}

function renderCleanupTotal() {
  const picked = cleanupPicked();
  const freed = picked.reduce((s, v) => s + cleanFreed(v), 0);
  $("#cleanupTotal").textContent = picked.length ? t("Selected versions: {n} · frees {size}", { n: picked.length, size: fmtSize(freed) }) : "";
  $("#cleanupRun").disabled = !picked.length;
}

async function runCleanup() {
  const picked = cleanupPicked();
  if (!picked.length) return;
  const keep = cleanMode() === "keep";
  const freed = picked.reduce((s, v) => s + cleanFreed(v), 0);
  const question = t(keep ? "Move the files of old versions to the Recycle Bin and keep the source code?" : "Move the entire folders of old versions to the Recycle Bin?");
  if (!confirm(`${question}\n\n${t("Versions: {n}. Frees {size}. You can restore them from the Windows Recycle Bin.", { n: picked.length, size: fmtSize(freed) })}`)) return;
  const btn = $("#cleanupRun");
  btn.disabled = true;
  btn.textContent = t("Moving…");
  try {
    const res = await api("/api/cleanup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: picked.map((v) => ({ path: v.path, keep_source: keep })) }),
    });
    toast(t("Versions moved to the Recycle Bin: {n} · {size} freed", { n: res.versions, size: fmtSize(res.freed) }));
    await openCleanup();
  } catch (err) {
    toast(err.message, true);
  } finally {
    btn.textContent = t("Move to the Recycle Bin");
    renderCleanupTotal();
  }
}

async function cancelDownload(jobId) {
  try { await api(`/api/downloads/${jobId}/cancel`, { method: "POST" }); } catch (err) { toast(err.message, true); }
  pollDownloads();
}

async function openFolder(path) {
  try {
    await api("/api/open-folder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: path || null }),
    });
  } catch (err) { toast(err.message, true); }
}

function releaseHtml(repo, rel, idx, seenAt, latestId) {
  const isNew = !seenAt || rel.published_at > seenAt;
  const skip = state.dlSkip.get(rel.id);
  const pickable = downloadable(rel).length;
  const assetsHead = pickable > 1 ? `
      <div class="assets-head">
        <span>${t("Choose what to download to the PC")}</span>
        <button type="button" class="link-btn" data-dl-all="${rel.id}">${t("All")}</button>
        <button type="button" class="link-btn" data-dl-none="${rel.id}">${t("None")}</button>
      </div>` : "";
  const assets = `<div class="assets">${assetsHead}${rel.assets.map((a, i) => `
        <div class="asset">
          ${a.url ? `<label class="pick" title="${t("Include in the download to the PC")}">
            <input type="checkbox" data-dl-pick="${rel.id}" data-idx="${i}" ${skip?.has(i) ? "" : "checked"}>
          </label>` : ""}
          <span class="ext ${assetKind(a.name)}">${esc(assetExt(a.name))}</span>
          <div class="info">
            <div class="aname" title="${esc(a.name)}">${esc(a.name)}</div>
            <div class="asub">${fmtSize(a.size)} · ${fmtNum(a.download_count)} downloads<span class="on-pc" data-on-pc="${rel.id}:${i}" ${a.on_pc ? "" : "hidden"}> · ✓ ${t("on this PC")}</span></div>
          </div>
          <a class="btn primary small" href="${esc(a.url)}" download rel="noopener">${ICONS.download}${t("Download")}</a>
        </div>`).join("")}${sourceHtml(repo, rel)}</div>`;

  return `
  <details class="release ${isNew ? "is-new" : ""}" data-pre="${rel.prerelease}" ${idx === 0 ? "open" : ""}>
    <summary>
      ${ICONS.chev}
      <span class="tag">${esc(rel.tag_name)}</span>
      ${rel.name && rel.name !== rel.tag_name ? `<span class="rel-name">${esc(rel.name)}</span>` : ""}
      ${rel.id === latestId ? `<span class="pill latest">${t("latest")}</span>` : ""}
      ${rel.prerelease ? `<span class="pill pre">${t("pre-release")}</span>` : ""}
      ${isNew ? `<span class="pill new">${t("new")}</span>` : ""}
      <span class="pill local" data-local-pill="${rel.id}" ${rel.local ? "" : "hidden"}>✓ ${t("on this PC")}</span>
      <span class="rel-date" title="${esc(fullDate(rel.published_at))}">${esc(timeAgo(rel.published_at))}</span>
    </summary>
    <div class="release-body">
      <div class="rel-actions" data-rel-actions="${rel.id}">${relActionsHtml(rel)}</div>
      ${assets}
      ${rel.body_html ? `
      <details class="notes" ${isNew ? "open" : ""}>
        <summary>${t("Release notes")}</summary>
        <div class="markdown">${rel.body_html}</div>
      </details>` : ""}
      <a href="${esc(rel.html_url)}" target="_blank" rel="noopener" class="asub" style="font-size:13px">${t("View on GitHub")} ↗</a>
    </div>
  </details>`;
}

async function openDetail(repo) {
  const box = $("#detailContent");
  const seenAt = repo.seen_published_at; // guarda antes de marcar como visto
  const thumb = repo.image_url
    ? `<img class="thumb" src="${esc(repo.image_url)}" alt="">`
    : `<div class="thumb placeholder">${esc(initials(repo.name))}</div>`;

  box.innerHTML = `
    <header class="detail-hero">
      ${repo.image_url ? `<div class="blur" style="background-image:url('${esc(repo.image_url)}')"></div>` : ""}
      ${thumb}
      <div>
        <h2>${esc(repo.name)}</h2>
        <div class="meta">
          <a href="${esc(repo.url)}" target="_blank" rel="noopener">${ICONS.github}${esc(repo.owner)}/${esc(repo.repo)}</a>
          ${repo.stars != null ? `<span style="display:inline-flex;gap:4px;align-items:center">${ICONS.star}${fmtNum(repo.stars)}</span>` : ""}
          <span>${t("Checked {when}", { when: esc(timeAgo(repo.last_checked)) })}</span>
        </div>
        ${repoCatsHtml(repo, "card-cats hero-cats")}
        ${repo.description ? `<p class="desc">${esc(repo.description)}</p>` : ""}
      </div>
      <div class="hero-actions">
        ${starButton(repo, 'data-detail="favorite"', "icon-btn")}
        <button class="icon-btn" data-detail="refresh" title="${t("Check this repository")}">${ICONS.refresh}</button>
        <button class="icon-btn" data-detail="edit" title="${t("Edit")}">${ICONS.edit}</button>
        <button class="icon-btn" data-close title="${t("Close")}">✕</button>
      </div>
    </header>
    <div class="detail-toolbar">
      <label><input type="checkbox" id="showPre" ${state.showPre ? "checked" : ""}> ${t("Show pre-releases")}</label>
      <span class="count" id="relCount"></span>
    </div>
    <div class="releases" id="releaseList"><div class="loading">${t("Loading releases…")}</div></div>`;

  const dlg = $("#detailDialog");
  if (!dlg.open) dlg.showModal();

  box.querySelector('[data-detail="edit"]').onclick = () => { dlg.close(); openForm(repo); };
  state.detailRepoId = repo.id;
  box.querySelector('[data-detail="refresh"]').onclick = async (ev) => {
    const b = ev.currentTarget;
    b.classList.add("spinning"); b.disabled = true;
    try {
      const updated = await api(`/api/repos/${repo.id}/refresh`, { method: "POST" });
      await loadRepos();
      if (updated.last_error) toast(tServer(updated.last_error), true);
      openDetail({ ...updated, seen_published_at: seenAt });
    } catch (err) { toast(err.message, true); b.disabled = false; }
  };

  try {
    const releases = await api(`/api/repos/${repo.id}/releases`);
    const list = $("#releaseList");
    const latestId = (releases.find((r) => !r.prerelease) || releases[0])?.id;
    state.releaseIndex = new Map(releases.map((r) => [r.id, r]));
    const renderList = () => {
      const visible = releases.filter((r) => state.showPre || !r.prerelease);
      $("#relCount").textContent = t("{n} of {total} releases", { n: visible.length, total: releases.length });
      list.innerHTML = visible.length
        ? visible.map((r, i) => releaseHtml(repo, r, i, seenAt, latestId)).join("")
        : `<div class="loading">${t("No release published yet.")}</div>`;
    };
    renderList();
    $("#showPre").onchange = (e) => { state.showPre = e.target.checked; savePref("showPre", state.showPre); renderList(); };

    if (repo.new_count > 0) {
      await api(`/api/repos/${repo.id}/seen`, { method: "POST" });
      loadRepos();
    }
  } catch (err) {
    $("#releaseList").innerHTML = `<div class="loading">${esc(err.message)}</div>`;
  }
}

/* ------------------------------------------------------------- ações */

async function refreshAll() {
  const btn = $("#refreshBtn");
  btn.disabled = true;
  btn.classList.add("spinning");
  try {
    const res = await api("/api/refresh", { method: "POST" });
    await Promise.all([loadRepos(), loadStatus()]);
    if (res.errors) {
      const names = (res.failed || []).map((f) => f.name.replace(/ \(.*\)$/, ""));
      toast(t("With errors: {names}", { names: names.slice(0, 3).join(", ") + (names.length > 3 ? "…" : "") }), true);
    } else toast(t("Everything checked"));
  } catch (err) {
    toast(err.message, true);
  } finally {
    btn.disabled = false;
    btn.classList.remove("spinning");
  }
}

async function deleteRepo(repo) {
  if (!confirm(t("Remove \"{name}\" from the list?", { name: repo.name }))) return;
  try {
    await api(`/api/repos/${repo.id}`, { method: "DELETE" });
    toast(t("Repository removed"));
    await loadRepos();
  } catch (err) { toast(err.message, true); }
}

/* ------------------------------------------------------------- tema */

const THEMES = {
  auto: { next: "light", label: t("Theme: automatic (follows the system)"), icon: '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 2v16a8 8 0 0 1 0-16Z"/></svg>' },
  light: { next: "dark", label: t("Theme: light"), icon: '<svg viewBox="0 0 24 24"><path d="M12 7a5 5 0 1 1 0 10 5 5 0 0 1 0-10Zm-1-6h2v3h-2V1Zm0 19h2v3h-2v-3ZM1 11h3v2H1v-2Zm19 0h3v2h-3v-2ZM4.2 5.6l1.4-1.4 2.1 2.1-1.4 1.4-2.1-2.1Zm12.1 12.1 1.4-1.4 2.1 2.1-1.4 1.4-2.1-2.1ZM18.4 4.2l1.4 1.4-2.1 2.1-1.4-1.4 2.1-2.1ZM6.3 16.3l1.4 1.4-2.1 2.1-1.4-1.4 2.1-2.1Z"/></svg>' },
  dark: { next: "auto", label: t("Theme: dark"), icon: '<svg viewBox="0 0 24 24"><path d="M21 14.5A9 9 0 0 1 9.5 3a9 9 0 1 0 11.5 11.5Z"/></svg>' },
};

function applyTheme(theme) {
  if (!THEMES[theme]) theme = "auto";
  if (theme === "auto") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  const btn = $("#themeBtn");
  btn.innerHTML = THEMES[theme].icon;
  btn.title = `${THEMES[theme].label} — ${t("click to change")}`;
  btn.setAttribute("aria-label", btn.title);
  btn.dataset.theme = theme;
}

/* ------------------------------------------------------------- eventos */

function bind() {
  $("#addBtn").onclick = () => openForm();
  applyTheme(loadPref("theme", "auto"));
  $("#themeBtn").onclick = () => {
    const next = THEMES[$("#themeBtn").dataset.theme].next;
    savePref("theme", next);
    applyTheme(next);
  };
  $("#langBtn").textContent = LANG === "pt" ? "EN" : "PT";
  $("#langBtn").onclick = () => { savePref("lang", LANG === "pt" ? "en" : "pt"); location.reload(); };
  $("#refreshBtn").onclick = refreshAll;
  $("#search").oninput = renderGrid;
  $("#sort").value = loadPref("sort", "new");
  $("#sort").onchange = (e) => { savePref("sort", e.target.value); renderGrid(); };
  $("#seenAllBtn").onclick = async () => {
    await api("/api/repos/seen-all", { method: "POST" });
    await loadRepos();
  };
  document.querySelector('[data-action="add"]').onclick = () => openForm();

  $("#grid").addEventListener("click", (ev) => {
    const card = ev.target.closest(".card");
    if (!card) return;
    const repo = state.repos.find((r) => r.id === Number(card.dataset.id));
    const action = ev.target.closest("[data-action]")?.dataset.action;
    if (action === "favorite") return toggleFavorite(repo);
    if (action === "edit") return openForm(repo);
    if (action === "delete") return deleteRepo(repo);
    if (repo.kind === "link") return window.open(repo.url, "_blank", "noopener");
    openDetail(repo);
  });
  $("#grid").addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && ev.target.classList.contains("card")) ev.target.click();
  });

  // fechar dialogs
  document.addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-close]");
    if (!btn) return;
    const dlg = btn.closest("dialog");
    if (dlg.id === "formDialog") requestCloseForm();
    else dlg.close();
  });
  document.querySelectorAll("dialog").forEach((dlg) => {
    // Só conta como "clique fora" se o clique COMEÇOU e TERMINOU no fundo
    // (evita fechar ao arrastar uma seleção de texto para fora da janela).
    let downOnBackdrop = false;
    dlg.addEventListener("animationend", () => dlg.classList.remove("nudge"));
    dlg.addEventListener("mousedown", (ev) => { downOnBackdrop = ev.target === dlg; });
    dlg.addEventListener("click", (ev) => {
      if (ev.target !== dlg || !downOnBackdrop) return;
      if (dlg.hasAttribute("data-static")) {
        // Formulários não fecham ao clicar fora: só um aviso visual.
        dlg.classList.remove("nudge");
        void dlg.offsetWidth; // reinicia a animação
        dlg.classList.add("nudge");
        return;
      }
      dlg.close();
    });
  });
  // Esc no formulário também pede confirmação se houver alterações.
  $("#formDialog").addEventListener("cancel", (ev) => {
    ev.preventDefault();
    requestCloseForm();
  });

  // formulário + imagem
  $("#repoForm").addEventListener("submit", submitForm);
  const dz = $("#dropzone");
  const input = $("#imageInput");
  dz.addEventListener("click", (ev) => { if (!ev.target.closest("#removeImageBtn")) input.click(); });
  dz.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); input.click(); } });
  input.addEventListener("change", () => { acceptImage(input.files[0]); input.value = ""; });
  ["dragenter", "dragover"].forEach((t) => dz.addEventListener(t, (ev) => { ev.preventDefault(); dz.classList.add("drag"); }));
  ["dragleave", "drop"].forEach((t) => dz.addEventListener(t, () => dz.classList.remove("drag")));
  dz.addEventListener("drop", (ev) => { ev.preventDefault(); acceptImage(ev.dataTransfer.files[0]); });
  $("#formDialog").addEventListener("paste", (ev) => {
    const item = [...ev.clipboardData.items].find((i) => i.type.startsWith("image/"));
    if (item) { ev.preventDefault(); acceptImage(item.getAsFile()); }
  });
  $("#removeImageBtn").onclick = () => { state.imageFile = null; state.imageUrl = null; state.removeImage = true; setPreview(null); };

  // estrela nos detalhes (o botão é recriado a cada troca, então usa delegação)
  $("#detailContent").addEventListener("click", (ev) => {
    if (!ev.target.closest('[data-detail="favorite"]')) return;
    const repo = state.repos.find((r) => r.id === state.detailRepoId);
    if (repo) toggleFavorite(repo);
  });

  // downloads locais (botões nos detalhes e no painel)
  document.addEventListener("click", (ev) => {
    const start = ev.target.closest("[data-dl-start]");
    if (start) { ev.preventDefault(); return startDownload(Number(start.dataset.dlStart)); }
    const cancel = ev.target.closest("[data-dl-cancel]");
    if (cancel) { ev.preventDefault(); return cancelDownload(cancel.dataset.dlCancel); }
    const folder = ev.target.closest("[data-open-folder]");
    if (folder) { ev.preventDefault(); return openFolder(folder.dataset.openFolder); }
    const all = ev.target.closest("[data-dl-all], [data-dl-none]");
    if (all) {
      const rel = state.releaseIndex.get(Number(all.dataset.dlAll || all.dataset.dlNone));
      if (rel) setDlPick(rel, downloadable(rel), "dlAll" in all.dataset);
    }
  });
  document.addEventListener("change", (ev) => {
    const cb = ev.target.closest("[data-dl-pick]");
    if (!cb) return;
    const rel = state.releaseIndex.get(Number(cb.dataset.dlPick));
    if (rel) setDlPick(rel, [Number(cb.dataset.idx)], cb.checked);
  });
  $("#dlBtn").onclick = () => { $("#dlPanel").hidden = !$("#dlPanel").hidden; };
  $("#dlClose").onclick = () => { $("#dlPanel").hidden = true; };
  $("#dlRoot").onclick = () => openFolder(null);
  $("#dlCleanup").onclick = () => openCleanup();
  $("#cleanupRun").onclick = () => runCleanup();
  $("#cleanupDialog").addEventListener("toggle", (ev) => {
    const slug = ev.target.dataset?.clOpen;
    if (slug) ev.target.open ? cleanup.open.add(slug) : cleanup.open.delete(slug);
  }, true);
  $("#cleanupDialog").addEventListener("change", (ev) => {
    if (ev.target.name === "cleanMode") return renderCleanup();
    if (ev.target.id === "cleanupSort") { cleanup.sort = ev.target.value; savePref("cleanupSort", cleanup.sort); return renderCleanup(); }
    const path = ev.target.dataset.clPath;
    if (path) { ev.target.checked ? cleanup.sel.add(path) : cleanup.sel.delete(path); return renderCleanup(); }
    const ri = ev.target.dataset.clRepo;
    if (ri != null) {
      for (const v of cleanup.repos[Number(ri)].versions) {
        if (v.newest) continue;
        ev.target.checked ? cleanup.sel.add(v.path) : cleanup.sel.delete(v.path);
      }
      renderCleanup();
    }
  });
  $("#dlClear").onclick = async () => { await api("/api/downloads/clear", { method: "POST" }); pollDownloads(); };

  $("#statusbar").addEventListener("click", (ev) => {
    if (!ev.target.closest("#statusErrBtn")) return;
    state.errOnly = true;
    renderGrid();
    $("#filterbar").scrollIntoView({ behavior: "smooth", block: "nearest" });
  });

  // filtro por categoria
  $("#filterbar").addEventListener("click", (ev) => {
    if (ev.target.closest("#manageCatsBtn")) return openCatManager();
    if (ev.target.closest("#errOnlyBtn")) {
      state.errOnly = !state.errOnly;
      return renderGrid();
    }
    if (ev.target.closest("#favOnlyBtn")) {
      state.favOnly = !state.favOnly;
      savePref("favOnly", state.favOnly);
      return renderGrid();
    }
    const chip = ev.target.closest("[data-filter]");
    if (!chip) return;
    const v = chip.dataset.filter;
    setFilter(/^\d+$/.test(v) ? Number(v) : v);
    renderGrid();
  });

  // categorias no formulário
  $("#catPicker").addEventListener("click", (ev) => {
    if (ev.target.closest("#pickNewBtn")) {
      $("#pickNewBtn").hidden = true;
      $("#pickNewInput").hidden = false;
      $("#pickNewInput").focus();
      return;
    }
    const chip = ev.target.closest("[data-cat]");
    if (!chip) return;
    const id = Number(chip.dataset.cat);
    state.formCats.has(id) ? state.formCats.delete(id) : state.formCats.add(id);
    renderCatPicker();
  });
  $("#catPicker").addEventListener("keydown", (ev) => {
    if (ev.target.id !== "pickNewInput") return;
    if (ev.key === "Enter") { ev.preventDefault(); createCategoryFromPicker(); }
    if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); renderCatPicker(); }
  });
  $("#catPicker").addEventListener("focusout", (ev) => {
    if (ev.target.id === "pickNewInput" && !ev.target.value.trim()) setTimeout(renderCatPicker, 100);
  });

  // gerenciar categorias
  $("#catList").addEventListener("change", (ev) => {
    const row = ev.target.closest(".cat-row");
    if (row) saveCatRow(row);
  });
  $("#catList").addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && ev.target.dataset.field === "name") { ev.preventDefault(); ev.target.blur(); }
  });
  $("#catList").addEventListener("click", (ev) => {
    if (ev.target.closest("[data-cat-delete]")) deleteCatRow(ev.target.closest(".cat-row"));
  });
  $("#catAddForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const name = $("#newCatName").value.trim();
    if (!name) return;
    try {
      await createCategory(name, $("#newCatColor").value);
      renderGrid();
      renderCatList();
      $("#newCatName").value = "";
      $("#newCatColor").value = nextPaletteColor();
    } catch (err) { toast(err.message, true); }
  });

  // busca de imagem
  $("#imageSearchBtn").onclick = openImageSearch;
  $("#imgSearchForm").addEventListener("submit", (ev) => { ev.preventDefault(); runImageSearch(); });
  $("#imgUrlForm").addEventListener("submit", (ev) => { ev.preventDefault(); useTypedImageUrl(); });
  $("#imgResults").addEventListener("click", (ev) => {
    const btn = ev.target.closest(".img-result");
    if (btn) pickImageUrl(btn.dataset.url);
  });

  // Sugere o nome a partir do link
  $("#urlInput").addEventListener("blur", () => {
    const suggested = repoNameFromUrl($("#urlInput").value);
    if (suggested && !$("#nameInput").value.trim()) $("#nameInput").value = suggested;
  });
  $("#urlInput").addEventListener("input", renderUrlKind);
}

/* ------------------------------------------------------------- início */

translatePage();
bind();
reloadAll().catch((err) => toast(err.message, true));
pollDownloads();
loadStatus();
// Mantém a página atualizada enquanto estiver aberta.
setInterval(() => { if (!document.querySelector("dialog[open]")) loadRepos().catch(() => {}); loadStatus(); }, 60_000);
