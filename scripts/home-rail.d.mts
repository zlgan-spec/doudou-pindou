/** 开头摆哪几张、结尾摆哪几张（图纸 id）、其余每个系列取几张；lead：这个系列先摆哪几张（不写就是封面在前）；skip：不上轨道的系列。见 src/ui/homeRail.json */
export interface RailPicks { right: string[]; left: string[]; perSeries: number; lead?: Record<string, string[]>; skip?: string[] }
/** 首页数据：patterns 按「开头几张、各系列的几张、结尾几张」排好，写法和图纸库里的一样（只留画缩略图要的字段） */
export interface HomeRailData {
  series: Array<{ id: string; name: string; count: number }>;
  head: string[];
  tail: string[];
  patterns: Array<Record<string, unknown>>;
}
export function pickHomeRail(data: unknown, picks: RailPicks): HomeRailData | null;
