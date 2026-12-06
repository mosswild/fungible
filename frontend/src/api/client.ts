import type {
  HealthResponse,
  HoldingDetailResponse,
  MonarchStatusResponse,
  PalettesResponse,
  SpeciesConfig,
  TimelineResponse,
} from "../types/substrate";

export const IS_STATIC_DEMO = import.meta.env.VITE_STATIC_DEMO === "true";

const SPECIES_OVERRIDES_KEY = "fungible-static-species-overrides";

let staticPalettesPromise: Promise<PalettesResponse> | null = null;
let staticTimelinesPromise: Promise<Record<string, TimelineResponse>> | null = null;

function loadSpeciesOverrides(): Record<string, Partial<SpeciesConfig>> {
  try {
    const raw = window.localStorage.getItem(SPECIES_OVERRIDES_KEY);
    return raw ? (JSON.parse(raw) as Record<string, Partial<SpeciesConfig>>) : {};
  } catch {
    return {};
  }
}

function saveSpeciesOverrides(overrides: Record<string, Partial<SpeciesConfig>>): void {
  try {
    window.localStorage.setItem(SPECIES_OVERRIDES_KEY, JSON.stringify(overrides));
  } catch {
    // ignore storage errors
  }
}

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

function getStaticPalettes(): Promise<PalettesResponse> {
  if (!staticPalettesPromise) {
    staticPalettesPromise = request<PalettesResponse>(
      `${import.meta.env.BASE_URL}demo/palettes.json`
    );
  }
  return staticPalettesPromise;
}

function getStaticTimelines(): Promise<Record<string, TimelineResponse>> {
  if (!staticTimelinesPromise) {
    staticTimelinesPromise = request<Record<string, TimelineResponse>>(
      `${import.meta.env.BASE_URL}demo/timelines.json`
    );
  }
  return staticTimelinesPromise;
}

export async function fetchHealth(): Promise<HealthResponse> {
  if (IS_STATIC_DEMO) {
    return {
      status: "ok",
      has_live_data: false,
      sync_cron_schedule: "0 2 * * *",
    };
  }
  return request<HealthResponse>("/api/health");
}

export function fetchPalettes(): Promise<PalettesResponse> {
  if (IS_STATIC_DEMO) {
    return getStaticPalettes();
  }
  return request<PalettesResponse>("/api/palettes");
}

export async function fetchTimeline(
  demo: boolean,
  accountId: string | null
): Promise<TimelineResponse> {
  if (IS_STATIC_DEMO) {
    const all = await getStaticTimelines();
    const base = all[accountId ?? "all"] ?? all.all;
    const overrides = loadSpeciesOverrides();
    const mergedSpecies: Record<string, SpeciesConfig> = {};
    for (const [ticker, sp] of Object.entries(base.species)) {
      mergedSpecies[ticker] = { ...sp, ...(overrides[ticker] ?? {}) };
    }
    return {
      ...base,
      species: mergedSpecies,
    };
  }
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

export async function updateSpecies(
  ticker: string,
  demo: boolean,
  updates: Partial<
    Pick<SpeciesConfig, "display_name" | "morphology" | "palette_id" | "pattern" | "is_pinned">
  >
): Promise<{ species: SpeciesConfig }> {
  if (IS_STATIC_DEMO) {
    const all = await getStaticTimelines();
    const current = all.all.species[ticker];
    const overrides = loadSpeciesOverrides();
    const nextOverride = { ...(overrides[ticker] ?? {}), ...updates };
    overrides[ticker] = nextOverride;
    saveSpeciesOverrides(overrides);
    return {
      species: {
        ...current,
        ...nextOverride,
      },
    };
  }
  return request<{ species: SpeciesConfig }>(
    `/api/species/${encodeURIComponent(ticker)}?demo=${demo}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updates),
    }
  );
}

export async function fetchMonarchStatus(): Promise<MonarchStatusResponse> {
  if (IS_STATIC_DEMO) {
    return {
      session_exists: false,
      session_file: "",
      last_sync_at: null,
      last_sync_status: null,
      last_sync_message: null,
      sync_cron_schedule: "0 2 * * *",
    };
  }
  return request<MonarchStatusResponse>("/api/monarch/status");
}

export function loginMonarch(payload: {
  email: string;
  password: string;
  mfa_secret_key?: string;
  mfa_code?: string;
}): Promise<{ authenticated: boolean; session_file: string }> {
  if (IS_STATIC_DEMO) {
    return Promise.reject(
      new Error("Hosted static demo — self-host Fungible with Docker to connect Monarch Money.")
    );
  }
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
  if (IS_STATIC_DEMO) {
    return Promise.reject(
      new Error("Hosted static demo — self-host Fungible with Docker to sync holdings.")
    );
  }
  return request("/api/monarch/sync", { method: "POST" });
}

export async function uploadCsvHistory(file: File): Promise<{
  imported_rows: number;
  tickers: string[];
}> {
  if (IS_STATIC_DEMO) {
    throw new Error("Hosted static demo — self-host Fungible with Docker to import CSV history.");
  }
  const form = new FormData();
  form.append("file", file);
  return request("/api/import/csv", {
    method: "POST",
    body: form,
  });
}
