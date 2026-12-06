// Types for tools/era_compat.js (used by the ask Worker; the map inlines the JavaScript).
export type Status = "ok" | "fail" | "unknown" | "na";
export type Criterion = "gauge" | "gauging" | "energy" | "detection" | "protection";
export type VehicleCodes = Partial<Record<
  | "wheelSetGaugeTransformationMethod" | "gaugingProfile" | "energySupplySystem" | "trainDetectionSystemType"
  | "etcsEquipmentOnBoardLevel" | "protectionLegacySystem" | "vehicleSubCategory" | "maximumDesignSpeed",
  string[]>>;
export interface Section {
  id: string; label: string; country: string; im: string; length_km: number; op_start: string; op_end: string;
  gauges: string[]; gaugings: string[]; energy: string[]; tds: string[]; etcs: string[]; cpw: string[];
  max_speed: number | null;
}
export interface Evaluation { overall: Status; by: Record<Criterion, Status> }
export interface Bucket { sections: number; km: number }
export interface Summary {
  sections: number; km: number; ok: Bucket; fail: Bucket; unknown: Bucket;
  criteria: Record<Criterion, Record<Status, number>>;
}
export const CRITERIA: Criterion[];
export const DISCLAIMER: string;
export const SECTION_COLS: string[];
export function isHauled(v: VehicleCodes): boolean;
export function checkGauge(v: VehicleCodes, s: Section): Status;
export function checkGauging(v: VehicleCodes, s: Section): Status;
export function checkEnergy(v: VehicleCodes, s: Section): Status;
export function checkDetection(v: VehicleCodes, s: Section): Status;
export function checkProtection(v: VehicleCodes, s: Section): Status;
export function evaluate(v: VehicleCodes, s: Section): Evaluation;
export function summarise(results: (Evaluation & { km: number })[]): Summary;
export function sectionsFromRows(country: string, rows: unknown[][]): Section[];
export function routeCheck(codes: VehicleCodes, sections: Section[]): { summary: Summary; results: (Evaluation & { km: number; sec: Section })[] };
