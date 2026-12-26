import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

// What index.html and the manifest set before the app runs: the theme, light
// or dark, its fonts, and how the app looks on a phone's home screen.

const page = new DOMParser().parseFromString(readFileSync("index.html", "utf8"), "text/html");
const manifest = JSON.parse(readFileSync("public/manifest.webmanifest", "utf8")) as { background_color: string; theme_color: string; icons: { src: string; sizes: string }[] };
const theme = page.documentElement.dataset.ffTheme!;
const css = readFileSync(`src/design/themes/${theme}/${theme}.css`, "utf8");
const pageColors = [...css.matchAll(/--ff-page: (#[0-9a-f]{6});/g)].map(([, color]) => color);
const metas = (name: string) => [...page.querySelectorAll<HTMLMetaElement>(`meta[name="${name}"]`)];

const png = (file: string) => {
  const bytes = readFileSync(file);
  expect(bytes.subarray(1, 4).toString(), file).toBe("PNG");
  // The IHDR chunk; color type 2 or 3 has no transparency of its own.
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), colorType: bytes[25] };
};

describe("the first paint", () => {
  const scripts = [...page.querySelectorAll("script:not([src])")];

  afterEach(() => {
    delete document.documentElement.dataset.theme;
  });

  // Runs the page's own inline script on a device that is dark or not.
  function runOn(device: { dark: boolean }) {
    let changed = () => {};
    const query = { get matches() { return device.dark; }, addEventListener: (event: string, listener: () => void) => void (event === "change" && (changed = listener)) };
    const matchMedia = (text: string) => {
      expect(text).toBe("(prefers-color-scheme: dark)");
      return query;
    };
    new Function("matchMedia", scripts[0].textContent)(matchMedia);
    return { change: (dark: boolean) => { device.dark = dark; changed(); } };
  }

  it("has the theme on the page as it is served", () => {
    expect(theme).toBe("sticker-chart");
  });

  it.each([[true, "dark"], [false, "light"]])("is as the device is (dark: %s), and follows it", (dark, mode) => {
    const device = runOn({ dark });
    expect(document.documentElement.dataset.theme).toBe(mode);
    device.change(!dark);
    expect(document.documentElement.dataset.theme).toBe(dark ? "light" : "dark");
  });

  it("is decided before the app's own script and stylesheet, which may come late", () => {
    expect(scripts).toHaveLength(1);
    expect(scripts[0].parentElement).toBe(page.head);
    expect(scripts[0].hasAttribute("type")).toBe(false);
    const app = page.querySelector("script[src]")!;
    expect(scripts[0].compareDocumentPosition(app) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("lets the browser paint its own blank page light or dark", () => {
    expect(metas("color-scheme").map((m) => m.content)).toEqual(["light dark"]);
  });

  it("asks for the theme's fonts at once, and for nothing from another host", () => {
    const fonts = [...css.matchAll(/url\("\.\/(fonts\/[^"]+)"\)/g)].map(([, file]) => `/src/design/themes/${theme}/${file}`);
    const preloads = [...page.querySelectorAll<HTMLLinkElement>('link[rel="preload"]')];
    expect(preloads.map((l) => l.getAttribute("href")).sort()).toEqual(fonts.sort());
    // Without crossorigin the browser fetches a font twice.
    for (const link of preloads) expect([link.getAttribute("as"), link.hasAttribute("crossorigin")]).toEqual(["font", true]);
    for (const el of page.querySelectorAll("[href], [src]")) expect(el.getAttribute("href") ?? el.getAttribute("src")).toMatch(/^\/[^/]/);
  });
});

describe("the app on a home screen", () => {
  it("has a status bar in the color of the page", () => {
    expect(metas("theme-color").map((m) => [m.getAttribute("media"), m.content])).toEqual([
      ["(prefers-color-scheme: light)", pageColors[0]],
      ["(prefers-color-scheme: dark)", pageColors[1]],
    ]);
    expect([manifest.theme_color, manifest.background_color]).toEqual([pageColors[0], pageColors[0]]);
    // "black-translucent" would put white words on light paper.
    expect(metas("apple-mobile-web-app-status-bar-style").map((m) => m.content)).toEqual(["default"]);
  });

  it("has an icon that fills its square, as iOS rounds the corners itself", () => {
    const icon = page.querySelector('link[rel="apple-touch-icon"]')!.getAttribute("href")!;
    expect(png(path.join("public", icon))).toEqual({ width: 180, height: 180, colorType: 2 });
    for (const { src } of manifest.icons) expect(existsSync(path.join("public", src)), src).toBe(true);
  });

  it("has a start screen for each iPhone, light and dark, as large as its screen", () => {
    const links = [...page.querySelectorAll<HTMLLinkElement>('link[rel="apple-touch-startup-image"]')];
    const seen = links.map((link) => {
      const [, width, height, density, mode] = /^\(device-width: (\d+)px\) and \(device-height: (\d+)px\) and \(-webkit-device-pixel-ratio: (\d)\) and \(orientation: portrait\) and \(prefers-color-scheme: (light|dark)\)$/.exec(link.media)!;
      expect(png(path.join("public", link.getAttribute("href")!)), link.media).toMatchObject({ width: Number(width) * Number(density), height: Number(height) * Number(density) });
      return `${width}x${height}@${density} ${mode}`;
    });
    expect(new Set(seen).size).toBe(seen.length);
    const sizes = new Set(seen.map((s) => s.split(" ")[0]));
    expect(seen).toHaveLength(2 * sizes.size);
    // An iPhone SE, 13 mini, 15, 16 Pro and 16 Pro Max.
    for (const size of ["375x667@2", "375x812@3", "393x852@3", "402x874@3", "440x956@3"]) expect(sizes).toContain(size);
  });
});
