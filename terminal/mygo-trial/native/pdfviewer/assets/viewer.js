// SPDX-License-Identifier: Apache-2.0

const STRINGS = {
  en: {
    title: "PDF",
    previousPage: "Previous page",
    nextPage: "Next page",
    page: "Page",
    zoomOut: "Zoom out",
    zoomIn: "Zoom in",
    fitWidth: "Fit width",
    fitPage: "Fit page",
    search: "Search PDF",
    previousMatch: "Previous match",
    nextMatch: "Next match",
    loading: "Loading PDF\u2026",
    searching: "Searching\u2026",
    noMatches: "No matches",
    invalid: "This PDF is corrupted and cannot be displayed.",
    password: "This PDF is password-protected and cannot be displayed.",
    loadFailed: "Could not load this PDF.",
    renderFailed: "This page could not be displayed.",
  },
  "zh-CN": {
    title: "PDF",
    previousPage: "\u4e0a\u4e00\u9875",
    nextPage: "\u4e0b\u4e00\u9875",
    page: "\u9875\u7801",
    zoomOut: "\u7f29\u5c0f",
    zoomIn: "\u653e\u5927",
    fitWidth: "\u9002\u5e94\u5bbd\u5ea6",
    fitPage: "\u9002\u5e94\u9875\u9762",
    search: "\u641c\u7d22 PDF",
    previousMatch: "\u4e0a\u4e00\u4e2a\u5339\u914d",
    nextMatch: "\u4e0b\u4e00\u4e2a\u5339\u914d",
    loading: "\u6b63\u5728\u52a0\u8f7d PDF\u2026",
    searching: "\u6b63\u5728\u641c\u7d22\u2026",
    noMatches: "\u6ca1\u6709\u5339\u914d",
    invalid: "\u6b64 PDF \u5df2\u635f\u574f\uff0c\u65e0\u6cd5\u663e\u793a\u3002",
    password: "\u6b64 PDF \u5df2\u52a0\u5bc6\uff0c\u65e0\u6cd5\u663e\u793a\u3002",
    loadFailed: "\u65e0\u6cd5\u52a0\u8f7d\u6b64 PDF\u3002",
    renderFailed: "\u65e0\u6cd5\u663e\u793a\u6b64\u9875\u3002",
  },
};

const params = new URLSearchParams(window.location.search);
const lang = params.get("lang") === "zh-CN" ? "zh-CN" : "en";
const t = (key) => (STRINGS[lang] && STRINGS[lang][key]) || STRINGS.en[key] || key;

const toolbarEl = document.getElementById("toolbar");
const viewerEl = document.getElementById("viewer");
const pagesEl = document.getElementById("pages");
const statusEl = document.getElementById("status");
const statusTitleEl = document.getElementById("status-title");
const statusDetailEl = document.getElementById("status-detail");
const prevPageBtn = document.getElementById("prev-page");
const nextPageBtn = document.getElementById("next-page");
const pageNumberInput = document.getElementById("page-number");
const pageCountEl = document.getElementById("page-count");
const zoomOutBtn = document.getElementById("zoom-out");
const zoomInBtn = document.getElementById("zoom-in");
const zoomLevelEl = document.getElementById("zoom-level");
const fitWidthBtn = document.getElementById("fit-width");
const fitPageBtn = document.getElementById("fit-page");
const searchInput = document.getElementById("search-input");
const searchCountEl = document.getElementById("search-count");
const searchPrevBtn = document.getElementById("search-prev");
const searchNextBtn = document.getElementById("search-next");

let pdfjsLib = null;
let pdfDoc = null;
let numPages = 0;
let ready = false;
let firstPageDims = { width: 612, height: 792 };
const pageDims = new Map();
const pageCache = new Map();
const renderStates = new Map();
let pageEls = [];
const visiblePages = new Set();
let observer = null;

let currentPage = 1;
let currentScale = 1;
let fitMode = "width";
let scrollRaf = 0;
let resizeRaf = 0;
let searchTimer = 0;

