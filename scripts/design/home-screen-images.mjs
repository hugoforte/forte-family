// Draws the pictures a phone takes when ForteFamily is added to its home
// screen, from public/icon.svg and the theme's page colors: the icon, for an
// iPhone and for Android, and a start screen for each size of iPhone, light
// and dark. Prints the <link> lines for index.html. firstPaint.test.ts checks
// that they agree.
//
//   node scripts/design/home-screen-images.mjs
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const PUBLIC = path.resolve("public");
const THEME = "sticker-chart";

// Width and height in points, and pixels to a point. iOS shows a start screen
// only when it is exactly as large as the screen.
const IPHONES = [
  [375, 667, 2], // SE (2nd and 3rd), 8
  [414, 896, 2], // XR, 11
  [375, 812, 3], // X, XS, 11 Pro, 12 mini, 13 mini
  [414, 896, 3], // XS Max, 11 Pro Max
  [390, 844, 3], // 12, 13, 14, 16e
  [428, 926, 3], // 12 and 13 Pro Max, 14 Plus
  [393, 852, 3], // 14 Pro, 15, 15 Pro, 16
  [430, 932, 3], // 14 Pro Max, 15 Plus and Pro Max, 16 Plus
  [402, 874, 3], // 16 Pro, 17, 17 Pro
  [420, 912, 3], // Air
  [440, 956, 3], // 16 Pro Max, 17 Pro Max
];

const css = readFileSync(`src/design/themes/${THEME}/${THEME}.css`, "utf8");
const [light, dark] = [...css.matchAll(/--ff-page: (#[0-9a-f]{6});/g)].map(([, color]) => color);
const icon = readFileSync(path.join(PUBLIC, "icon.svg"), "utf8");

const browser = await chromium.launch();

async function draw(file, { width, height, density, background, svg, size }) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: density });
  await page.setContent(`<style>body{margin:0;height:100vh;display:grid;place-items:center;background:${background}}svg{width:${size}px;height:${size}px}</style>${svg}`);
  await page.screenshot({ path: path.join(PUBLIC, file) });
  await page.close();
}

// iOS rounds the icon's corners itself, so its color fills the square.
const square = icon.replace(/ rx="\d+"/, "");
await draw("apple-touch-icon.png", { width: 180, height: 180, density: 1, background: "#ffffff", svg: square, size: 180 });
// Android cuts it to a shape of its own, as small as a circle of 80% of its
// width: the picture stands inside that, on more of its color.
const [, color] = /<rect[^>]* fill="(#[0-9a-f]{6})"/.exec(icon);
await draw("icon-maskable.png", { width: 512, height: 512, density: 1, background: color, svg: square, size: 410 });

mkdirSync(path.join(PUBLIC, "start"), { recursive: true });
for (const [width, height, density] of IPHONES) {
  for (const [mode, background] of [["light", light], ["dark", dark]]) {
    const file = `start/${width}x${height}@${density}-${mode}.png`;
    await draw(file, { width, height, density, background, svg: icon, size: 112 });
    console.log(`    <link rel="apple-touch-startup-image" media="(device-width: ${width}px) and (device-height: ${height}px) and (-webkit-device-pixel-ratio: ${density}) and (orientation: portrait) and (prefers-color-scheme: ${mode})" href="/${file}" />`);
  }
}
await browser.close();
