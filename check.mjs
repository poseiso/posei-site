import assert from "node:assert/strict";

// Browser-only development check; the site itself has no runtime dependencies.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const browser = await chromium.launch();
const url = process.env.SITE_URL || "http://127.0.0.1:4173";
const errors = [];
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, colorScheme: "light" });
page.on("pageerror", (error) => errors.push(error.message));
page.on("response", (response) => {
  if (response.status() >= 400) errors.push(`${response.status()}: ${response.url()}`);
});
const view = (name) => page.waitForFunction((name) => document.body.dataset.view === name, name);
const settled = () => page.waitForFunction(() => !document.body.classList.contains("is-transitioning"));
const theme = (name) => page.waitForFunction((name) => document.documentElement.dataset.theme === name, name);
const themeSettled = () => page.waitForFunction(() => !document.querySelector(".reveal-wash"));
// Freeze the wash at `time` (ms) and read how much of the old page is left at viewport points: 0 gone, 255 untouched.
const oldPageLeft = (time, points) => page.evaluate(async ({ time, points }) => {
  const wash = document.querySelector(".reveal-wash");
  wash.getAnimations({ subtree: true }).forEach((animation) => { animation.pause(); animation.currentTime = time; });
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const mask = wash.querySelector(".wash-mask");
  const scale = mask.width / mask.getBoundingClientRect().width;
  const context = mask.getContext("2d");
  return points.map(([x, y]) => context.getImageData(Math.min(mask.width - 1, Math.floor(x * scale)), Math.min(mask.height - 1, Math.floor(y * scale)), 1, 1).data[0]);
}, { time, points });
const resumeWash = () => page.evaluate(() => document.querySelector(".reveal-wash")?.getAnimations({ subtree: true }).forEach((animation) => animation.play()));
const farthestCorner = ([x, y], width, height) => [[0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1]]
  .reduce((far, corner) => Math.hypot(corner[0] - x, corner[1] - y) > Math.hypot(far[0] - x, far[1] - y) ? corner : far);

