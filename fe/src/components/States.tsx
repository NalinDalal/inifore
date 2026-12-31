export function Loading() { return <p role="status">Loading…</p>; }
export function ErrorState({ message }: { message: string }) { return <p role="alert">{message}</p>; }
export function Empty() { return <p>No attention items.</p>; }
