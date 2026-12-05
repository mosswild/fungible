import type {
  HealthResponse,
  HoldingDetailResponse,
  MonarchStatusResponse,
  PalettesResponse,
  SpeciesConfig,
  TimelineResponse,
} from "../types/substrate";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body?.detail) message = String(body.detail);
    } catch {
      // ignore non-json error body
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export function fetchHealth(): Promise<HealthResponse> {
  return request<HealthResponse>("/api/health");
}

export function fetchPalettes(): Promise<PalettesResponse> {
  return request<PalettesResponse>("/api/palettes");
}

export function fetchTimeline(
  demo: boolean,
  accountId: string | null
): Promise<TimelineResponse> {
  const params = new URLSearchParams();
  params.set("demo", String(demo));
  if (accountId) params.set("account_id", accountId);
  return request<TimelineResponse>(`/api/timeline?${params.toString()}`);
}

export function fetchHoldingDetail(
  ticker: string,
  demo: boolean,
  accountId: string | null
): Promise<HoldingDetailResponse> {
  const params = new URLSearchParams();
  params.set("demo", String(demo));
  if (accountId) params.set("account_id", accountId);
  return request<HoldingDetailResponse>(
    `/api/holdings/${encodeURIComponent(ticker)}?${params.toString()}`
  );
}

export function updateSpecies(
  ticker: string,
  demo: boolean,
  updates: Partial<
    Pick<SpeciesConfig, "display_name" | "morphology" | "palette_id" | "pattern" | "is_pinned">
  >
): Promise<{ species: SpeciesConfig }> {
  return request<{ species: SpeciesConfig }>(
    `/api/species/${encodeURIComponent(ticker)}?demo=${demo}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updates),
    }
  );
}

export function fetchMonarchStatus(): Promise<MonarchStatusResponse> {
  return request<MonarchStatusResponse>("/api/monarch/status");
}

export function loginMonarch(payload: {
  email: string;
  password: string;
  mfa_secret_key?: string;
  mfa_code?: string;
}): Promise<{ authenticated: boolean; session_file: string }> {
  return request("/api/monarch/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function triggerMonarchSync(): Promise<{
  status: string;
  message: string;
  records: number;
}> {
  return request("/api/monarch/sync", { method: "POST" });
}

export async function uploadCsvHistory(file: File): Promise<{
  imported_rows: number;
  tickers: string[];
}> {
  const form = new FormData();
  form.append("file", file);
  return request("/api/import/csv", {
    method: "POST",
    body: form,
  });
}
