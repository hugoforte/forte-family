import "@testing-library/jest-dom/vitest";

// Dates as an American device writes them, whatever this one's language is.
for (const name of ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"] as const) {
  const format = Date.prototype[name];
  Date.prototype[name] = function (this: Date, locale?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    return format.call(this, locale ?? "en-US", options);
  };
}

if (typeof window !== "undefined") {
  // The script in index.html defines it before the app runs (firstPaint.test.ts).
  window.showLook = () => {};
  // jsdom has no layout: a phone, unless a test says otherwise.
  window.matchMedia = ((media: string) => ({ media, matches: false, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
}
