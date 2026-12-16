/* HWPX(한글 문서) → PDF 간이 변환기 — 브라우저 안에서만 처리 (서버 전송 없음)
 * 한글이 문서에 적어 둔 줄 위치(lineseg)·표·그림 정보를 읽어 쪽마다 HTML로 그린 뒤 그림(JPEG)으로 PDF를 만듭니다.
 * 한컴 프로그램과 100% 같지는 않습니다(글꼴 차이·머리말/꼬리말·번호/글머리표·도형 일부 생략). 결과 PDF의 글자는 그림입니다.
 * window.hwpxToPdf(ArrayBuffer, onProgress) → Promise<Uint8Array> */
(function () {
  'use strict';
  const U = v => v / 75;                                    // HWPUNIT(1/7200 inch) → px(96dpi)
  const kids = (e, n) => { const o = []; if (!e) return o; for (let c = e.firstElementChild; c; c = c.nextElementSibling) if (!n || c.localName === n) o.push(c); return o; };
  const kid = (e, n) => { if (!e) return null; for (let c = e.firstElementChild; c; c = c.nextElementSibling) if (c.localName === n) return c; return null; };
  const desc = (e, n) => Array.from(e.getElementsByTagNameNS('*', n));
  const si = v => (v > 2147483647 ? v - 4294967296 : v);
  const num = (e, a, d = 0) => { const v = e && e.getAttribute(a); if (v == null || v === '') return d; const n = Number(v); return isNaN(n) ? d : si(n); };
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const px = v => (Math.round(v * 100) / 100) + 'px';
  const SERIF = /바탕|명조|Batang|Myungjo|Myeongjo|serif/i;

  async function unzip(buf) {
    const u8 = new Uint8Array(buf), dv = new DataView(buf); let e = u8.length - 22;
    while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('HWPX(zip) 파일이 아닙니다.');
    const n = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true); const files = {};
    for (let i = 0; i < n; i++) {
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lho = dv.getUint32(p + 42, true);
      files[new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nl))] = { method, csize, lho }; p += 46 + nl + xl + cl;
    }
    const get = async name => {
      const f = files[name]; if (!f) return null; const lp = f.lho, s = lp + 30 + dv.getUint16(lp + 26, true) + dv.getUint16(lp + 28, true), data = u8.subarray(s, s + f.csize);
      if (f.method === 0) return data;
      const ds = new DecompressionStream('deflate-raw'), w = ds.writable.getWriter(); w.write(data); w.close();
      return new Uint8Array(await new Response(ds.readable).arrayBuffer());
    };
    return { names: Object.keys(files), get };
  }
  const xml = async (z, name) => { const d = await z.get(name); if (!d) return null; return new DOMParser().parseFromString(new TextDecoder('utf-8').decode(d), 'application/xml'); };

  function parseHead(doc) {
    const fonts = {}, chars = {}, paras = {}, fills = {};
    desc(doc, 'fontface').forEach(ff => { if (ff.getAttribute('lang') === 'HANGUL') kids(ff, 'font').forEach(f => { fonts[f.getAttribute('id')] = f.getAttribute('face'); }); });
    desc(doc, 'charPr').forEach(c => {
      const fr = kid(c, 'fontRef'), ul = kid(c, 'underline'), so = kid(c, 'strikeout');
      chars[c.getAttribute('id')] = { h: num(c, 'height', 1000), color: c.getAttribute('textColor') || '#000000', shade: c.getAttribute('shadeColor'), bold: !!kid(c, 'bold'), italic: !!kid(c, 'italic'),
        ul: !!ul && ul.getAttribute('type') && ul.getAttribute('type') !== 'NONE', st: !!so && !!so.getAttribute('shape') && !['NONE', '3D'].includes(so.getAttribute('shape')), font: fonts[fr && fr.getAttribute('hangul')] || '', sp: num(kid(c, 'spacing'), 'hangul', 0) };
    });
    desc(doc, 'paraPr').forEach(p => {
      const al = kid(p, 'align'), ms = desc(p, 'margin'), m = ms[ms.length - 1], g = n => { const k = kid(m, n); return k ? num(k, 'value', 0) : 0; };
      const lsp = desc(p, 'lineSpacing'), ls = lsp[lsp.length - 1]; paras[p.getAttribute('id')] = { align: al ? al.getAttribute('horizontal') : 'JUSTIFY', left: g('left'), right: g('right'), intent: g('intent'), prev: g('prev'), next: g('next'), ls: ls && ls.getAttribute('type') === 'PERCENT' ? num(ls, 'value', 160) : 160 };
    });
    desc(doc, 'borderFill').forEach(b => {
      const bd = n => { const k = kid(b, n); if (!k) return null; const t = k.getAttribute('type'); if (!t || t === 'NONE') return null; const w = parseFloat(k.getAttribute('width')) || 0.1; return { w: Math.max(1, w * 3.78), c: k.getAttribute('color') || '#000000', t }; };
      const fb = kid(b, 'fillBrush'), wb = fb && kid(fb, 'winBrush'), fc = wb && wb.getAttribute('faceColor');
      fills[b.getAttribute('id')] = { l: bd('leftBorder'), r: bd('rightBorder'), t: bd('topBorder'), b: bd('bottomBorder'), bg: fc && fc !== 'none' && !/^#?ffffffff$/i.test(fc) ? fc : null };
    });
    return { chars, paras, fills };
  }

  async function loadImages(z, secs, hpf) {
    const ids = new Set(); secs.forEach(d => desc(d, 'img').forEach(i => ids.add(i.getAttribute('binaryItemIDRef'))));
    const hrefs = {}; if (hpf) desc(hpf, 'item').forEach(i => { hrefs[i.getAttribute('id')] = i.getAttribute('href'); });
    const out = {};
    for (const id of ids) {
      try {
        const name = hrefs[id] && z.names.includes(hrefs[id]) ? hrefs[id] : z.names.find(n => /^BinData\//i.test(n) && n.replace(/^BinData\//i, '').replace(/\.[^.]+$/, '') === id);
        if (!name) continue; const data = await z.get(name); const png = /\.png$/i.test(name);
        const bmp = await createImageBitmap(new Blob([data])); const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
        const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k)); const x = c.getContext('2d');
        if (!png) { x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); } x.drawImage(bmp, 0, 0, c.width, c.height);
        out[id] = { url: c.toDataURL(png ? 'image/png' : 'image/jpeg', 0.88), w: bmp.width, h: bmp.height };
      } catch (e) { /* 못 읽는 그림은 건너뜀 */ }
    }
    return out;
  }

  function makeEngine(head, imgs) {
    const { chars, paras, fills } = head;
    let page = null, pages = [], S = null, subDepth = 0;                 // S: 지금 구역의 쪽 정보

    const fontCss = f => (f && SERIF.test(f) ? "'" + esc(f) + "','Batang','Noto Serif KR',serif" : (f ? "'" + esc(f) + "'," : '') + "'Malgun Gothic','Noto Sans KR','Apple SD Gothic Neo',sans-serif");
    const spanCss = cp => {
      const c = chars[cp] || chars['0'] || { h: 1000, color: '#000', font: '', sp: 0 }, fs = c.h * 0.01333;
      return 'font-family:' + fontCss(c.font) + ';font-size:' + px(fs) + ';color:' + (c.color === 'none' ? '#000' : c.color) + (c.bold ? ';font-weight:700' : '') + (c.italic ? ';font-style:italic' : '') +
        (c.ul || c.st ? ';text-decoration:' + [c.ul ? 'underline' : '', c.st ? 'line-through' : ''].join(' ') : '') + (c.shade && c.shade !== 'none' && !/ffffff/i.test(c.shade) ? ';background:' + c.shade : '') + (c.sp ? ';letter-spacing:' + px(fs * c.sp / 100) : '');
    };
    const box = (x, y, w, h, st, inner) => ({ y, h, mk: yy => '<div style="position:absolute;left:' + px(x) + ';top:' + px(yy) + ';width:' + px(w) + ';height:' + px(h) + ';' + (st || '') + '">' + (inner || '') + '</div>' });

    function runsToHtml(chs) {                               // [{ch,cp}] → <span> 묶음
      let o = '', cur = null, buf = '';
      const flush = () => { if (buf) o += '<span style="' + spanCss(cur) + '">' + esc(buf) + '</span>'; buf = ''; };
      for (const c of chs) { if (c.cp !== cur) { flush(); cur = c.cp; } buf += c.ch; }
      flush(); return o;
    }

    /* 개체(표·그림·글상자) 위치 계산: pos 요소 + 기준 상자 */
    function place(e, w, h, o) {
      const pos = kid(e, 'pos'); if (!pos) return { x: o.x, y: o.y };
      const hr = pos.getAttribute('horzRelTo'), vr = pos.getAttribute('vertRelTo'), ha = pos.getAttribute('horzAlign'), va = pos.getAttribute('vertAlign'), ho = U(num(pos, 'horzOffset')), vo = U(num(pos, 'vertOffset'));
      if (pos.getAttribute('treatAsChar') === '1') return { x: o.x + (o.align === 'CENTER' ? (o.w - w) / 2 : o.align === 'RIGHT' ? o.w - w : 0), y: o.y };
      let x0 = o.x, rw = o.w; if (hr === 'PAPER') { x0 = 0; rw = S.pw; } else if (hr === 'PAGE') { x0 = S.bl; rw = S.bw; }
      let y0 = o.y, rh = h; if (vr === 'PAPER') { y0 = 0; rh = S.ph; } else if (vr === 'PAGE') { y0 = S.bt; rh = S.bh; }
      const x = ha === 'CENTER' ? x0 + (rw - w) / 2 + ho : ha === 'RIGHT' ? x0 + rw - w - ho : x0 + ho;
      const y = va === 'CENTER' ? y0 + (rh - h) / 2 + vo : va === 'BOTTOM' ? y0 + rh - h - vo : y0 + vo;
      return { x, y };
    }

    function renderSub(sub, x, y, w, h, vAlign, out) {        // 칸·글상자 안의 문단들
      const ps = kids(sub, 'p'); let H = 0, prevV = -1, multi = false;
      ps.forEach(p => { const sg = segsOf(p); if (sg.length) { if (sg[0].vertpos < prevV) multi = true; prevV = sg[sg.length - 1].vertpos; const l = sg[sg.length - 1]; H = Math.max(H, U(l.vertpos + l.vertsize)); } });
      if (multi) H = 0;                                     // 여러 쪽에 걸친 칸은 가운데·아래 맞춤을 쓰지 않음
      const oy = !H ? 0 : vAlign === 'CENTER' ? Math.max(0, (h - H) / 2) : vAlign === 'BOTTOM' ? Math.max(0, h - H) : 0, flow = { v: 0 };
      let k = 0, lastV = -1; const outer = subDepth === 0; subDepth++;   // 가장 바깥 칸 안에서 줄 위치가 0으로 되돌아가면 다음 쪽 (칸이 여러 쪽에 걸친 경우)
      try { ps.forEach(p => { const sg = segsOf(p); if (outer && sg.length) { if (sg[0].vertpos < lastV) k++; lastV = sg[sg.length - 1].vertpos; } para(p, { x, y: k ? S.bt + k * S.bh : y + oy, w, flow }, out, false); }); } finally { subDepth--; }
    }
    function segsOf(p) { const a = kid(p, 'linesegarray'); return a ? kids(a, 'lineseg').map(s => ({ textpos: num(s, 'textpos'), vertpos: num(s, 'vertpos'), vertsize: num(s, 'vertsize'), baseline: num(s, 'baseline'), spacing: num(s, 'spacing'), horzpos: num(s, 'horzpos'), horzsize: num(s, 'horzsize') })) : []; }

    function table(t, o, out) {
      const sz = kid(t, 'sz'), W = U(num(sz, 'width')), Ht = U(num(sz, 'height')), p0 = place(t, W, Ht, o), im = kid(t, 'inMargin');
      const trs = kids(t, 'tr'), cells = [];
      trs.forEach(tr => kids(tr, 'tc').forEach(tc => { const a = kid(tc, 'cellAddr'), sp = kid(tc, 'cellSpan'), cs = kid(tc, 'cellSz'), cm = kid(tc, 'cellMargin');
        cells.push({ tc, c: num(a, 'colAddr'), r: num(a, 'rowAddr'), cs: Math.max(1, num(sp, 'colSpan', 1)), rs: Math.max(1, num(sp, 'rowSpan', 1)), w: num(cs, 'width'), h: num(cs, 'height'), cm, sub: kid(tc, 'subList'), bf: tc.getAttribute('borderFillIDRef'), hasM: tc.getAttribute('hasMargin') === '1' }); }));
      const colW = [], rowH = [];
      cells.forEach(c => { if (c.cs === 1) colW[c.c] = Math.max(colW[c.c] || 0, c.w); if (c.rs === 1) rowH[c.r] = Math.max(rowH[c.r] || 0, c.h); });
      const nc = Math.max(num(t, 'colCnt'), ...cells.map(c => c.c + c.cs)), nr = Math.max(num(t, 'rowCnt'), ...cells.map(c => c.r + c.rs));
      for (let i = 0; i < nc; i++) if (!colW[i]) { const c = cells.find(q => q.c <= i && i < q.c + q.cs && q.cs > 1); colW[i] = c ? c.w / c.cs : 3000; }
      for (let i = 0; i < nr; i++) if (!rowH[i]) { const c = cells.find(q => q.r <= i && i < q.r + q.rs && q.rs > 1); rowH[i] = c ? c.h / c.rs : 1000; }
      const cx = [0], ry = [0]; colW.forEach((w, i) => { cx[i + 1] = cx[i] + U(w); }); rowH.forEach((h, i) => { ry[i + 1] = ry[i] + U(h); });
      const lines = [], tops = [];
      cells.forEach(c => {
        const x = p0.x + cx[c.c], y = p0.y + ry[c.r], w = cx[Math.min(nc, c.c + c.cs)] - cx[c.c], h = ry[Math.min(nr, c.r + c.rs)] - ry[c.r], f = fills[c.bf] || {};
        if (f.bg) out.push(box(x, y, w, h, 'background:' + f.bg));
        const m = c.hasM && c.cm ? c.cm : im, ml = U(num(m, 'left')), mr = U(num(m, 'right')), mt = U(num(m, 'top')), mb = U(num(m, 'bottom'));
        if (c.sub) renderSub(c.sub, x + ml, y + mt, Math.max(1, w - ml - mr), Math.max(1, h - mt - mb), c.sub.getAttribute('vertAlign'), out);
        const L = (b, x1, y1, w1, h1) => { if (b) lines.push(box(x1, y1, w1, h1, 'background:' + b.c)); };
        const tw = b => (b ? b.w : 0);
        L(f.t, x - tw(f.t) / 2, y - tw(f.t) / 2, w + tw(f.t), tw(f.t)); L(f.b, x - tw(f.b) / 2, y + h - tw(f.b) / 2, w + tw(f.b), tw(f.b));
        L(f.l, x - tw(f.l) / 2, y - tw(f.l) / 2, tw(f.l), h + tw(f.l)); L(f.r, x + w - tw(f.r) / 2, y - tw(f.r) / 2, tw(f.r), h + tw(f.r));
      });
      lines.forEach(l => out.push(l));
    }

    function picture(e, o, out, ox, oy, child) {
      const cur = kid(e, 'curSz'), org = kid(e, 'orgSz'), sz = kid(e, 'sz');
      let w = num(cur, 'width'), h = num(cur, 'height'); if (!w || !h) { w = num(sz, 'width') || num(org, 'width'); h = num(sz, 'height') || num(org, 'height'); }
      const W = U(w), H = U(h), pp = child ? { x: ox, y: oy } : place(e, W, H, o), img = kid(e, 'img'), im = img && imgs[img.getAttribute('binaryItemIDRef')];
      if (!im) return; const clip = kid(e, 'imgClip'), dim = kid(e, 'imgDim'); let iw = W, ih = H, il = 0, it = 0;
      const dw = num(dim, 'dimwidth'), dh = num(dim, 'dimheight'), l = num(clip, 'left'), r = num(clip, 'right'), t = num(clip, 'top'), b = num(clip, 'bottom');
      if (dw && dh && r > l && b > t) { const sx = W / (r - l), sy = H / (b - t); iw = dw * sx; ih = dh * sy; il = -l * sx; it = -t * sy; }
      out.push(box(pp.x, pp.y, W, H, 'overflow:hidden', '<img src="' + im.url + '" style="position:absolute;left:' + px(il) + ';top:' + px(it) + ';width:' + px(iw) + ';height:' + px(ih) + '"/>'));
    }

    function shape(e, o, out, ox, oy, child) {                // 글상자(사각형)·묶음 개체
      const nm = e.localName;
      if (nm === 'container') {
        const sz = kid(e, 'sz'), cur = kid(e, 'curSz'), W = num(sz, 'width') || num(cur, 'width'), H = num(sz, 'height') || num(cur, 'height'), p0 = child ? { x: ox, y: oy } : place(e, U(W), U(H), o);
        kids(e).forEach(c => { if (['rect', 'container', 'pic', 'ellipse', 'line'].includes(c.localName)) { const of = kid(c, 'offset'); shape(c, o, out, p0.x + U(num(of, 'x')), p0.y + U(num(of, 'y')), true); } }); return;
      }
      if (nm === 'pic') return picture(e, o, out, ox, oy, child);
      if (nm !== 'rect' && nm !== 'ellipse') return;
      const sz = kid(e, 'sz'), cur = kid(e, 'curSz'); let w = num(cur, 'width'), h = num(cur, 'height'); if (!w || !h) { w = num(sz, 'width'); h = num(sz, 'height'); }
      const W = U(w), H = U(h), p0 = child ? { x: ox, y: oy } : place(e, W, H, o), ls = kid(e, 'lineShape'), fb = kid(e, 'fillBrush'), wb = fb && kid(fb, 'winBrush'), fc = wb && wb.getAttribute('faceColor');
      const lw = ls && ls.getAttribute('style') !== 'NONE' ? Math.max(1, num(ls, 'width') / 75) : 0;
      out.push(box(p0.x, p0.y, W, H, 'box-sizing:border-box;' + (fc && fc !== 'none' ? 'background:' + fc + ';' : '') + (lw ? 'border:' + px(lw) + ' solid ' + (ls.getAttribute('color') || '#000') + ';' : '') + (nm === 'ellipse' ? 'border-radius:50%;' : '')));
      const dt = kid(e, 'drawText'); if (dt) { const tm = kid(dt, 'textMargin'), sub = kid(dt, 'subList'), ml = U(num(tm, 'left')), mr = U(num(tm, 'right')), mt = U(num(tm, 'top')), mb = U(num(tm, 'bottom')); if (sub) renderSub(sub, p0.x + ml, p0.y + mt, W - ml - mr, H - mt - mb, sub.getAttribute('vertAlign'), out); }
    }

    /* 한글이 줄 위치(lineseg)를 적어 두지 않은 문서(다른 프로그램이 만든 HWPX)용: 글자 크기로 줄을 어림잡아 위에서부터 차례로 쌓음 */
    function synth(pr, chs, objs, wPx, flow, top) {
      const cp = chs.length ? chs[0].cp : null, h = (chars[cp] || chars['0'] || { h: 1000 }).h, avail = Math.max(1500, wPx * 75 - pr.left - pr.right), pitch = Math.round(h * pr.ls / 100), segs = [];
      let v = flow.v + pr.prev; const bodyH = top ? S.bh * 75 : Infinity;
      let objH = 0; objs.forEach(ob => { const sz = kid(ob, 'sz') || kid(ob, 'curSz'), pos = kid(ob, 'pos'); if (ob.localName === 'tbl' || (pos && pos.getAttribute('treatAsChar') === '1')) objH = Math.max(objH, num(sz, 'height')); });
      const lines = []; let cur = 0, wsum = 0, start = 0;
      chs.forEach((c, i) => { const ch = c.ch, hh = (chars[c.cp] || { h }).h; if (ch === '\n') { lines.push(start); start = i + 1; wsum = 0; return; } const cw = (/[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 1 : 0.52) * hh; if (wsum + cw > avail && i > start) { lines.push(start); start = i; wsum = 0; } wsum += cw; });
      lines.push(start); if (top && v + Math.max(pitch, objH) > bodyH && flow.v > 0) v = 0;
      lines.forEach((st, i) => { if (top && v + pitch > bodyH && v > 0) v = 0; segs.push({ textpos: st, vertpos: Math.round(v), vertsize: h, baseline: h * 0.85, spacing: pitch - h, horzpos: Math.max(0, pr.left + (i === 0 ? pr.intent : 0)), horzsize: avail }); v += pitch; });
      if (objH) v = segs[0].vertpos + Math.max(objH, pitch * lines.length);
      flow.v = v + pr.next; if (top) S.flow = flow.v; return segs;
    }

    /* 문단 하나 그리기. o = {x,y,w}: 내용 상자(px). top=true 이면 쪽 넘김을 따라감 */
    function para(p, o, out, top) {
      const pr = paras[p.getAttribute('paraPrIDRef')] || { align: 'JUSTIFY', left: 0, right: 0, intent: 0, prev: 0, next: 0, ls: 160 }; let segs = segsOf(p); const real = segs.length > 0;
      const chs = []; let simple = true; const objs = [];
      kids(p, 'run').forEach(run => {
        const cp = run.getAttribute('charPrIDRef');
        kids(run).forEach(c => {
          const n = c.localName;
          if (n === 't') {
            for (let q = c.firstChild; q; q = q.nextSibling) {
              if (q.nodeType === 3) for (const ch of q.nodeValue) chs.push({ ch, cp });
              else if (q.nodeType === 1) { simple = false; const k = q.localName; chs.push({ ch: k === 'tab' ? ' ' : k === 'fwSpace' ? '　' : k === 'nbSpace' ? ' ' : k === 'lineBreak' ? '\n' : k === 'hyphen' ? '-' : '', cp }); }
            }
          } else if (['tbl', 'pic', 'rect', 'ellipse', 'container', 'line'].includes(n)) { objs.push(c); simple = false; }
          else if (n === 'secPr' || n === 'ctrl') simple = false;
        });
      });
      const al = { LEFT: 'left', RIGHT: 'right', CENTER: 'center', JUSTIFY: 'justify', DISTRIBUTE: 'justify', DISTRIBUTE_SPACE: 'justify' }[pr.align] || 'left';
      let hp = null;
      const target = () => (top ? hp.items : out);
      if (!real && top && p.getAttribute('pageBreak') === '1') S.flowObj.v = 0;
      if (!real) segs = synth(pr, chs, objs, top ? S.bw : o.w, top ? S.flowObj : (o.flow || { v: 0 }), top);
      if (segs.length) {
        const f = segs[0];
        if (top) { if (f.vertpos < S.lastV || (p.getAttribute('pageBreak') === '1' && S.lastV > 0 && f.vertpos <= S.lastV)) newPage(); }
        if (top) hp = page;
        const baseX = top ? S.bl : o.x, baseY = top ? S.bt : o.y, ow = top ? S.bw : o.w;
        objs.forEach(ob => { const oo = { x: baseX + U(f.horzpos), y: baseY + U(f.vertpos), w: U(f.horzsize) || ow, align: al.toUpperCase() }; const dst = target();
          if (ob.localName === 'tbl' && top) spread(ob, oo, dst); else if (ob.localName === 'tbl') table(ob, oo, dst); else if (ob.localName === 'pic') picture(ob, oo, dst, 0, 0, false); else shape(ob, oo, dst, 0, 0, false); });
        if (simple && chs.length) {                           // 줄마다 한컴이 정한 자리에 그대로
          for (let i = 0; i < segs.length; i++) {
            const s = segs[i], nx = i + 1 < segs.length ? segs[i + 1].textpos : chs.length; if (top && i > 0 && s.vertpos < segs[i - 1].vertpos) { newPage(); hp = page; }
            const txt = chs.slice(s.textpos, nx).filter(c => c.ch !== '\n'); if (!txt.length) continue;
            const h = U(s.vertsize), last = i === segs.length - 1, jus = al === 'justify' && !last;
            target().push(box(baseX + U(s.horzpos), baseY + U(s.vertpos), U(s.horzsize) || ow, h, 'line-height:' + px(h) + ';white-space:' + (jus ? 'nowrap' : 'pre') + ';text-align:' + (jus ? 'justify' : al === 'justify' ? 'left' : al) + (jus ? ';text-align-last:justify' : ''), runsToHtml(txt)));
          }
        } else if (chs.some(c => c.ch.trim())) {              // 개체가 섞인 문단: 브라우저가 줄을 나눔
          const pitch = segs.length > 1 ? Math.max(1, U(segs[1].vertpos - segs[0].vertpos)) : U(f.vertsize + f.spacing);
          target().push(box(baseX + U(f.horzpos), baseY + U(f.vertpos), (U(f.horzsize) || ow) + 4, pitch * Math.max(1, segs.length), 'line-height:' + px(pitch) + ';white-space:pre-wrap;word-break:keep-all;text-align:' + (al === 'justify' ? 'left' : al), runsToHtml(chs.filter(c => c.ch !== '\n'))));
        }
        if (top) S.lastV = segs[segs.length - 1].vertpos;
      }
    }

    /* 한 칸이 여러 쪽에 걸쳐 이어지는 표(칸 안 내용이 쪽 아래로 넘침): 넘친 부분을 다음 쪽들에 나눠 그림 */
    function spread(ob, oo, dst) {
      const tmp = []; table(ob, oo, tmp); const mb = tmp.reduce((m, i) => Math.max(m, i.y + i.h), 0);
      if (mb <= S.ph + 2) { tmp.forEach(i => dst.push(i)); return; }
      const first = pages.length - 1, per = Math.max(200, S.bh), K = Math.min(60, Math.floor((mb - 0.01 - S.bt) / per));
      while (pages.length < first + 1 + K) newPage();
      tmp.forEach(i => {
        const k0 = i.y < S.bt + per ? 0 : Math.min(K, Math.floor((i.y - S.bt) / per)), k1 = i.h > 120 ? Math.min(K, Math.floor((i.y + i.h - 0.01 - S.bt) / per)) : k0;
        for (let k = k0; k <= k1; k++) pages[first + k].items.push(k ? { y: i.y - k * per, h: i.h, mk: i.mk } : i);
      });
    }
    function newPage() { page = { items: [], w: S.pw, h: S.ph }; pages.push(page); S.lastV = -1; }

    function section(doc) {
      const sp = desc(doc, 'secPr')[0], pp = sp && kid(sp, 'pagePr'), mg = pp && kid(pp, 'margin');
      let pw = U(num(pp, 'width', 59528)), ph = U(num(pp, 'height', 84186)); if (pp && pp.getAttribute('landscape') === 'NARROWLY') { const t = pw; pw = ph; ph = t; }   // 가로 용지는 가로·세로를 맞바꿈
      S = { flowObj: { v: 0 }, pw, ph, bl: U(num(mg, 'left', 8504) + num(mg, 'gutter', 0)), bt: U(num(mg, 'top', 5668) + num(mg, 'header', 4252)), bw: 0, bh: 0, lastV: -1 };
      S.bw = pw - S.bl - U(num(mg, 'right', 8504)); S.bh = ph - S.bt - U(num(mg, 'bottom', 4252) + num(mg, 'footer', 4252));
      newPage(); S.lastV = -1;
      kids(doc.documentElement, 'p').forEach(p => para(p, { x: S.bl, y: S.bt, w: S.bw }, null, true));
      if (!page.items.length && pages.length > 1) pages.pop();
    }
    return { section, pages: () => pages };
  }

  async function renderPage(pg, scale) {
    const html = '<div xmlns="http://www.w3.org/1999/xhtml" style="position:relative;width:' + pg.w + 'px;height:' + pg.h + 'px;background:#fff;overflow:hidden;font-family:\'Malgun Gothic\',\'Noto Sans KR\',sans-serif">' + pg.items.map(i => i.mk(i.y)).join('') + '</div>';
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + pg.w + '" height="' + pg.h + '"><foreignObject x="0" y="0" width="' + pg.w + '" height="' + pg.h + '">' + html + '</foreignObject></svg>';
    const img = new Image(); img.decoding = 'sync';
    await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error('쪽을 그릴 수 없습니다.')); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); });
    const c = document.createElement('canvas'); c.width = Math.round(pg.w * scale); c.height = Math.round(pg.h * scale); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
    const b = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.84)); return new Uint8Array(await b.arrayBuffer());
  }

  window.hwpxToPdf = async function (buf, progress) {
    const say = progress || (() => {}); say('파일 읽는 중…');
    const z = await unzip(buf), headDoc = await xml(z, 'Contents/header.xml'); if (!headDoc) throw new Error('한글(HWPX) 문서가 아닙니다. (.hwp 는 한글에서 HWPX로 저장한 뒤 올려 주세요)');
    const hpf = await xml(z, 'Contents/content.hpf'); let secNames = z.names.filter(n => /^Contents\/section\d+\.xml$/i.test(n)).sort((a, b) => parseInt(a.match(/\d+/)[0]) - parseInt(b.match(/\d+/)[0]));
    const secs = []; for (const n of secNames) secs.push(await xml(z, n)); if (!secs.length) throw new Error('본문을 찾을 수 없습니다.');
    say('그림 읽는 중…'); const imgs = await loadImages(z, secs, hpf);
    say('쪽 나누는 중…'); const eng = makeEngine(parseHead(headDoc), imgs); secs.forEach(d => eng.section(d));
    const pages = eng.pages(); const doc = await PDFLib.PDFDocument.create();
    for (let i = 0; i < pages.length; i++) {
      say('쪽 그리는 중… ' + (i + 1) + ' / ' + pages.length);
      const jpg = await doc.embedJpg(await renderPage(pages[i], 1.6)), w = pages[i].w * 0.75, h = pages[i].h * 0.75;
      doc.addPage([w, h]).drawImage(jpg, { x: 0, y: 0, width: w, height: h });
      await new Promise(r => setTimeout(r, 0));
    }
    return new Uint8Array(await doc.save());
  };
})();
