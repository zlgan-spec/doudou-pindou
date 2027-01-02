// 备豆清单：选中的几张图纸合起来要备哪些色号、各多少颗（我的收藏和星露谷的「选择 → 算豆子」）。
// 一行合计 + 色号表，能复制成文字、能存成一张图。没有剪贴板的渠道（小工具）不出「复制」。
import { platform } from '@platform';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Grid } from '../core/grid';
import { colorOf } from '../core/palette';
import { BEAD_LIST_TITLE, beadTotal, beadTotalText, renderBeadList } from '../render/beadList';
import { setToastHost } from './NoteToast';
import { sheetFileName } from './pngData';

export function BeadTotal({ items, unit, onClose }: { items: ReadonlyArray<{ id: string; grid: Grid }>; unit: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const grids = useMemo(() => items.map(i => i.grid), [items]);
  const total = useMemo(() => beadTotal(grids, unit), [grids, unit]);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const timer = useRef(0);

  useEffect(() => {
    dialog.current?.showModal();
    (document.activeElement as HTMLElement | null)?.blur(); // 不让浏览器自动把焦点放到「关闭」上
    setToastHost(dialog.current); // 存相册的提示条要渲染进这个模态窗口里
    return () => { setToastHost(null); window.clearTimeout(timer.current); };
  }, []);

  const image = () => renderBeadList(total, grids).toDataURL('image/png');
  // 小工具：存相册要在点击里直接调平台接口，所以打开后先在空闲时把图画好
  const ready = useRef<string | null>(null);
  useEffect(() => {
    if (!platform.quickSave) return;
    ready.current = null;
    const t = window.setTimeout(() => { ready.current = image(); }, 120);
    return () => window.clearTimeout(t);
  }, [total]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = () => {
    if (busy) return;
    setBusy(true);
    const done = () => setBusy(false);
    if (platform.quickSave) { platform.quickSave([ready.current ?? image()]).then(done, done); return; } // 同步发出：平台接口在这次点击里调用
    const fileName = sheetFileName(BEAD_LIST_TITLE, false);
    platform.exportSheet({ title: BEAD_LIST_TITLE, fileName, build: () => [{ name: fileName, url: image() }] }).then(done, done); // 不用 finally：Chrome 61 没有
  };

  const copy = async () => {
    try {
      await platform.copyText!(beadTotalText(total));
    } catch {
      // 浏览器不给写剪贴板：把表选中，自己按复制
      const sel = window.getSelection();
      if (list.current && sel) sel.selectAllChildren(list.current);
      return;
    }
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <dialog ref={dialog} className="ask bead-total" onClose={onClose} onClick={e => { if (e.target === dialog.current) dialog.current.close(); }} aria-labelledby="bead-total-title">
      <h2 id="bead-total-title">{BEAD_LIST_TITLE}</h2>
      <p className="bead-total-sum">{total.summary}</p>
      <ul className="bead-total-list" ref={list}>
        {total.rows.map(r => (
          <li key={r.code} className="bead-row">
            <span className="bead-swatch" style={{ background: colorOf(r.code).hex }} />
            <b>{r.code}</b>
            <span className="num">{r.count}</span>
          </li>
        ))}
      </ul>
      <div className="ask-actions">
        <button className="btn link" onClick={() => dialog.current?.close()}>关闭</button>
        {platform.copyText && <button className="btn pill" onClick={() => void copy()}>{copied ? '已复制' : '复制'}</button>}
        <button className={`btn primary pill ${busy ? 'busy' : ''}`} onClick={save} disabled={busy}>{busy ? platform.copy.exportingLabel : platform.copy.sheetExportLabel}</button>
      </div>
    </dialog>
  );
}
