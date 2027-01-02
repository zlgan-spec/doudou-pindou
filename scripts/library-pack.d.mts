type Raw = Record<string, unknown>;
/** 一张图纸换成紧凑写法（rows → w + r，cardMask → m）；格子不整齐的原样返回 */
export function packPattern(p: Raw): Raw;
/** 整份图纸分成几段文字（每段是一个 JSON 数组），每段不超过 maxBytes 字节 */
export function packChunks(patterns: Raw[], maxBytes: number): string[];
/** 一段文字包成一个经典脚本 */
export function chunkScript(text: string): string;
