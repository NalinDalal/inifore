import { useEffect, useState } from "react";
import { api } from "../api/client";
import { toImpactFinding, type ImpactFinding } from "../domain/impactFinding";
import { Loading, ErrorState, Empty } from "./States";

export function AttentionInbox({ onSelect }: { onSelect: (id: string) => void }) {
  const [items, setItems] = useState<ImpactFinding[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<{ attention: Record<string, unknown>[] }>("/api/v1/dashboard")
      .then((d) => setItems(d.attention.map(toImpactFinding)))
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);
  if (error) return <ErrorState message={error} />;
  if (!items) return <Loading />;
  if (items.length === 0) return <Empty />;
  return (
    <ul>
      {items.map((it) => (
        <li key={it.id}>
          <button onClick={() => onSelect(it.id)}>{it.headline}</button>
          <span>{it.provider}</span>
        </li>
      ))}
    </ul>
  );
}
