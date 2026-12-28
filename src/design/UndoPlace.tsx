// The place of "Undo" in a row until its tick is saved, and beside a tick that somebody
// else set: as wide and as high as the button, so no row moves when that comes.
export const UndoPlace = () => (
  <span aria-hidden="true" className="btn btn-quiet btn-accent invisible">
    Undo
  </span>
);