try {
  await page.goto(url);
  await page.waitForFunction(() => !document.body.classList.contains("blooming"));
  assert.equal(await page.title(), "Posei — Sovereign of the Stars");
  assert.ok(await page.evaluate(() => [...document.images].filter((image) => image.loading !== "lazy").every((image) => image.complete && image.naturalWidth > 0)));
  assert.ok(await page.evaluate(() => {
    const paper = document.querySelector("#main").getBoundingClientRect();
    const content = document.querySelector('[data-page="home"]').getBoundingClientRect();
    return content.left - paper.left >= 60 && paper.right - content.right >= 60 && content.top - paper.top >= 60;
  }), "The main sheet must have generous content margins");
  const blogLink = await page.locator('nav a[href="#blog"]').boundingBox();
  const press = [blogLink.x + blogLink.width / 2, blogLink.y + blogLink.height / 2];
  await page.mouse.click(...press);
  await view("blog");
  const blend = await page.evaluate(() => [".wash-new", ".wash-old"].map((layer) => getComputedStyle(document.querySelector(layer)).mixBlendMode));
  assert.deepEqual(blend, ["multiply", "plus-lighter"], "The wash cross-fades both pages through canvas masks");
  const [touched, far] = await oldPageLeft(120, [press, farthestCorner(press, 1440, 1000)]);
  assert.ok(touched < 200 && far > 245, `The first bloom opens where the page was touched (old page left: ${touched} there, ${far} at the far corner)`);
  const grid = [];
  for (let x = 20; x < 1440; x += 40) for (let y = 20; y < 1000; y += 40) grid.push([x, y]);
  const midway = await oldPageLeft(300, grid);
  assert.ok(midway.filter((value) => value > 25 && value < 230).length > grid.length * .05, "Pages soak through in translucent washes, not a hard wipe");
  const end = await page.evaluate(() => Math.max(...document.querySelector(".reveal-wash").getAnimations({ subtree: true }).map((animation) => animation.effect.getComputedTiming().endTime)));
  assert.ok(end <= 1000, "The wash settles within a second");
  await resumeWash();
  await settled();
  for (const section of ["blog", "poems", "art"]) {
    const [listed, written] = await page.evaluate((section) => [
      [...document.querySelectorAll(`[data-page="${section}"] .entry-list a`)].map((link) => link.hash.slice(1)),
      [...document.querySelectorAll(`[data-page^="${section}/"]`)].map((entry) => entry.dataset.page),
    ], section);
    assert.ok(listed.length > 0, `${section} must not be empty`);
    assert.deepEqual(listed, written, `${section} must list every entry`);
  }
  await page.locator('[data-page="blog"] .entry-list a').first().click();
  await page.waitForFunction(() => document.body.dataset.view.startsWith("blog/"), null, { timeout: 5000 });
  await settled();
  await page.goBack();
  await view("blog");
  await settled();
  await page.goBack();
  await view("home");
  await settled();

  await page.locator('nav a[href="#poems"]').click();
  await page.waitForFunction(() => document.body.classList.contains("is-transitioning"));
  await view("poems");
  assert.equal(await page.evaluate(() => document.activeElement.id), "poems-title");
  await settled();
  await page.locator('[data-page="poems"] a[href="#poems/border-of-life"]').click();
  await view("poems/border-of-life");
  assert.ok(await page.locator(".poem-body").isVisible());
  await settled();
  await page.goBack();
  await view("poems");
  await settled();
  await page.goBack();
  await view("home");
  await settled();

  // Interrupted washes must never render a stale destination.
  await page.locator('nav a[href="#blog"]').click();
  await page.locator('nav a[href="#about"]').click();
  await view("about");
  await settled();
  assert.equal(await page.locator('[data-page]:visible').count(), 1);
  await page.locator('nav a[href="#friends"]').click();
  await page.evaluate(() => { location.hash = "main"; });
  await view("home");
  await page.waitForTimeout(1300);
  assert.equal(await page.locator("body").getAttribute("data-view"), "home");

  await page.locator("#motion").click();
  assert.equal(await page.locator("#motion").getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator(".hero-copy").evaluate((copy) => getComputedStyle(copy).animationName), "none", "Pause motion must stop the page animations");
  await page.locator('nav a[href="#blog"]').click();
  await view("blog");
  assert.equal(await page.locator("body").evaluate((body) => body.classList.contains("is-transitioning")), false);
  await page.locator("#motion").click();
  await page.locator("#replay").click();
  await view("home");
  assert.ok(await page.locator("body").evaluate((body) => body.classList.contains("blooming")));
  assert.equal(await page.evaluate(() => scrollY), 0);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForFunction(() => document.querySelector("#motion").disabled);
  assert.ok(await page.locator("#replay").isDisabled());
  assert.equal(await page.locator(".bloom-seed").first().evaluate((seed) => getComputedStyle(seed).animationName), "none");
  await page.locator('nav a[href="#friends"]').click();
  await view("friends");
  assert.equal(await page.locator(".reveal-wash").count(), 0);

  // Follow the OS until a visitor makes an explicit choice.
  await page.emulateMedia({ colorScheme: "dark" });
  await theme("dark");
  await page.emulateMedia({ colorScheme: "light" });
  await theme("light");
  assert.equal(await page.evaluate(() => localStorage.getItem("posei-theme")), null);

  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.waitForFunction(() => !document.querySelector("#motion").disabled);
  await page.locator("#theme-toggle").focus();
  await page.keyboard.press("Enter");
  await theme("dark");
  await page.waitForSelector(".reveal-wash");
  const toggle = await page.locator("#theme-toggle").boundingBox();
  const toggleCenter = [toggle.x + toggle.width / 2, toggle.y + toggle.height / 2];
  const [nearToggle, awayFromToggle] = await oldPageLeft(120, [toggleCenter, farthestCorner(toggleCenter, page.viewportSize().width, page.viewportSize().height)]);
  assert.ok(nearToggle < 200 && awayFromToggle > 245, "The new palette washes in from the theme control");
  await resumeWash();
  await themeSettled();
  assert.equal(await page.evaluate(() => document.activeElement.id), "theme-toggle");
  assert.equal(await page.locator("body").getAttribute("data-view"), "friends");
  assert.equal(await page.locator("#theme-toggle").getAttribute("aria-pressed"), "true");
  assert.equal(await page.evaluate(() => localStorage.getItem("posei-theme")), "dark");
  assert.equal(await page.locator('meta[name="theme-color"]').getAttribute("content"), "#1b1a24");
  await page.reload();
  await theme("dark");
  assert.equal(await page.locator("body").evaluate((body) => getComputedStyle(body).backgroundColor), "rgb(27, 26, 36)");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.emulateMedia({ colorScheme: "light" });
  assert.equal(await page.locator("html").getAttribute("data-theme"), "dark", "An explicit choice overrides the OS");

  // Even clicks during snapshot capture must leave the last requested theme.
  await page.evaluate(() => {
    const toggle = document.querySelector("#theme-toggle");
    toggle.click(); toggle.click(); toggle.click();
  });
  await theme("light");
  await themeSettled();
  assert.equal(await page.evaluate(() => localStorage.getItem("posei-theme")), "light");

  await page.locator("#motion").click();
  await page.locator("#theme-toggle").click();
  await theme("dark");
  assert.equal(await page.locator(".reveal-wash").count(), 0, "Pause motion also disables the theme reveal");
  await page.locator("#motion").click();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForFunction(() => document.querySelector("#motion").disabled);
  await page.goto(`${url}/#poems/border-of-life`);
  await page.evaluate(() => { scrollTo(0, 250); });
  const scrollPosition = await page.evaluate(() => scrollY);
  await page.evaluate(() => document.querySelector("#theme-toggle").click());
  await theme("light");
  assert.equal(await page.evaluate(() => scrollY), scrollPosition, "Changing theme preserves the reading position");
  assert.equal(await page.locator("body").getAttribute("data-view"), "poems/border-of-life");
  assert.equal(await page.evaluate(() => document.getAnimations().length), 0, "Reduced motion must not create a theme animation");

  await page.goto(`${url}/#art/starting-watercolor`);
  await view("art/starting-watercolor");
  await page.waitForFunction(() => document.querySelector(".art-photo img").naturalWidth > 0);

  await page.goto(`${url}/#friends`);
  await view("friends");
  const friend = page.locator(".friend-list button", { hasText: "Kitsu" });
  await friend.click();
  assert.ok(await page.locator("#friend-kitsu").isVisible(), "Pressing a friend opens their details");
  await friend.click();
  assert.ok(await page.locator("#friend-kitsu").isHidden(), "Pressing again closes them");
  assert.deepEqual(await page.locator('a[href*="posei.me/"]').evaluateAll((links) => links.map((link) => link.href)), [], "Nothing may link to the old site");
  assert.deepEqual(await page.locator('a[href^="#"]').evaluateAll((links) => links.map((link) => link.hash.slice(1)).filter((route) => route !== "main" && !document.querySelector(`[data-page="${route}"]`))), [], "Every internal link needs a page");

  const routes = await page.evaluate(() => [...document.querySelectorAll("[data-page]")].map((candidate) => candidate.dataset.page));
  await Promise.all([320, 390, 768, 1440].map(async (width) => {
    const sized = await browser.newPage({ viewport: { width, height: 844 }, reducedMotion: "reduce" });
    sized.on("pageerror", (error) => errors.push(error.message));
    await sized.goto(url);
    for (const palette of ["light", "dark"]) {
      if (await sized.locator("html").getAttribute("data-theme") !== palette) await sized.locator("#theme-toggle").click();
      for (const route of routes) {
        await sized.goto(`${url}/#${route}`);
        await sized.waitForFunction(([route, palette]) => document.body.dataset.view === route && document.documentElement.dataset.theme === palette, [route, palette]);
        assert.ok(await sized.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Horizontal overflow at ${width}px on ${route} in ${palette}`);
        assert.ok(await sized.evaluate(() => {
          const paper = document.querySelector("#main").getBoundingClientRect();
          const content = document.querySelector('[data-page]:not([hidden])').getBoundingClientRect();
          return content.left - paper.left >= 20 && paper.right - content.right >= 20;
        }), `Content must retain its paper margins at ${width}px on ${route}`);
      }
    }
    await sized.close();
  }));

  const fallback = await browser.newPage({ colorScheme: "light" });
  fallback.on("pageerror", (error) => errors.push(error.message));
  await fallback.addInitScript(() => {
    document.startViewTransition = undefined;
    Object.defineProperty(window, "localStorage", { get() { throw new DOMException("Storage unavailable", "SecurityError"); } });
  });
  await fallback.goto(`${url}/#poems`);
  await fallback.locator("#theme-toggle").click();
  await fallback.waitForFunction(() => document.documentElement.dataset.theme === "dark");
  await fallback.waitForSelector(".reveal-wash");
  await fallback.waitForFunction(() => !document.querySelector(".reveal-wash"));
  await fallback.emulateMedia({ colorScheme: "dark" });
  await fallback.emulateMedia({ colorScheme: "light" });
  assert.equal(await fallback.locator("html").getAttribute("data-theme"), "dark", "Blocked storage must still preserve the in-memory choice");
  await fallback.locator('nav a[href="#blog"]').click();
  await fallback.waitForFunction(() => document.body.dataset.view === "blog");
  await fallback.waitForFunction(() => !document.body.classList.contains("is-transitioning"));
  await fallback.close();
  // Without WebGL or plus-lighter blending, pages and palettes switch at once.
  for (const disable of [
    () => { const getContext = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (type, ...rest) { return type === "webgl" ? null : getContext.call(this, type, ...rest); }; },
    () => { const supports = CSS.supports; CSS.supports = (...query) => !String(query).includes("plus-lighter") && supports.apply(CSS, query); },
  ]) {
    const older = await browser.newPage({ colorScheme: "light" });
    older.on("pageerror", (error) => errors.push(error.message));
    await older.addInitScript(disable);
    await older.goto(`${url}/#blog`);
    await older.locator('nav a[href="#about"]').click();
    await older.waitForFunction(() => document.body.dataset.view === "about");
    await older.locator("#theme-toggle").click();
    await older.waitForFunction(() => document.documentElement.dataset.theme === "dark");
    assert.equal(await older.locator(".reveal-wash").count(), 0, "Older browsers navigate and switch palettes without the wash");
    await older.close();
  }

  // Pause the wash indefinitely: raw pointer clicks must reach both content and navigation.
  const interactive = await browser.newPage({ viewport: { width: 1440, height: 1000 }, colorScheme: "light" });
  interactive.on("pageerror", (error) => errors.push(error.message));
  await interactive.goto(`${url}/#blog`);
  await interactive.locator('nav a[href="#poems"]').click();
  await interactive.waitForSelector(".reveal-wash");
  await interactive.evaluate(() => document.querySelector(".reveal-wash").getAnimations({ subtree: true }).forEach((animation) => { animation.pause(); animation.currentTime = 350; }));
  const poemLink = await interactive.locator('[data-page="poems"] a[href="#poems/border-of-life"]').boundingBox();
  await interactive.mouse.click(poemLink.x + poemLink.width / 2, poemLink.y + poemLink.height / 2);
  await interactive.waitForFunction(() => document.body.dataset.view === "poems/border-of-life", null, { timeout: 1000 });
  await interactive.waitForFunction(() => !document.querySelector(".reveal-wash"));
  await interactive.locator("#theme-toggle").click();
  await interactive.waitForSelector(".reveal-wash");
  await interactive.evaluate(() => document.querySelector(".reveal-wash").getAnimations({ subtree: true }).forEach((animation) => { animation.pause(); animation.currentTime = 350; }));
  const aboutLink = await interactive.locator('nav a[href="#about"]').boundingBox();
  await interactive.mouse.click(aboutLink.x + aboutLink.width / 2, aboutLink.y + aboutLink.height / 2);
  await interactive.waitForFunction(() => document.body.dataset.view === "about", null, { timeout: 1000 });
  await interactive.waitForFunction(() => !document.querySelector(".reveal-wash"));
  assert.equal(await interactive.locator('[data-page]:visible').count(), 1);
  await interactive.close();

  await page.goto(`${url}/#poems/border-of-life`);
  assert.ok(await page.locator(".poem-body").isVisible(), "Deep links must render on initial load");
  assert.deepEqual(errors, [], "No JavaScript errors or failed assets");
  console.log("Passed: watercolor bloom wash, real clicks during paused page/theme reveals, interruption, navigation/history, motion controls, persistence, reduced motion, fallbacks, and all views in both themes at 320/390/768/1440px.");
} finally {
  await browser.close();
}
