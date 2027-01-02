// 我的收藏（顶部导航里单独一个按钮）：用户所有的图纸——做豆图里生成的、图纸库里「改图纸」的都自动存在这里，最近改过的在前。
// 和图纸库一样搜索、按标签筛、点图放大；大图下面看成品 / 改图纸 / 存相册，取消收藏；右上角「选择」可以一次取消几张（取消后能撤销），
// 也可以勾几张「算豆子」，看合起来要备哪些色号（选择条和备豆清单在 PatternBrowser 里）。
// 能下载文件的渠道（网站版）还有导出 / 导入备份；小工具版没有（不能下载文件，选图器也只能选图片）。
import { platform } from '@platform';
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { createPortal } from 'react-dom';
import { nameInSeries } from './library';
import { NoteToast } from './NoteToast';
import { downloadSheet, PatternBrowser, SheetExportButton, type BrowserItem } from './PatternBrowser';
import { dateStamp } from './pngData';
import { SDV } from './sdv';
import { deletePatterns, displayName, exportPatterns, importPatterns, listPatterns, restorePatterns, subscribe, type PatternEntry } from './store';

interface Props {
  onOpen: (entry: PatternEntry) => void;
}

export function Mine({ onOpen }: Props) {
  const [entries, setEntries] = useState<PatternEntry[]>(() => listPatterns());
  const [note, setNote] = useState('');
  const [undoOf, setUndoOf] = useState<PatternEntry[] | null>(null);
  const clearNote = useCallback(() => { setNote(''); setUndoOf(null); }, []);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => subscribe(() => setEntries(listPatterns())), []);

  const exportAll = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(exportPatterns());
    a.download = `DouDou_收藏备份_${dateStamp()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const onImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const { added, updated } = await importPatterns(file);
      setNote(added || updated ? `已导入：新加 ${added} 张${updated ? `，更新 ${updated} 张` : ''}` : '备份里的图纸都已经在收藏里了，没有新加');
    } catch (err) {
      setNote(err instanceof Error && err.message === '浏览器空间不够' ? '浏览器空间不够，导入不进去' : err instanceof Error && err.message === '文件太大' ? '备份文件超过 10MB，导入不了' : '这个文件不是拼豆收藏的备份');
    }
  };

  // 大图标题写全名（没起名的写日期）；卡片只有一行，星露谷的整板去掉系列名，不然几张都截成「星露谷物语…」。存着的名字都不动
  const items = useMemo((): BrowserItem[] => entries.map(e => {
    const shown = displayName(e);
    const short = nameInSeries(shown, SDV.name);
    return { id: e.id, name: e.name, label: shown === e.name ? undefined : shown, card: short === shown ? undefined : short, tags: e.tags ?? [], grid: e.grid, mirrored: e.mirrored, thumb: e.thumb };
  }), [entries]);
  const byId = (id: string) => entries.find(e => e.id === id);

  // 取消收藏不弹框：底部提示几秒，点「撤销」原样放回
  const remove = (ids: string[]) => {
    const gone = deletePatterns(ids);
    if (!gone.length) return;
    setUndoOf(gone);
    setNote(gone.length === 1 ? `已取消收藏「${displayName(gone[0])}」` : `已取消收藏 ${gone.length} 张`);
  };
  const unstar = (entry: PatternEntry, close: () => void) => {
    close();
    remove([entry.id]);
  };

  // 导出 / 导入备份放进顶栏右侧（和做豆图页放收藏 / 导入 / 下载同一个位置）
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => setSlot(platform.caps.backup ? document.getElementById('page-actions') : null), []);

  return (
    <>
      {slot && createPortal(
        <>
          {entries.length > 0 && <button className="btn soft pill" onClick={exportAll}>导出备份</button>}
          <button className="btn soft pill" onClick={() => fileInput.current?.click()}>导入备份</button>
          <input ref={fileInput} type="file" accept="application/json,.json" hidden onChange={e => void onImport(e)} />
        </>,
        slot,
      )}
      <NoteToast note={note} onDone={clearNote} actions={undoOf ? [{ label: '撤销', run: () => { if (!restorePatterns(undoOf)) setNote(platform.copy.storageFull('放不回去')); } }] : undefined} />

      {!entries.length ? (
        <div className="empty tall">
          {/* 先一句「没有」，再说图纸从哪来：分开两层，读起来不累 */}
          <div className="empty-msg">
            <b>暂无图纸</b>
            <p>在 <a href="#/make">做豆图</a> 中创建，或在 <a href="#/patterns">图纸库</a> 中二创，<br />图纸将自动保存至此。</p>
          </div>
        </div>
      ) : (
        <PatternBrowser
          items={items}
          onRemove={remove}
          actions={(item, close, look) => {
            const e = byId(item.id);
            if (!e) return null;
            return (
              <>
                {look}
                <button className="btn pill" onClick={() => { close(); onOpen(e); }}>改图纸</button>
                <SheetExportButton onExport={() => downloadSheet(e)} sheet={e} />
                <button className="btn link viewer-unstar" onClick={() => unstar(e, close)}>取消收藏</button>
              </>
            );
          }}
        />
      )}
      {platform.copy.mineNote && entries.length > 0 && <p className="fine mine-note">{platform.copy.mineNote}</p>} {/* 网站版：有图纸时才提醒换设备前导出备份；空的时候不说 */}
    </>
  );
}
