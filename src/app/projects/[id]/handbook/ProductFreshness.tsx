export function FreshnessBand({ notes }: { notes: string[] }) {
  const list = notes.map((note) => note.trim()).filter(Boolean);
  if (list.length === 0) return null;
  return (
    <aside className="bb-card bb-product-freshness" aria-label="资料新鲜度">
      {list.map((note) => (
        <p key={note}>{note}</p>
      ))}
    </aside>
  );
}
