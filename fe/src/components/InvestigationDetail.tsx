import { useEffect, useState } from "react";
import { api } from "../api/client";
import { Loading, ErrorState } from "./States";

export function InvestigationDetail({ id }: { id: string }) {
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Record<string, unknown>>(`/api/v1/drift/${id}`)
      .then(setData).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [id]);
  if (error) return <ErrorState message={error} />;
  if (!data) return <Loading />;
  return <pre>{JSON.stringify(data, null, 2)}</pre>;
}
