import "@testing-library/jest-dom/vitest";

if (typeof window !== "undefined") {
  // The script in index.html defines it before the app runs (firstPaint.test.ts).
  window.showLook = () => {};
  // jsdom has no layout: a phone, unless a test says otherwise.
  window.matchMedia = ((media: string) => ({ media, matches: false, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
}