const search = {
  query: "",
  matches: [],
  byPage: new Map(),
  items: null,
  active: -1,
  seq: 0,
  pendingPage: 0,
};

function applyAppearance() {
  const root = document.documentElement;
  root.lang = lang;
  root.dataset.theme = params.get("theme") === "light" ? "light" : "dark";
  const colorVars = {
    bg: "--bg",
    fg: "--fg",
    muted: "--muted",
    accent: "--accent",
    surface: "--surface",
    border: "--border",
  };
  const colorRE = /^#[0-9a-fA-F]{3,8}$/;
  for (const [param, cssVar] of Object.entries(colorVars)) {
    const value = params.get(param);
    if (value && colorRE.test(value)) {
      root.style.setProperty(cssVar, value);
    }
  }
}

function applyCopy() {
  document.title = t("title");
  const setLabel = (el, key) => {
    const label = t(key);
    el.setAttribute("aria-label", label);
    el.title = label;
  };
  setLabel(prevPageBtn, "previousPage");
  setLabel(nextPageBtn, "nextPage");
  setLabel(pageNumberInput, "page");
  setLabel(zoomOutBtn, "zoomOut");
  setLabel(zoomInBtn, "zoomIn");
  setLabel(fitWidthBtn, "fitWidth");
  setLabel(fitPageBtn, "fitPage");
  setLabel(searchInput, "search");
  setLabel(searchPrevBtn, "previousMatch");
  setLabel(searchNextBtn, "nextMatch");
  fitWidthBtn.textContent = t("fitWidth");
  fitPageBtn.textContent = t("fitPage");
  searchInput.placeholder = t("search");
  statusEl.setAttribute("role", "alert");
}

function showStatus(title, detail) {
  statusTitleEl.textContent = title || "";
  statusDetailEl.textContent = detail || "";
  statusEl.hidden = false;
}

function hideStatus() {
  statusEl.hidden = true;
  statusTitleEl.textContent = "";
  statusDetailEl.textContent = "";
}

function sanitizeDetail(message) {
  if (!message) return "";
  return String(message)
    .replace(/https?:\/\/[^\s"'<>]+/gi, "document.pdf")
    .slice(0, 300);
}

function setToolbarEnabled(enabled) {
  prevPageBtn.disabled = !enabled;
  nextPageBtn.disabled = !enabled;
  pageNumberInput.disabled = !enabled;
  zoomOutBtn.disabled = !enabled;
  zoomInBtn.disabled = !enabled;
  fitWidthBtn.disabled = !enabled;
  fitPageBtn.disabled = !enabled;
  searchInput.disabled = !enabled;
  searchPrevBtn.disabled = !enabled || search.matches.length === 0;
  searchNextBtn.disabled = !enabled || search.matches.length === 0;
}

function updatePageButtons() {
  prevPageBtn.disabled = !ready || currentPage <= 1;
  nextPageBtn.disabled = !ready || currentPage >= numPages;
}

function updateSearchButtons() {
  const hasMatches = ready && search.matches.length > 0;
  searchPrevBtn.disabled = !hasMatches;
  searchNextBtn.disabled = !hasMatches;
}

function getPage(n) {
  let pending = pageCache.get(n);
  if (!pending) {
    pending = pdfDoc.getPage(n).then((page) => {
      const viewport = page.getViewport({ scale: 1 });
      pageDims.set(n, { width: viewport.width, height: viewport.height });
      return page;
    });
    pageCache.set(n, pending);
  }
  return pending;
}

function dimsFor(n) {
  return pageDims.get(n) || firstPageDims;
}

function sizePageElement(el, n) {
  const dims = dimsFor(n);
  const width = Math.max(1, dims.width * currentScale);
  const height = Math.max(1, dims.height * currentScale);
  el.style.width = `${width}px`;
  el.style.height = `${height}px`;
}

function buildPages() {
  if (observer) {
    observer.disconnect();
    observer = null;
  }
  visiblePages.clear();
  renderStates.clear();
  pageEls = new Array(numPages + 1).fill(null);
  pagesEl.replaceChildren();
  observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const n = Number(entry.target.dataset.page);
        if (!Number.isFinite(n)) continue;
        if (entry.isIntersecting) {
          visiblePages.add(n);
          if (ready) renderPage(n);
        } else {
          visiblePages.delete(n);
        }
      }
    },
    { root: viewerEl, rootMargin: "900px 0px" },
  );
  const fragment = document.createDocumentFragment();
  for (let n = 1; n <= numPages; n++) {
    const el = document.createElement("div");
    el.className = "page";
    el.dataset.page = String(n);
    el.setAttribute("role", "group");
    el.setAttribute("aria-label", `${t("page")} ${n}`);
    sizePageElement(el, n);
    const canvas = document.createElement("canvas");
    canvas.hidden = true;
    el.appendChild(canvas);
    const highlights = document.createElement("div");
    highlights.className = "highlights";
    el.appendChild(highlights);
    pageEls[n] = el;
    fragment.appendChild(el);
    observer.observe(el);
  }
  pagesEl.appendChild(fragment);
}

