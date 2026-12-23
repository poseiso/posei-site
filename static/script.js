const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const body = document.body;
const pages = [...document.querySelectorAll("[data-page]")];
const motionButton = document.querySelector("#motion");
const replayButton = document.querySelector("#replay");
const status = document.querySelector("#motion-status");
const root = document.documentElement;
const themeButton = document.querySelector("#theme-toggle");
const titles = Object.fromEntries(pages.map((page) => [page.dataset.page, page.dataset.title]));

let manuallyPaused = false;
let navigation = 0;
let bloomTimer;
let kitsuTimer;
let activeWash;
let lastPress = null;
let requestedTheme = root.dataset.theme;
const motionOff = () => reducedMotion.matches || manuallyPaused;

// Cached snapshot helpers so transitions don't re-parse CSS or re-allocate 2D canvases.
let snapshotSheet;
let snapshotCssText;
let customProps;
const reusableCanvases = new Map();

function getCustomProps(palette) {
  if (!customProps) {
    customProps = [];
    for (const property of palette) {
      if (property.startsWith("--")) customProps.push(property);
    }
  }
  return customProps;
}

function attachSnapshotStyles(shadow) {
  if (snapshotCssText === undefined) {
    snapshotCssText = [...document.styleSheets].map((sheet) => [...sheet.cssRules].map((rule) => rule.cssText).join("\n")).join("\n")
      + "\n*, *::before, *::after { animation: none !important; transition: none !important; pointer-events: none !important; }";
    if ("adoptedStyleSheets" in shadow && typeof CSSStyleSheet === "function") {
      try {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(snapshotCssText);
        snapshotSheet = sheet;
      } catch {
        snapshotSheet = null;
      }
    }
  }
  if (snapshotSheet) {
    shadow.adoptedStyleSheets = [snapshotSheet];
  } else {
    const styles = document.createElement("style");
    styles.textContent = snapshotCssText;
    shadow.append(styles);
  }
}

// Clone only the visible layout shell and active view, skipping hidden pages and their media.
function cloneVisibleBody() {
  const clone = body.cloneNode(false);
  const shell = document.querySelector(".site-shell");
  if (!shell) return body.cloneNode(true);
  const shellClone = shell.cloneNode(false);
  for (const child of shell.children) {
    if (child.id === "main") {
      const mainClone = child.cloneNode(false);
      for (const node of child.children) {
        if (!node.hasAttribute("data-page") || !node.hidden) mainClone.append(node.cloneNode(true));
      }
      shellClone.append(mainClone);
    } else if (!child.hidden) {
      shellClone.append(child.cloneNode(true));
    }
  }
  clone.append(shellClone);
  return clone;
}

function applyTheme() {
  root.dataset.theme = requestedTheme;
  const dark = requestedTheme === "dark";
  themeButton.setAttribute("aria-pressed", String(dark));
  themeButton.title = dark ? "Switch to daylight" : "Switch to moonlight";
  themeButton.querySelector(".theme-label").textContent = dark ? "Moonlight" : "Daylight";
  document.querySelector('meta[name="theme-color"]').content = getComputedStyle(root).getPropertyValue("--paper").trim();
}

function cancelReveal() {
  if (!activeWash) return;
  activeWash.getAnimations({ subtree: true }).forEach((animation) => animation.cancel());
  activeWash.remove();
  activeWash = null;
}

// Created on first use; null where WebGL or plus-lighter blending is missing.
let washRenderer;
function washReady() {
  if (washRenderer === undefined) {
    washRenderer = CSS.supports("mix-blend-mode", "plus-lighter") && typeof createWashRenderer === "function" ? createWashRenderer() : null;
  }
  return washRenderer;
}

// The first bloom opens where the page was touched; later ones find the driest paper.
function washSeeds(origin, width, height) {
  const start = origin || { x: width * (0.25 + Math.random() * 0.5), y: height * (0.25 + Math.random() * 0.4) };
  const far = Math.max(...[[0, 0], [width, 0], [0, height], [width, height]].map(([x, y]) => Math.hypot(x - start.x, y - start.y)));
  const pace = 0.8 / far;
  const seeds = [[start.x, start.y, 0, pace]];
  for (let bloom = 0; bloom < 3; bloom++) {
    let best;
    let widest = -1;
    for (let attempt = 0; attempt < 12; attempt++) {
      const x = width * (0.06 + Math.random() * 0.88);
      const y = height * (0.06 + Math.random() * 0.88);
      const gap = Math.min(...seeds.map(([seedX, seedY]) => Math.hypot(x - seedX, y - seedY)));
      if (gap > widest) [widest, best] = [gap, [x, y]];
    }
    seeds.push([...best, 0.12 + bloom * 0.07 + Math.random() * 0.08, pace * (0.85 + Math.random() * 0.3)]);
  }
  // Scale time so the last dry spot is reached at about 0.85, however the blooms fell.
  let latest = 0;
  const stepX = width / 24;
  const stepY = height / 16;
  for (let x = 0; x <= width; x += stepX) {
    for (let y = 0; y <= height; y += stepY) {
      let earliest = Infinity;
      for (let i = 0; i < seeds.length; i++) {
        const [seedX, seedY, delay, speed] = seeds[i];
        const t = delay + Math.hypot(x - seedX, y - seedY) * speed;
        if (t < earliest) earliest = t;
      }
      if (earliest > latest) latest = earliest;
    }
  }
  return { seeds: seeds.flat(), spread: 0.85 / Math.max(latest, 1e-3) };
}

