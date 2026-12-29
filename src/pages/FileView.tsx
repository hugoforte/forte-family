import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAction } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import { userMessage } from "../lib/errors";
import { openFile, prepare, type FileBytes, type OpenedFile } from "../lib/files";
import { LoadAgain } from "./LoadAgain";

// A file of Health on the page. Its bytes are held here alone: they are let go
// when the page goes, or another file takes its place.
export type ShownFile = { bytes?: FileBytes; opened?: OpenedFile; error?: string; retry: () => void };

// Convex ends a connection that brings nothing whole for a minute, so 5 MB need
// about 1 Mbit/s. And an app that stayed open while a new version came no longer
// finds its own part that draws a PDF.
const COULD_NOT_LOAD = "The file could not load. A large one needs a good connection. If it goes on like this, close the app and open it again.";

// `of` names the file: another one is read anew.
function useFile(of: unknown, read: () => Promise<FileBytes>): ShownFile {
  const [shown, setShown] = useState<{ bytes?: FileBytes; opened?: OpenedFile; error?: string }>({});
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let isGone = false;
    let opened: OpenedFile | undefined;
    setShown({});
    void (async () => {
      try {
        const bytes = await read();
        if (isGone) return;
        opened = await openFile(bytes);
        if (isGone) opened.close();
        else setShown({ bytes, opened });
      } catch (err) {
        if (isGone) return;
        if (!(err instanceof ConvexError)) console.error("A file could not load:", err);
        setShown({ error: err instanceof ConvexError ? userMessage(err) : COULD_NOT_LOAD });
      }
    })();
    return () => {
      isGone = true;
      opened?.close();
    };
  }, [of, tries]);
  return { ...shown, retry: () => setTries((n) => n + 1) };
}

// The file of a Health Document, asked for anew each time a page shows it.
export function useKeptFile(documentId: string): ShownFile {
  const read = useAction(api.health.file);
  return useFile(documentId, () => read({ documentId }));
}

// That of a report which another Member shares, by the share alone.
export function useSharedFile(shareId: string): ShownFile {
  const read = useAction(api.health.sharedFile);
  return useFile(shareId, () => read({ shareId }));
}

// One that the Member picked, as it would be kept.
export const usePickedFile = (file: File): ShownFile => useFile(file, () => prepare(file));

// How large a page can be shown: once as wide as its column, and more
// (.doc-page in parts.css).
const ZOOMS = 4;

// One page of the file at a time, as wide as its column, or larger and then
// scrolled within it. `onSeen` once the first page is drawn. It has no width
// while something around it hides it, which `isShown` says.
export function FileView({
  file: { opened, error, retry },
  label,
  canRetry = true,
  canSave = true,
  isShown = true,
  onSeen,
}: {
  file: ShownFile;
  label: string;
  canRetry?: boolean;
  // Whether the page around it offers a copy.
  canSave?: boolean;
  isShown?: boolean;
  onSeen?: () => void;
}) {
  if (error !== undefined) {
    return (
      <div className="doc-file">
        <p role="alert" className="refusal">{error}</p>
        {canRetry && (
          <button type="button" onClick={retry} className="btn btn-secondary btn-inline">
            Try again
          </button>
        )}
        {/* Without a connection the page would not come back. */}
        <LoadAgain said={error === COULD_NOT_LOAD ? null : error} />
      </div>
    );
  }
  if (!opened) return <p role="status" className="meta">Opening the file…</p>;
  return <Pages opened={opened} label={label} canSave={canSave} isShown={isShown} onSeen={onSeen} />;
}

// Draws a whole page again, as wide as `shown` is on this screen: a browser that
// makes a large canvas small itself leaves small print ragged.
function fit(whole: HTMLCanvasElement, shown: HTMLCanvasElement) {
  const width = Math.min(whole.width, Math.round(shown.clientWidth * window.devicePixelRatio));
  if (width === 0) return;
  shown.width = width;
  shown.height = Math.max(1, Math.round((whole.height * width) / whole.width));
  const pen = shown.getContext("2d")!;
  pen.imageSmoothingQuality = "high";
  pen.drawImage(whole, 0, 0, shown.width, shown.height);
}

