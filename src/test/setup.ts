import "@testing-library/jest-dom/vitest";

// The script in index.html defines it before the app runs (firstPaint.test.ts).
if (typeof window !== "undefined") window.showLook = () => {};
