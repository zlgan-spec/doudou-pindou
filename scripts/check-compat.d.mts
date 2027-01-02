export interface Finding { rule: string; text: string; sample?: string; file?: string }
export interface Target { es: number; chrome: number; safari: number; firefox: number }
export const TARGETS: { xhs: Target; web: Target };
export const XHS_LIMITS: { zip: number; unpacked: number; entries: number; textFile: number };
export function scanSyntax(code: string, sourceType?: 'script' | 'module'): { ast: unknown; found: Record<string, { count: number; at: number }> };
export function syntaxProblems(found: Record<string, { count: number; at: number }>, target: Target): Array<{ name: string; label: string; count: number; at: number; needs: string }>;
export function scanApis(code: string, ast: unknown): {
  newApis: Array<{ name: string; chrome: number; count: number; unguarded: number; state: 'guarded' | 'polyfilled' | 'reviewed' | 'unguarded'; why: string; at: number }>;
  forbidden: Array<{ name: string; count: number; at: number }>;
};
export function checkCss(css: string, channel: 'web' | 'xhs'): { errors: Finding[]; warnings: Finding[]; info: Record<string, number> };
export function checkHtml(html: string, channel: 'web' | 'xhs'): { errors: Finding[]; scripts: string[]; styles: string[] };
export function measureXhs(dir: string, limits?: typeof XHS_LIMITS): { errors: Finding[]; warnings: Finding[]; size: { files: number; unpacked: number; zip: number; zipLimit: number; zipLeft: number } };
export function checkChannel(channel: 'web' | 'xhs', dir: string): { channel: string; dir: string; ok: boolean; errors: Finding[]; warnings: Finding[]; details: Record<string, unknown> };
export function main(argv: string[]): number;
