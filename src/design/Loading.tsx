export function Loading({ doing = "Loading…" }: { doing?: string }) {
  return (
    <div role="status" className="loading">
      {doing}
    </div>
  );
}
