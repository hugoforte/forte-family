import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_THEME, THEME_IDS } from "../../convex/lib/themes";
import { MODE_KEY, THEME_KEY } from "../lib/look";

// What index.html and the manifest set before the app runs: the theme, light
// or dark, its fonts, and how the app looks on a phone's home screen.

const page = new DOMParser().parseFromString(readFileSync("index.html", "utf8"), "text/html");
const manifest = JSON.parse(readFileSync("public/manifest.webmanifest", "utf8")) as { background_color: string; theme_color: string; icons: { src: string; sizes: string; purpose?: string }[] };
const theme = page.documentElement.dataset.ffTheme!;
const cssOf = (id: string) => readFileSync(`src/design/themes/${id}/${id}.css`, "utf8");
const sharedFonts = readFileSync("src/design/fonts/fonts.css", "utf8");
// The font families that a stylesheet names, without their quotes.
const familiesOf = (css: string) => [...css.matchAll(/(?:--ff-font|--ff-display|font-family): ([^;]+);/g)].flatMap(([, list]) => list.split(",").map((family) => family.trim().replace(/^(["'])(.*)\1$/, "$2")));
// Light, then dark.
const pageColorsOf = (id: string) => [...cssOf(id).matchAll(/--ff-page: (#[0-9a-f]{6});/g)].map(([, color]) => color);
const pageColors = pageColorsOf(theme);
const metas = (name: string) => [...page.querySelectorAll<HTMLMetaElement>(`meta[name="${name}"]`)];

const png = (file: string) => {
  const bytes = readFileSync(file);
  expect(bytes.subarray(1, 4).toString(), file).toBe("PNG");
  // The IHDR chunk; color type 2 or 3 has no transparency of its own.
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), colorType: bytes[25] };
};

describe("the first paint", () => {
  const scripts = [...page.querySelectorAll("script:not([src])")];

  // Runs the page's own inline script, on a copy of the page, on a device that
  // is dark or not and that kept something or nothing (null: storage is
  // blocked).
  function runOn(device: { dark: boolean; kept?: Record<string, string> | null }) {
    const doc = page.cloneNode(true) as Document;
    let changed = () => {};
    const query = { get matches() { return device.dark; }, addEventListener: (event: string, listener: () => void) => void (event === "change" && (changed = listener)) };
    const matchMedia = (text: string) => {
      expect(text).toBe("(prefers-color-scheme: dark)");
      return query;
    };
    const window: { showLook?: Window["showLook"]; readonly localStorage: Pick<Storage, "getItem"> } = {
      get localStorage() {
        if (device.kept === null) throw new DOMException("Storage is blocked", "SecurityError");
        return { getItem: (key: string) => device.kept?.[key] ?? null };
      },
    };
    new Function("window", "document", "matchMedia", scripts[0].textContent)(window, doc, matchMedia);
    return {
      doc,
      look: () => {
        const { ffTheme, theme: mode } = doc.documentElement.dataset;
        const content = (name: string) => [...new Set([...doc.querySelectorAll<HTMLMetaElement>(`meta[name="${name}"]`)].map((m) => m.content))].join();
        return { theme: ffTheme, mode, bar: content("theme-color"), scheme: content("color-scheme") };
      },
      change: (dark: boolean) => { device.dark = dark; changed(); },
      showLook: window.showLook!,
    };
  }
  const looks = (id: string, mode: "light" | "dark") => ({ theme: id, mode, bar: pageColorsOf(id)[mode === "light" ? 0 : 1], scheme: mode });

  it("has the theme of a first visit on the page as it is served", () => {
    expect(theme).toBe(DEFAULT_THEME);
  });

  it.each([[true, "dark"], [false, "light"]] as const)("is as the device is (dark: %s), and follows it", (dark, mode) => {
    const device = runOn({ dark });
    expect(device.look()).toEqual(looks(DEFAULT_THEME, mode));
    device.change(!dark);
    expect(device.look()).toEqual(looks(DEFAULT_THEME, dark ? "light" : "dark"));
  });

  it.each(THEME_IDS)("has the theme this device showed last: %s", (id) => {
    expect(runOn({ dark: true, kept: { [THEME_KEY]: id } }).look()).toEqual(looks(id, "dark"));
    expect(runOn({ dark: false, kept: { [THEME_KEY]: id } }).look()).toEqual(looks(id, "light"));
  });

  it.each(["treehouse", "constructor", ""])("is a first visit's when the theme it kept is none it knows: '%s'", (id) => {
    expect(runOn({ dark: false, kept: { [THEME_KEY]: id } }).look()).toEqual(looks(DEFAULT_THEME, "light"));
  });

  it("is light or dark as this device is set, whatever the device's own setting does", () => {
    const device = runOn({ dark: true, kept: { [MODE_KEY]: "light" } });
    expect(device.look()).toEqual(looks(DEFAULT_THEME, "light"));
    device.change(false);
    device.change(true);
    expect(device.look()).toEqual(looks(DEFAULT_THEME, "light"));
    expect(runOn({ dark: false, kept: { [MODE_KEY]: "dark" } }).look()).toEqual(looks(DEFAULT_THEME, "dark"));
    expect(runOn({ dark: false, kept: { [MODE_KEY]: "sepia" } }).look()).toEqual(looks(DEFAULT_THEME, "light"));
  });

  it("is a first visit's where storage is blocked, and still changes", () => {
    const device = runOn({ dark: true, kept: null });
    expect(device.look()).toEqual(looks(DEFAULT_THEME, "dark"));
    device.showLook({ theme: "rooms" });
    device.showLook({ mode: "light" });
    expect(device.look()).toEqual(looks("rooms", "light"));
  });

  it("is what the app shows later too, one part at a time", () => {
    const device = runOn({ dark: false, kept: { [THEME_KEY]: "rooms", [MODE_KEY]: "dark" } });
    device.showLook({ theme: "sticker-chart" });
    expect(device.look()).toEqual(looks("sticker-chart", "dark"));
    device.showLook({ mode: "device" });
    expect(device.look()).toEqual(looks("sticker-chart", "light"));
    device.change(true);
    expect(device.look()).toEqual(looks("sticker-chart", "dark"));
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

  it.each(THEME_IDS)("asks at once for the fonts of the theme it shows, and for no other's: %s", (id) => {
    const own = [...cssOf(id).matchAll(/url\("\.\/(fonts\/[^"]+)"\)/g)].map(([, file]) => `/src/design/themes/${id}/${file}`);
    const shared = [...sharedFonts.matchAll(/(font-family: [^;]+;)\s+src: url\("\.\/([^"]+)"\)/g)].flatMap(([, family, file]) => (familiesOf(cssOf(id)).includes(familiesOf(family)[0]) ? [`/src/design/fonts/${file}`] : []));
    const fonts = [...own, ...shared];
    const device = runOn({ dark: false, kept: { [THEME_KEY]: id } });
    // What is in a <template> is not in the page, and no browser asks for it.
    const preloads = [...device.doc.head.querySelectorAll<HTMLLinkElement>('link[rel="preload"]')];
    expect(preloads.map((l) => l.getAttribute("href")).sort()).toEqual(fonts.sort());
    // Without crossorigin the browser fetches a font twice.
    for (const link of preloads) expect([link.getAttribute("as"), link.hasAttribute("crossorigin")]).toEqual(["font", true]);
    // Shown again, it does not ask again.
    device.showLook({ theme: id });
    expect(device.doc.head.querySelectorAll('link[rel="preload"]')).toHaveLength(fonts.length);
  });

  it("knows a font by its name, whatever its quotes", () => {
    for (const quote of [`"`, `'`, ""]) expect(familiesOf(`--ff-font: ${quote}Atkinson Hyperlegible Next${quote}, serif;`)).toEqual(["Atkinson Hyperlegible Next", "serif"]);
  });

  it("asks for nothing from another host", () => {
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

  it("has an icon for Android to cut to its own shape, with color to every edge", () => {
    const icons = manifest.icons.filter((icon) => icon.purpose === "maskable");
    expect(icons.map((icon) => icon.sizes)).toEqual(["512x512"]);
    expect(png(path.join("public", icons[0].src))).toEqual({ width: 512, height: 512, colorType: 2 });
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
