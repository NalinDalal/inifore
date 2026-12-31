export type ImpactFinding = {
  id: string;
  driftId: string;
  repoId: string;
  repoFullName: string;
  provider: string;
  severity: "breaking" | "non_breaking" | "unknown";
  headline: string;
  changeLine: string;
  classification: string | null;
  investigationStatus: string | null;
  remediationStatus: string | null;
  hasPr: boolean;
  impactCount: number;
  detectedAt: string;
};

export function toImpactFinding(raw: Record<string, unknown>): ImpactFinding {
  return {
    id: String(raw.id ?? ""),
    driftId: String(raw.id ?? ""),
    repoId: String(raw.repoId ?? ""),
    repoFullName: String(raw.repoFullName ?? ""),
    provider: String(raw.provider ?? ""),
    severity: (raw.severity as ImpactFinding["severity"]) ?? "unknown",
    headline: String(raw.headline ?? ""),
    changeLine: String(raw.changeLine ?? ""),
    classification: raw.classification == null ? null : String(raw.classification),
    investigationStatus: raw.investigationStatus == null ? null : String(raw.investigationStatus),
    remediationStatus: raw.remediationStatus == null ? null : String(raw.remediationStatus),
    hasPr: raw.hasPr === true,
    impactCount: Number(raw.impactCount ?? 0),
    detectedAt: String(raw.detectedAt ?? ""),
  };
}

export function needsAttention(f: ImpactFinding): boolean {
  if (f.classification === "potentially_affected") return true;
  if (f.investigationStatus === "needs_review") return true;
  if (f.classification === null) return true;
  if (f.classification === "affected" && f.remediationStatus !== "proven") return true;
  return false;
}