function washInks(palette) {
  const rgb = (name) => {
    const hex = palette.getPropertyValue(name).trim().replace("#", "");
    const full = hex.length === 3 ? [...hex].map((digit) => digit + digit).join("") : hex;
    return [0, 2, 4].map((offset) => parseInt(full.slice(offset, offset + 2), 16) / 255);
  };
  return { uInkA: rgb("--wash-ink-a"), uInkB: rgb("--wash-ink-b"), uInkC: rgb("--wash-ink-c"), uInkEdge: rgb("--wash-ink-edge") };
}

function washCanvas(className, parent, source) {
  let entry = reusableCanvases.get(className);
  if (!entry) {
    const canvas = document.createElement("canvas");
    canvas.className = className;
    entry = { canvas, context: canvas.getContext("2d", { alpha: false }) };
    reusableCanvases.set(className, entry);
  }
  if (entry.canvas.width !== source.width) entry.canvas.width = source.width;
  if (entry.canvas.height !== source.height) entry.canvas.height = source.height;
  parent.append(entry.canvas);
  return entry.context;
}

async function reveal(update, { origin, pigment = 1, duration = 760 } = {}) {
  cancelReveal();
  const renderer = motionOff() ? null : washReady();
  if (!renderer) return update();
  const width = root.clientWidth;
  const height = root.clientHeight;
  renderer.prepare({
    width, height,
    scale: Math.min(0.4, 560 / Math.max(width, height, 1)),
    ...washSeeds(origin, width, height),
    random: [0, 1, 2, 3].map(() => Math.random() * 100),
    stroke: (Math.random() - 0.5) * 1.2,
  });

  const wash = document.createElement("div");
  wash.className = "reveal-wash";
  wash.inert = true;
  wash.setAttribute("aria-hidden", "true");
  renderer.canvas.className = "wash-layer wash-new";
  wash.append(renderer.canvas);

  // An isolated visual copy of the old page keeps the real one available for hit testing.
  const oldLayer = document.createElement("div");
  oldLayer.className = "wash-layer wash-old";
  const palette = getComputedStyle(root);
  for (const property of getCustomProps(palette)) {
    oldLayer.style.setProperty(property, palette.getPropertyValue(property));
  }
  oldLayer.style.colorScheme = palette.colorScheme;
  const snapshot = document.createElement("div");
  snapshot.className = "wash-snapshot";
  const shadow = snapshot.attachShadow({ mode: "closed" });
  attachSnapshotStyles(shadow);
  const oldPage = cloneVisibleBody();
  oldPage.dataset.theme = root.dataset.theme;
  oldPage.style.width = `${width}px`;
  oldPage.style.translate = `0 ${-scrollY}px`;
  shadow.append(oldPage);
  oldLayer.append(snapshot);
  wash.append(oldLayer);

  update();
  // Pigment follows the palette being revealed.
  const dark = root.dataset.theme === "dark";
  const inks = washInks(getComputedStyle(root));
  renderer.begin({ dark, pigment, inks });
  const oldMask = washCanvas("wash-mask", oldLayer, renderer.canvas);
  const glow = dark ? washCanvas("wash-glow", oldLayer, renderer.canvas) : null;
  const paint = (time) => {
    renderer.draw({ time, mode: 1 });
    oldMask.drawImage(renderer.canvas, 0, 0);
    if (glow) {
      renderer.draw({ time, mode: 2 });
      glow.drawImage(renderer.canvas, 0, 0);
    }
    renderer.draw({ time, mode: 0 });
  };
  paint(0);
  body.append(wash);
  activeWash = wash;

  // A Web Animation is the clock, so the wash can be paused, scrubbed or cancelled like any other.
  const clock = oldLayer.animate({ opacity: [1, 1] }, { duration });
  let painted = 0;
  const tick = () => {
    if (activeWash !== wash) return;
    const progress = clock.effect.getComputedTiming().progress ?? 1;
    if (progress !== painted) paint(painted = progress);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  await clock.finished.catch(() => {});
  if (activeWash === wash) cancelReveal();
}

function changeTheme(theme) {
  requestedTheme = theme;
  const rect = themeButton.getBoundingClientRect();
  reveal(applyTheme, { origin: { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }, pigment: 0.6, duration: 700 });
}

themeButton.addEventListener("click", () => {
  savedTheme = requestedTheme === "dark" ? "light" : "dark";
  try { localStorage.setItem("posei-theme", savedTheme); } catch { /* Keep the in-memory preference. */ }
  changeTheme(savedTheme);
  status.textContent = savedTheme === "dark" ? "Moonlight theme." : "Daylight theme.";
});
systemTheme.addEventListener("change", () => {
  if (!savedTheme) changeTheme(systemTheme.matches ? "dark" : "light");
});

function updateMotion() {
  body.classList.toggle("motion-paused", motionOff());
  motionButton.setAttribute("aria-pressed", String(motionOff()));
  motionButton.textContent = reducedMotion.matches ? "Reduced motion" : manuallyPaused ? "Resume motion" : "Pause motion";
  motionButton.disabled = reducedMotion.matches;
  replayButton.disabled = motionOff();
  if (motionOff()) {
    body.classList.remove("blooming");
    cancelReveal();
  }
}

function bloom() {
  clearTimeout(bloomTimer);
  const wasBlooming = body.classList.contains("blooming");
  body.classList.remove("blooming");
  if (motionOff()) return;
  if (wasBlooming) void body.offsetWidth;
  body.classList.add("blooming");
  bloomTimer = setTimeout(() => body.classList.remove("blooming"), 3300);
}

function showPage(route, focus) {
  const page = pages.find((page) => page.dataset.page === route);
  pages.forEach((candidate) => { candidate.hidden = candidate !== page; });
  body.dataset.view = route;
  document.title = `Posei — ${titles[route]}`;
  document.querySelectorAll("nav a").forEach((link) => {
    if (link.hash.slice(1) === route.split("/")[0]) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  if (focus) {
    window.scrollTo({ top: 0, behavior: "instant" });
    (page.querySelector("h1") || document.querySelector("#main")).focus({ preventScroll: true });
  }
}

async function navigate(focus = true) {
  // Hugo renders every view into this one page; the hash picks which is open.
  const hash = location.hash.slice(1);
  const current = ++navigation;
  cancelReveal();
  body.classList.remove("is-transitioning");
  // Ordinary in-page anchors keep native scrolling and never start a page wash.
  if (hash === "main") {
    if (body.dataset.view !== "home") showPage("home", false);
    document.getElementById(hash)?.scrollIntoView({ behavior: motionOff() ? "instant" : "smooth" });
    return;
  }
  const route = Object.hasOwn(titles, hash) ? hash : "home";
  if (route === body.dataset.view) return showPage(route, focus);

  if (motionOff() || !focus) {
    showPage(route, focus);
    return;
  }

  const origin = lastPress && performance.now() - lastPress.time < 800 ? lastPress : undefined;
  lastPress = null;
  body.classList.add("is-transitioning");
  await reveal(() => {
    if (current === navigation) showPage(route, focus);
  }, { origin });
  if (current === navigation) body.classList.remove("is-transitioning");
}

motionButton.addEventListener("click", () => {
  manuallyPaused = !manuallyPaused;
  updateMotion();
  status.textContent = manuallyPaused ? "Motion paused." : "Motion resumed.";
});
reducedMotion.addEventListener("change", updateMotion);
replayButton.addEventListener("click", () => {
  if (motionOff()) return;
  navigation++;
  cancelReveal();
  body.classList.remove("is-transitioning");
  if (body.dataset.view !== "home" || location.hash !== "#home") {
    history.pushState(null, "", "#home");
    showPage("home", false);
  }
  window.scrollTo({ top: 0, behavior: "instant" });
  bloom();
  status.textContent = "Replaying the watercolor bloom.";
});
// Remember where a page link was pressed, so its wash can flow from there.
document.addEventListener("click", (event) => {
  const link = event.target.closest?.('a[href^="#"]');
  if (!link) return;
  const rect = link.getBoundingClientRect();
  const pointer = event.detail > 0;
  lastPress = {
    x: pointer ? event.clientX : rect.x + rect.width / 2,
    y: pointer ? event.clientY : rect.y + rect.height / 2,
    time: performance.now(),
  };
}, true);
window.addEventListener("hashchange", () => navigate());

// Compile the shaders while the visitor reads, so the first wash starts at once.
(window.requestIdleCallback || setTimeout)(() => {
  if (motionOff() || !washReady()) return;
  washRenderer.prepare({ width: 32, height: 32, scale: 1, seeds: [16, 16, 0, 0.02, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], random: [0, 0, 0, 0], stroke: 0 });
  washRenderer.draw({ mode: 0, time: 0.5, dark: false, pigment: 1, inks: washInks(getComputedStyle(root)) });
});

const friendButtons = [...document.querySelectorAll(".friend-list button")];
const kitsuPanel = document.getElementById("friend-kitsu");
friendButtons.forEach((button) => {
  button.addEventListener("click", () => {
    // One friend at a time; pressing the open one closes it.
    friendButtons.forEach((other) => {
      const open = other === button && button.getAttribute("aria-expanded") === "false";
      other.setAttribute("aria-expanded", String(open));
      const panel = document.getElementById(other.getAttribute("aria-controls"));
      panel.hidden = !open;
      if (panel === kitsuPanel) {
        clearTimeout(kitsuTimer);
        panel.classList.remove("blooming");
        if (open && !motionOff()) {
          panel.classList.add("blooming");
          kitsuTimer = setTimeout(() => panel.classList.remove("blooming"), 3000);
        }
      }
    });
  });
});

applyTheme();
themeButton.hidden = false;
updateMotion();
navigate(false);
if (body.dataset.view === "home") bloom();