function clearPageRender(n) {
  const state = renderStates.get(n);
  if (state && state.task) {
    try {
      state.task.cancel();
    } catch (_) {
      // Cancelling an already-finished render is harmless.
    }
  }
  renderStates.delete(n);
  const el = pageEls[n];
  if (!el) return;
  const canvas = el.querySelector("canvas");
  if (canvas) {
    canvas.hidden = true;
    const ctx = canvas.getContext("2d");
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  const highlights = el.querySelector(".highlights");
  if (highlights) highlights.replaceChildren();
  const message = el.querySelector(".page-message");
  if (message) message.remove();
}

function relayoutPages() {
  if (!ready) return;
  for (let n = 1; n <= numPages; n++) {
    const el = pageEls[n];
    if (!el) continue;
    sizePageElement(el, n);
  }
  for (let n = 1; n <= numPages; n++) {
    clearPageRender(n);
  }
  const toRender = new Set(visiblePages);
  toRender.add(currentPage);
  for (const n of toRender) renderPage(n);
}

async function renderPage(n) {
  if (!ready || !pdfDoc || n < 1 || n > numPages) return;
  const el = pageEls[n];
  if (!el) return;
  let state = renderStates.get(n);
  if (state && state.scale === currentScale) {
    if (state.rendering || state.rendered) return;
  } else {
    if (state && state.task) {
      try {
        state.task.cancel();
      } catch (_) {
        // ignore
      }
    }
    state = { scale: currentScale, task: null, rendered: false, rendering: false };
    renderStates.set(n, state);
    const canvas = el.querySelector("canvas");
    if (canvas) canvas.hidden = true;
    const highlights = el.querySelector(".highlights");
    if (highlights) highlights.replaceChildren();
    const message = el.querySelector(".page-message");
    if (message) message.remove();
  }
  if (state.rendering || state.rendered) return;
  state.rendering = true;
  const scale = state.scale;
  try {
    const page = await getPage(n);
    if (state.scale !== currentScale || !ready) {
      state.rendering = false;
      return;
    }
    sizePageElement(el, n);
    const viewport = page.getViewport({ scale });
    const canvas = el.querySelector("canvas");
    const ratio = Math.min(window.devicePixelRatio || 1, 2.5);
    canvas.width = Math.max(1, Math.round(viewport.width * ratio));
    canvas.height = Math.max(1, Math.round(viewport.height * ratio));
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    const transform = ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : null;
    const task = page.render({ canvas, viewport, transform });
    state.task = task;
    await task.promise;
    if (state.scale !== currentScale || !ready) {
      state.rendering = false;
      return;
    }
    state.rendering = false;
    state.rendered = true;
    state.task = null;
    canvas.hidden = false;
    renderHighlights(n);
  } catch (err) {
    state.rendering = false;
    if (err && err.name === "RenderingCancelledException") return;
    if (state.scale !== currentScale) return;
    const message = document.createElement("div");
    message.className = "page-message";
    message.textContent = t("renderFailed");
    el.appendChild(message);
  }
}

function pageAtScroll() {
  const target = viewerEl.scrollTop + 36;
  let lo = 1;
  let hi = numPages;
  let answer = 1;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const el = pageEls[mid];
    if (!el) break;
    if (el.offsetTop <= target) {
      answer = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return answer;
}

function goToPage(n) {
  if (!ready) return;
  const page = Math.min(numPages, Math.max(1, Math.trunc(Number(n)) || 1));
  currentPage = page;
  pageNumberInput.value = String(page);
  updatePageButtons();
  const el = pageEls[page];
  if (el) {
    viewerEl.scrollTop = Math.max(0, el.offsetTop - 10);
  }
  renderPage(page);
}

function computeFitScale(mode) {
  const dims = dimsFor(currentPage) || firstPageDims;
  const availableWidth = Math.max(120, viewerEl.clientWidth - 36);
  const availableHeight = Math.max(120, viewerEl.clientHeight - 36);
  const widthScale = availableWidth / Math.max(dims.width, 1);
  if (mode === "page") {
    return Math.min(widthScale, availableHeight / Math.max(dims.height, 1));
  }
  return widthScale;
}

function setScale(scale, mode) {
  const clamped = Math.min(5, Math.max(0.25, Number(scale) || 1));
  const changed = Math.abs(clamped - currentScale) > 0.0005;
  currentScale = clamped;
  fitMode = mode || null;
  zoomLevelEl.textContent = `${Math.round(currentScale * 100)}%`;
  fitWidthBtn.classList.toggle("active", fitMode === "width");
  fitPageBtn.classList.toggle("active", fitMode === "page");
  if (changed) {
    relayoutPages();
  } else {
    const toRender = new Set(visiblePages);
    toRender.add(currentPage);
    for (const n of toRender) renderPage(n);
  }
}

function applyFit(mode) {
  if (!ready) return;
  setScale(computeFitScale(mode), mode);
}

function zoomBy(factor) {
  if (!ready) return;
  setScale(currentScale * factor, null);
}

function clearAllHighlights() {
  for (let n = 1; n <= numPages; n++) {
    const el = pageEls[n];
    if (!el) continue;
    const layer = el.querySelector(".highlights");
    if (layer) layer.replaceChildren();
  }
}

function renderHighlights(n) {
  const el = pageEls[n];
  if (!el) return;
  const layer = el.querySelector(".highlights");
  if (!layer) return;
  layer.replaceChildren();
  if (!search.query || !search.byPage.has(n) || !search.items || !pdfjsLib) return;
  const items = search.items.get(n);
  if (!items) return;
  const state = renderStates.get(n);
  if (!state || !state.rendered || state.scale !== currentScale) return;
  const scale = currentScale;
  getPage(n)
    .then((page) => {
      const current = renderStates.get(n);
      if (!current || !current.rendered || current.scale !== currentScale || currentScale !== scale) {
        return;
      }
      const viewport = page.getViewport({ scale });
      const pageMatches = search.byPage.get(n);
      if (!pageMatches) return;
      const fragment = document.createDocumentFragment();
      let activeEl = null;
      const activeMatch = search.active >= 0 ? search.matches[search.active] : null;
      for (const match of pageMatches) {
        const item = items[match.itemIndex];
        if (!item || typeof item.str !== "string") continue;
        const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
        const fontHeight = Math.hypot(tx[2], tx[3]);
        if (!(fontHeight > 0)) continue;
        const textLength = Math.max(item.str.length, 1);
        const lineWidth = Math.max(item.width * scale, 1);
        const charWidth = lineWidth / textLength;
        const span = document.createElement("span");
        const isActive = activeMatch === match;
        if (isActive) span.className = "active";
        span.style.left = `${tx[4] + charWidth * match.start}px`;
        span.style.top = `${tx[5] - fontHeight}px`;
        span.style.width = `${Math.max(charWidth * (match.end - match.start), 2)}px`;
        span.style.height = `${fontHeight * 1.15}px`;
        if (isActive) activeEl = span;
        fragment.appendChild(span);
      }
      layer.replaceChildren(fragment);
      if (activeEl && search.pendingPage === n) {
        search.pendingPage = 0;
        requestAnimationFrame(() => activeEl.scrollIntoView({ block: "center", inline: "nearest" }));
      }
    })
    .catch(() => {
      // The page failed to load; leave the highlights empty.
    });
}

function clearSearch() {
  search.seq++;
  search.query = "";
  search.matches = [];
  search.byPage = new Map();
  search.items = null;
  search.active = -1;
  search.pendingPage = 0;
  searchCountEl.textContent = "";
  updateSearchButtons();
  clearAllHighlights();
}

async function runSearch(raw) {
  const query = raw.trim();
  const seq = ++search.seq;
  if (!pdfDoc) return;
  if (!query) {
    clearSearch();
    return;
  }
  searchCountEl.textContent = t("searching");
  const lower = query.toLowerCase();
  const matches = [];
  const byPage = new Map();
  const itemsByPage = new Map();
  try {
    for (let n = 1; n <= numPages; n++) {
      if (seq !== search.seq) return;
      let page;
      try {
        page = await getPage(n);
      } catch (_) {
        continue;
      }
      const content = await page.getTextContent();
      const items = content.items.filter((item) => typeof item.str === "string");
      itemsByPage.set(n, items);
      const pageMatches = [];
      for (let i = 0; i < items.length; i++) {
        const text = items[i].str.toLowerCase();
        if (!text) continue;
        let from = 0;
        while (from <= text.length - lower.length) {
          const found = text.indexOf(lower, from);
          if (found < 0) break;
          const match = { page: n, itemIndex: i, start: found, end: found + lower.length };
          matches.push(match);
          pageMatches.push(match);
          from = found + Math.max(1, lower.length);
        }
      }
      if (pageMatches.length) byPage.set(n, pageMatches);
    }
  } catch (_) {
    if (seq !== search.seq) return;
    searchCountEl.textContent = t("noMatches");
    return;
  }
  if (seq !== search.seq) return;
  search.query = query;
  search.matches = matches;
  search.byPage = byPage;
  search.items = itemsByPage;
  search.active = matches.length > 0 ? 0 : -1;
  search.pendingPage = 0;
  clearAllHighlights();
  updateSearchButtons();
  if (matches.length === 0) {
    searchCountEl.textContent = t("noMatches");
    return;
  }
  goToMatch(0);
}

function goToMatch(index) {
  const total = search.matches.length;
  if (!total) return;
  const next = ((index % total) + total) % total;
  const previous = search.active >= 0 ? search.matches[search.active] : null;
  search.active = next;
  const match = search.matches[next];
  search.pendingPage = match.page;
  searchCountEl.textContent = `${next + 1} / ${total}`;
  updateSearchButtons();
  if (previous && previous.page !== match.page) {
    const state = renderStates.get(previous.page);
    if (state && state.rendered) renderHighlights(previous.page);
  }
  goToPage(match.page);
  const state = renderStates.get(match.page);
  if (state && state.rendered && state.scale === currentScale) {
    renderHighlights(match.page);
  } else {
    renderPage(match.page);
  }
}

function showLoadError(err) {
  ready = false;
  setToolbarEnabled(false);
  pagesEl.replaceChildren();
  pageEls = [];
  let title = t("loadFailed");
  if (err && err.name === "PasswordException") {
    title = t("password");
  } else if (err && err.name === "InvalidPDFException") {
    title = t("invalid");
  } else if (err && /invalid pdf/i.test(String(err.message || ""))) {
    title = t("invalid");
  }
  const detail = sanitizeDetail(err && err.message);
  showStatus(title, detail);
}

async function loadDocument() {
  showStatus(t("loading"), "");
  try {
    pdfjsLib = await import("./pdfjs/pdf.min.mjs");
    pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("./pdfjs/pdf.worker.min.mjs", import.meta.url).href;
    const loadingTask = pdfjsLib.getDocument({
      url: new URL("./document.pdf", import.meta.url).href,
      cMapUrl: new URL("./pdfjs/cmaps/", import.meta.url).href,
      cMapPacked: true,
      standardFontDataUrl: new URL("./pdfjs/standard_fonts/", import.meta.url).href,
      wasmUrl: new URL("./pdfjs/wasm/", import.meta.url).href,
      iccUrl: new URL("./pdfjs/iccs/", import.meta.url).href,
      isEvalSupported: false,
    });
    pdfDoc = await loadingTask.promise;
    numPages = pdfDoc.numPages;
    if (!Number.isFinite(numPages) || numPages <= 0) {
      throw new Error(t("invalid"));
    }
    const firstPage = await getPage(1);
    const firstViewport = firstPage.getViewport({ scale: 1 });
    firstPageDims = { width: firstViewport.width, height: firstViewport.height };
    pageDims.set(1, firstPageDims);
    pageCountEl.textContent = `/ ${numPages}`;
    pageNumberInput.max = String(numPages);
    buildPages();
    ready = true;
    setToolbarEnabled(true);
    currentPage = 1;
    pageNumberInput.value = "1";
    updatePageButtons();
    hideStatus();
    applyFit("width");
    renderPage(1);
    renderHighlights(1);
  } catch (err) {
    showLoadError(err);
  }
}

function wireEvents() {
  prevPageBtn.addEventListener("click", () => goToPage(currentPage - 1));
  nextPageBtn.addEventListener("click", () => goToPage(currentPage + 1));
  pageNumberInput.addEventListener("change", () => {
    const page = Number(pageNumberInput.value);
    if (!Number.isFinite(page)) {
      pageNumberInput.value = String(currentPage);
      return;
    }
    goToPage(page);
  });
  pageNumberInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      pageNumberInput.dispatchEvent(new Event("change"));
    }
  });

  zoomOutBtn.addEventListener("click", () => zoomBy(1 / 1.2));
  zoomInBtn.addEventListener("click", () => zoomBy(1.2));
  fitWidthBtn.addEventListener("click", () => applyFit("width"));
  fitPageBtn.addEventListener("click", () => applyFit("page"));

  searchInput.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => runSearch(searchInput.value), 180);
  });
  searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      clearTimeout(searchTimer);
      if (search.query !== searchInput.value.trim()) {
        runSearch(searchInput.value);
      } else if (search.matches.length > 0) {
        goToMatch(search.active + (event.shiftKey ? -1 : 1));
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      searchInput.value = "";
      clearSearch();
    }
  });
  searchPrevBtn.addEventListener("click", () => goToMatch(search.active - 1));
  searchNextBtn.addEventListener("click", () => goToMatch(search.active + 1));

  viewerEl.addEventListener(
    "scroll",
    () => {
      if (!ready || scrollRaf) return;
      scrollRaf = requestAnimationFrame(() => {
        scrollRaf = 0;
        if (!ready) return;
        const page = pageAtScroll();
        if (page !== currentPage) {
          currentPage = page;
          if (document.activeElement !== pageNumberInput) {
            pageNumberInput.value = String(page);
          }
          updatePageButtons();
        }
      });
    },
    { passive: true },
  );

  if (typeof ResizeObserver !== "undefined") {
    const resizeObserver = new ResizeObserver(() => {
      if (!ready || !fitMode) return;
      cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        if (ready && fitMode) applyFit(fitMode);
      });
    });
    resizeObserver.observe(viewerEl);
  }

  window.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f" && ready) {
      event.preventDefault();
      searchInput.focus();
      searchInput.select();
    }
  });
}

function boot() {
  applyAppearance();
  applyCopy();
  setToolbarEnabled(false);
  wireEvents();
  loadDocument().catch(showLoadError);
}

boot();