function Pages({ opened, label, canSave, isShown, onSeen }: { opened: OpenedFile; label: string; canSave: boolean; isShown: boolean; onSeen?: () => void }) {
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(0);
  const [drawn, setDrawn] = useState<{ page: number; text: string } | { page: number; failed: true } | null>(null);
  // The whole page is what a printer gets.
  const whole = useRef<HTMLCanvasElement>(null);
  const shown = useRef<HTMLCanvasElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const seen = useRef(onSeen);
  seen.current = onSeen;

  useEffect(() => {
    const drawing = new AbortController();
    const { signal } = drawing;
    paper.current?.scrollTo?.(0, 0);
    opened.draw(page, whole.current!, signal).then(
      (text) => {
        if (signal.aborted) return;
        setDrawn({ page, text });
        seen.current?.();
      },
      (err: unknown) => {
        if (signal.aborted) return;
        console.error("A page of a file could not be drawn:", err);
        setDrawn({ page, failed: true });
      },
    );
    return () => drawing.abort();
  }, [opened, page]);

  const isDrawn = drawn?.page === page;
  useLayoutEffect(() => {
    if (!isDrawn) return;
    const again = () => fit(whole.current!, shown.current!);
    again();
    window.addEventListener("resize", again);
    return () => window.removeEventListener("resize", again);
  }, [isDrawn, page, zoom, isShown]);
  const failed = isDrawn && "failed" in drawn;
  const text = isDrawn && "text" in drawn ? drawn.text : "";
  const ofPages = opened.pages > 1 ? `Page ${page} of ${opened.pages}` : "";
  const name = ofPages === "" ? label : `${label}, page ${page} of ${opened.pages}`;
  return (
    <div role="group" aria-label={label} className="doc-file">
      <div className="doc-tools">
        {opened.pages > 1 && (
          <>
            <button type="button" aria-disabled={page === 1} onClick={() => setPage(Math.max(1, page - 1))} className="btn btn-secondary">
              Previous <span className="sr-only">page</span>
            </button>
            <button type="button" aria-disabled={page === opened.pages} onClick={() => setPage(Math.min(opened.pages, page + 1))} className="btn btn-secondary">
              Next <span className="sr-only">page</span>
            </button>
            <p role="status" className="meta">{ofPages}</p>
          </>
        )}
        <div className="doc-zoom">
          <button type="button" aria-label="Show the page smaller" aria-disabled={zoom === 0} onClick={() => setZoom(Math.max(0, zoom - 1))} className="btn btn-secondary">
            <span aria-hidden="true">−</span>
          </button>
          <button type="button" aria-label="Show the page larger" aria-disabled={zoom === ZOOMS - 1} onClick={() => setZoom(Math.min(ZOOMS - 1, zoom + 1))} className="btn btn-secondary">
            <span aria-hidden="true">+</span>
          </button>
        </div>
      </div>
      {failed && <p role="alert" className="refusal">This page could not be drawn.{canSave && " Save a copy to see it in another app."}</p>}
      {/* Takes the focus, so that the arrow keys scroll it. */}
      <div ref={paper} role="region" aria-label={name} aria-busy={!isDrawn} tabIndex={0} data-zoom={zoom} className={`doc-page ${failed ? "hidden" : ""}`}>
        <canvas ref={whole} aria-hidden="true" className="doc-whole" />
        {/* Until this page is drawn it holds the one before, whose numbers must not stand under this one's. */}
        <canvas ref={shown} role="img" aria-label={text === "" ? name : `${name}, with its words below`} className={isDrawn ? "" : "invisible"} />
        {!isDrawn && <p className="doc-wait meta">Drawing the page…</p>}
        {text !== "" && <p className="sr-only">{text}</p>}
      </div>
    </div>
  );
}
