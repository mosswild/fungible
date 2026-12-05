export type MorphologyId =
  | "AGARIC"
  | "CHANTERELLE"
  | "BRACKET"
  | "CORAL"
  | "MOREL"
  | "PUFFBALL"
  | "BOLETE"
  | "INKCAP"
  | "OYSTER"
  | "PARASOL";

export type PatternId =
  | "SOLID"
  | "SPECKLED"
  | "RINGS"
  | "STRIATIONS"
  | "BIOLUMINESCENT"
  | "GRADIENT";

export interface Palette {
  id: string;
  name: string;
  primary: string;
  secondary: string;
  accent: string;
  ground: string;
  glow: string;
}

export interface MorphologyMeta {
  id: MorphologyId;
  name: string;
  description: string;
  archetype: string;
}

export interface PatternMeta {
  id: PatternId;
  name: string;
  description: string;
}

export interface PalettesResponse {
  morphologies: MorphologyMeta[];
  palettes: Palette[];
  patterns: PatternMeta[];
}

export interface AccountInfo {
  account_id: string;
  account_name: string;
  account_type: string;
}

export interface SpeciesConfig {
  ticker: string;
  display_name: string;
  morphology: MorphologyId;
  palette_id: string;
  pattern: PatternId;
  seed_x: number;
  seed_y: number;
  is_pinned: boolean;
  reference_price?: number;
}

export interface TimelineResponse {
  demo: boolean;
  account_id: string | null;
  dates: string[];
  accounts: AccountInfo[];
  holdings_by_date: Record<string, Record<string, number>>;
  species: Record<string, SpeciesConfig>;
}

export interface HoldingHistoryPoint {
  date: string;
  shares: number;
  delta: number;
}

export interface AccountBreakdownItem {
  account_id: string;
  account_name: string;
  shares: number;
}

export interface HoldingDetailResponse {
  ticker: string;
  species: SpeciesConfig;
  history: HoldingHistoryPoint[];
  account_breakdown: AccountBreakdownItem[];
}

export interface MonarchStatusResponse {
  session_exists: boolean;
  session_file: string;
  last_sync_at: string | null;
  last_sync_status: string | null;
  last_sync_message: string | null;
  sync_cron_schedule: string;
}

export interface HealthResponse {
  status: string;
  has_live_data: boolean;
  sync_cron_schedule: string;
}
