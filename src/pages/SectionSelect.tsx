// The section of a Task in its Project, and "" for none. Nothing for a Project
// without sections. One that somebody deleted meanwhile stays picked, and says
// so.
type Props = { sections: { id: string; name: string }[]; value: string; onChange: (sectionId: string) => void; disabled: boolean };
export function SectionSelect({ sections, value, onChange, disabled }: Props) {
  const isGone = value !== "" && !sections.some(({ id }) => id === value);
  if (sections.length === 0 && !isGone) return null;
  return (
    <label className="field">
      <span>Section</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} className="select">
        <option value="">None</option>
        {sections.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
        {isGone && <option value={value}>One that is gone</option>}
      </select>
    </label>
  );
}
