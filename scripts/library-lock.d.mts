export interface LockPattern { id: string; colors: string[]; rows: string[]; cardMask?: unknown; mirrored?: boolean }
export interface LockDiff { changed: string[]; removed: string[]; added: string[] }
export const LIBRARY_FILE: string;
export const LOCK_FILE: string;
export function fingerprint(pattern: LockPattern): string;
export function fingerprints(library: { patterns: LockPattern[] }): Record<string, string>;
export function compare(lock: Record<string, string>, library: { patterns: LockPattern[] }): LockDiff;
export function explain(diff: LockDiff): string;
