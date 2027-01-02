// 「看成品」开着时保存键存的就是成品图（看到什么存什么）；关着存图纸。编辑器和大图共用这一处，两边规则一样。
// 发笔记（小工具）固定带两种：成品图在前、图纸在后，所以存哪一种都把另一种的画法一起交给渠道。
import type { Grid } from '../core/grid';
import type { KindRequest } from '../platform/saveKind';
import type { ExportImage } from '../platform/types';
import { renderFinishedCard } from '../render/finishedCard';
import { sheetFileName } from './pngData';

interface Sheet {
  grid: Grid;
  name: string;
  mirrored: boolean;
}

/** 成品图（1080×1440 PNG data URL） */
export function finishedUrl(p: Sheet): string {
  return renderFinishedCard(p.grid, { title: p.name }).toDataURL('image/png');
}

/** 文件名在图纸的基础上加「_成品」 */
export function finishedFileName(name: string, mirrored: boolean): string {
  return sheetFileName(name, mirrored).replace(/\.png$/, '_成品.png');
}

/**
 * 保存请求：finished = 现在是不是开着「看成品」。sheets 是图纸的画法（和原来一样，总览 + 分板）。
 * title 是预览窗里图片的说明文字
 */
export function saveRequest(p: Sheet, finished: boolean, title: string, sheets: (codes: boolean) => ExportImage[]): KindRequest {
  if (!finished) {
    return { kind: 'sheet', title, fileName: sheetFileName(p.name, p.mirrored), build: sheets, other: () => [finishedUrl(p)] };
  }
  const fileName = finishedFileName(p.name, p.mirrored);
  return { kind: 'finished', title, fileName, build: () => [{ name: fileName, url: finishedUrl(p) }], other: () => sheets(true).map(i => i.url) };
}
