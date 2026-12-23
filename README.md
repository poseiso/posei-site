# Posei — a watercolor study

A standalone, responsive watercolor folio for posei.me. The main content sits on one large sheet with subtly uneven cut edges, generous margins, and soft shadows. Unframed paintings bleed into the surrounding paper and neighboring washes. Built with Hugo from Markdown, with plain CSS and JavaScript, local SVG artwork, and self-hosted fonts. No theme or runtime dependencies.

## Run

```sh
hugo server
```

Open **http://localhost:1313**. It reloads as you edit.

## Write

```sh
hugo new content blog/my-post/index.md
hugo new content poems/my-poem/index.md
hugo new content art/my-piece/index.md
```

Fill in the file it creates. The entry appears in its list by date, and the newest blog post and poem appear on the home page.

- **Pictures:** put them in the entry's folder and write `![what it shows](photo.jpg)`. JPEG and PNG files are resized, converted to WebP, and stripped of metadata such as location. WebP, GIF and SVG files are published as they are.
- **Links between entries:** `[Border of Life](/poems/border-of-life/)`. A link to a missing entry, or a missing picture, stops the build.
- **Line breaks in poems:** end the line with two spaces. Leave an empty line between stanzas.
- **Thumbnail:** add `thumbnail: "leaves.webp"` for a picture in the entry's folder. Without it, the painted branch is used.
- **Not ready yet:** add `draft: true`. Preview drafts with `hugo server -D`.

The About text is `content/about.md`. Friends are in `layouts/_partials/friends.html`, and the home page is `layouts/home.html`.

Addresses from the previous site forward to their new view. They are listed in `data/redirects.toml`.

## Deploy

`.github/workflows/pages.yml` builds and publishes to GitHub Pages on every push to `main`. In the repository settings, set **Pages → Source** to **GitHub Actions**.

## Try it

- Watch the three-point pigment bloom on arrival.
- Open **Blog** or **Poems** for plain lists grouped by year.
- Use the **sun/moon control** in the header to switch between Daylight and Moonlight. The new palette blooms out of the control like ink dropped into wet paper.
- The initial theme follows your system preference. A manual choice is remembered across visits and applied before the first paint. Dark mode uses ink-colored paper, ivory type, and a separate moonlit pigment palette within the same SVG artwork.
- Hover a navigation link for a painted underline.
- Page navigation paints the next page in with watercolor in about 0.75s. A bloom opens where you pressed the link, and a few more open in dry places, with soft, scalloped edges that feather into the paper, and color bleeds slightly ahead of each one. Inside each bloom the new page soaks through translucently and builds up unevenly, like layered glazes, under fresh, granulating pigment that dries away. Every wash is different. Both page and theme transitions are click-through: another link or toggle immediately redirects the animation.
- Open **Border of Life** to preview the reading layout. Every post and poem lives on this site.
- Use **Replay the bloom** and **Pause motion** in the footer. The operating system’s reduced-motion preference disables animation automatically, including when changed while the page is open.

Hugo renders every view into one page, and `static/script.js` opens them by hash (`/#poems/border-of-life`). The transition uses a temporary, isolated visual copy of the old page; the live page remains interactive underneath. `static/wash.js` draws the wash with WebGL: a per-transition map of when the water reaches each point, and per-frame canvas masks that cross-fade the two pages with `multiply` and `plus-lighter` blending. Browsers without WebGL or `plus-lighter` switch immediately. Bloom shape and soak-in live in the shaders in `static/wash.js`; seeds and durations in `reveal()` in `static/script.js`; pigment colors are the `--wash-ink-*` properties in `static/style.css`. `static/assets/garden.svg` contains the watercolor composition. The Lora and iA Writer Quattro fonts are distributed under `static/assets/OFL.txt`.

## Browser check

Install the development-only browser tool and run the smoke check:

```sh
npm install --no-save --no-package-lock playwright
npx playwright install chromium
hugo && python3 -m http.server 4173 -d public &
node check.mjs
```

The check covers sheet margins, watercolor bleed and hover, navigation/history, real pointer clicks while page and theme washes are paused, interrupted animations, replay/pause, keyboard controls, saved and system theme preferences, reduced motion, fallbacks, and all views in both palettes at four screen widths. Set `SITE_URL` to test another server.
