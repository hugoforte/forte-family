import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { pagesOf, type Measured, type Piece, type Section } from "../lib/summary";

// What tells whose paper it is, on every page of it.
export type Head = { name: string; isChild: boolean; isShared: boolean; at: number };

// The most a doctor gets to read before a Visit.
export const MAX_PAGES = 3;
// How high the words of a page are. A4 is wider and US Letter is shorter, so a
// page is as wide as the one and as high as the other can have it, also within
// the margins of a browser that does not take "@page sheet" (parts.css).
const PAGE_MM = 241;
const PX_PER_MM = 96 / 25.4;
// With its year: a paper is found again years later.
const madeOn = (at: number) => new Date(at).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });

// Where the pages of these sections end, by their heights on paper. Null until
// they were measured.
function usePages(sections: Section[]): [React.RefObject<HTMLDivElement | null>, Piece[][] | null] {
  const measure = useRef<HTMLDivElement>(null);
  const [pages, setPages] = useState<Piece[][] | null>(null);
  useLayoutEffect(() => {
    function look() {
      const highs = (selector: string, of: Element) => [...of.querySelectorAll(selector)].map((el) => el.getBoundingClientRect().height);
      const all = [...measure.current!.querySelectorAll("[data-section]")].map((section): Measured => {
        const rows = highs("[data-row]", section);
        return { head: section.getBoundingClientRect().height - rows.reduce((sum, high) => sum + high, 0), rows };
      });
      const [head] = highs("[data-head]", measure.current!);
      const next = pagesOf(all, PAGE_MM * PX_PER_MM - head);
      setPages((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
    }
    look();
    // Larger or smaller text in the browser's own settings.
    window.addEventListener("resize", look);
    window.addEventListener("beforeprint", look);
    return () => {
      window.removeEventListener("resize", look);
      window.removeEventListener("beforeprint", look);
    };
  }, [sections]);
  return [measure, pages];
}

// The paper as it will be printed: on the page to look at, and beside the app
// for the printer, which gets nothing else. With more than `most` pages there is
// none, and `children` hears how many there would be.
export function SummaryPaper({ head, sections, most, children }: { head: Head; sections: Section[]; most: number; children: (pages: number, paper: React.ReactNode) => React.ReactNode }) {
  const [measure, pages] = usePages(sections);
  const isShort = pages !== null && pages.length <= most;
  const sheets = pages && pages.map((pieces, i) => <Sheet key={i} head={head} sections={sections} pieces={pieces} page={i + 1} of={pages.length} />);
  return (
    <>
      {children(pages?.length ?? 0, isShort ? <div className="paper">{sheets}</div> : null)}
      {createPortal(
        <div className="paper-out">
          <div ref={measure} aria-hidden="true" className="paper paper-measure">
            <SheetHead head={head} page={1} of={1} />
            {sections.map((section) => (
              <SectionPart key={section.key} head={head} section={section} from={0} until={section.rows.length} />
            ))}
          </div>
          {isShort && <div className="paper">{sheets}</div>}
          {/* The browser's own way to print asks no button. */}
          {pages && !isShort && (
            <p className="paper-none">
              Not printed: this summary is {pages.length} pages, and {most} is the most. Untick something in the app.
            </p>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}

function Sheet({ head, sections, pieces, page, of }: { head: Head; sections: Section[]; pieces: Piece[]; page: number; of: number }) {
  return (
    <section aria-label={`Page ${page} of ${of}`} className="sheet">
      <SheetHead head={head} page={page} of={of} />
      {pieces.map(({ section, from, until }) => {
        const part = sections[section];
        // One that has just gone, until the pages are measured again.
        return part && <SectionPart key={part.key} head={head} section={part} from={from} until={until} />;
      })}
    </section>
  );
}

const SheetHead = ({ head: { name, at }, page, of }: { head: Head; page: number; of: number }) => (
  <div data-head className="sheet-head">
    <p className="sheet-name">{name}</p>
    <p>
      Page {page} of {of}, made on {madeOn(at)}
    </p>
    <p className="sheet-said">Typed in by the family. Nobody checked it.</p>
  </div>
);

// One section, or the rows of it that are on this page. Its title is said
// again where it goes on.
function SectionPart({ head, section, from, until }: { head: Head; section: Section; from: number; until: number }) {
  const { title, loud, intro, columns, rows } = section;
  if (section.key === "about") {
    return (
      <div data-section className="sheet-section">
        <p>
          <strong>Summary for a doctor</strong> of what is in the family's own app. {head.isChild ? "A Child" : "A Parent"} of the family. What is not in it is listed at the end.
        </p>
        {loud !== undefined && (
          <p>
            <strong>{loud}</strong>
          </p>
        )}
        <p className="sheet-birth">
          {head.isShared && <strong>Another person in the family has this name. </strong>}
          Date of birth, to write in by hand: <span className="sheet-blank" />
        </p>
      </div>
    );
  }
  const shown = rows.slice(from, until);
  return (
    <div data-section className="sheet-section">
      <div role="heading" aria-level={3} className="sheet-title">
        {title}
        {from > 0 && " (continued)"}
      </div>
      {loud !== undefined && (
        <p>
          <strong>{loud}</strong>
        </p>
      )}
      {intro !== undefined && <p>{intro}</p>}
      {columns ? (
        <table className="sheet-table">
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column} scope="col">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((cells, i) => (
              <tr key={from + i} data-row>
                {cells.map(({ strong, text }, j) => (
                  <td key={j} data-label={j > 0 ? columns[j] : undefined}>
                    {strong !== undefined && <strong>{strong}</strong>}
                    {text}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        shown.length > 0 && (
          <ul className="sheet-lines">
            {shown.map(([{ strong, text }], i) => (
              <li key={from + i} data-row>
                {strong !== undefined && <strong>{strong}</strong>}
                {text}
              </li>
            ))}
          </ul>
        )
      )}
    </div>
  );
}
