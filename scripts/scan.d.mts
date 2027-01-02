export interface ScanRule { id: string; name: string; re: RegExp }
export interface ScanHit { id: string; name: string; file: string; line: number; col: number; context: string }
export interface ScanAllow { rule: string; file?: string; context?: string; reason: string; date: string }
export const COMMON_RULES: ScanRule[];
export function loadRules(file: string): { rules: ScanRule[]; allow: ScanAllow[] };
export function loadAllow(file: string): ScanAllow[];
export function isAllowed(hit: ScanHit, allow: ScanAllow[]): boolean;
export function scanText(text: string, rules: ScanRule[], file?: string): ScanHit[];
export function isText(file: string): boolean;
export function scanFiles(root: string, files: string[], rules: ScanRule[], allow?: ScanAllow[]): ScanHit[];
export function trackedFiles(root: string): string[];
export function filesUnder(root: string, dir: string): string[];
export function formatHits(hits: ScanHit[]): string;
export function checkMinitool(root: string, dir: string, extraRules?: ScanRule[], allow?: ScanAllow[]): { files: string[]; problems: string[]; hits: ScanHit[]; rules: number };
