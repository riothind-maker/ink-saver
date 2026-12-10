/* InkSaver engine: rewrites PDF content streams so that
 *  - all text is drawn in pure black
 *  - images (XObject + inline) are removed
 *  - coloured background fills / boxes / gradients are removed
 *    (thin lines, borders and logo-like vector artwork are kept, in black)
 * Positions, sizes and fonts are untouched because only colour, image and
 * fill-painting operators are changed.
 * Works in the browser (window.InkSaver) and in Node (module.exports).
 */
(function (root) {
  'use strict';

  const WS = new Uint8Array(256);
  [0, 9, 10, 12, 13, 32].forEach((c) => (WS[c] = 1));
  const DELIM = new Uint8Array(256);
  '()<>[]{}/%'.split('').forEach((c) => (DELIM[c.charCodeAt(0)] = 1));

  const enc = (s) => {
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 255;
    return out;
  };
  const latin = (b, s, e) => {
    let r = '';
    for (let i = s; i < e; i++) r += String.fromCharCode(b[i]);
    return r;
  };

  // ---------- tokenizer: returns [{op, args:[{t,v,s,e}], s, e}] ----------
  function tokenize(b) {
    const ops = [];
    let args = [];
    let i = 0;
    const n = b.length;

    function skipString(p) { // p at '('
      let depth = 0;
      for (; p < n; p++) {
        const c = b[p];
        if (c === 92) { p++; continue; } // backslash
        if (c === 40) depth++;
        else if (c === 41) { depth--; if (depth === 0) return p + 1; }
      }
      return n;
    }
    function skipHex(p) { // p at '<' (not '<<')
      while (p < n && b[p] !== 62) p++;
      return Math.min(n, p + 1);
    }
    function skipComposite(p, open, close) { // arrays / dicts, nested
      let depth = 0;
      while (p < n) {
        const c = b[p];
        if (c === 40) { p = skipString(p); continue; }
        if (c === 37) { while (p < n && b[p] !== 10 && b[p] !== 13) p++; continue; }
        if (open === 91) {
          if (c === 91) depth++;
          else if (c === 93) { depth--; if (depth === 0) return p + 1; }
          else if (c === 60 && b[p + 1] !== 60) { p = skipHex(p); continue; }
        } else {
          if (c === 60 && b[p + 1] === 60) { depth++; p += 2; continue; }
          if (c === 62 && b[p + 1] === 62) { depth--; p += 2; if (depth === 0) return p; continue; }
          if (c === 60) { p = skipHex(p); continue; }
        }
        p++;
      }
      return n;
    }
    function regularEnd(p) {
      while (p < n && !WS[b[p]] && !DELIM[b[p]]) p++;
      return p;
    }

    while (i < n) {
      const c = b[i];
      if (WS[c]) { i++; continue; }
      if (c === 37) { while (i < n && b[i] !== 10 && b[i] !== 13) i++; continue; }
      const s = i;
      if (c === 40) { i = skipString(i); args.push({ t: 'str', s, e: i }); continue; }
      if (c === 60) {
        if (b[i + 1] === 60) { i = skipComposite(i, 60, 62); args.push({ t: 'dict', s, e: i }); }
        else { i = skipHex(i); args.push({ t: 'hex', s, e: i }); }
        continue;
      }
      if (c === 91) { i = skipComposite(i, 91, 93); args.push({ t: 'arr', s, e: i }); continue; }
      if (c === 47) { i = regularEnd(i + 1); args.push({ t: 'name', v: latin(b, s + 1, i), s, e: i }); continue; }
      if (DELIM[c]) { i++; continue; } // stray delimiter – ignore
      i = regularEnd(i);
      if (i === s) { i++; continue; }
      const word = latin(b, s, i);
      if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) { args.push({ t: 'num', v: parseFloat(word), s, e: i }); continue; }
      if (word === 'true' || word === 'false' || word === 'null') { args.push({ t: 'kw', v: word, s, e: i }); continue; }
      if (word === 'BI') {
        // inline image: BI <dict entries> ID <data> EI
        let p = i;
        let idPos = -1;
        while (p < n) {
          if (b[p] === 40) { p = skipString(p); continue; }
          if (b[p] === 73 && b[p + 1] === 68 && (p === 0 || WS[b[p - 1]] || DELIM[b[p - 1]]) &&
              (p + 2 >= n || WS[b[p + 2]])) { idPos = p; break; }
          p++;
        }
        let end = n;
        if (idPos >= 0) {
          p = idPos + 3;
          while (p < n - 1) {
            if (b[p] === 69 && b[p + 1] === 73 && WS[b[p - 1]] && (p + 2 >= n || WS[b[p + 2]] || DELIM[b[p + 2]])) {
              end = p + 2; break;
            }
            p++;
          }
        }
        i = end;
        ops.push({ op: 'BI', args: [], s, e: i });
        args = [];
        continue;
      }
      ops.push({ op: word, args, s: args.length ? args[0].s : s, e: i });
      args = [];
    }
    return ops;
  }

  // operands inside a TJ array (strings, hex strings, numbers)
  function tokenizeOperands(b) {
    const out = [];
    const ops = tokenize(enc_concat(b, ' Tj'));
    if (ops.length) return ops[ops.length - 1].args.concat();
    return out;
  }
  function enc_concat(b, s) {
    const out = new Uint8Array(b.length + s.length);
    out.set(b, 0);
    for (let i = 0; i < s.length; i++) out[b.length + i] = s.charCodeAt(i);
    return out;
  }

  // ---------- small helpers ----------
  const mul = (m, n) => [
    m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
  ];
  const nums = (args) => args.filter((a) => a.t === 'num').map((a) => a.v);

  function decodeLiteral(b, s, e) { // b[s] === '(' ; returns byte array
    const out = [];
    for (let i = s + 1; i < e - 1; i++) {
      let c = b[i];
      if (c === 92) {
        c = b[++i];
        if (c >= 48 && c <= 55) {
          let v = c - 48;
          for (let k = 0; k < 2 && b[i + 1] >= 48 && b[i + 1] <= 55; k++) v = v * 8 + (b[++i] - 48);
          out.push(v & 255);
        } else if (c === 110) out.push(10); else if (c === 114) out.push(13);
        else if (c === 116) out.push(9); else if (c === 98) out.push(8); else if (c === 102) out.push(12);
        else if (c === 13) { if (b[i + 1] === 10) i++; } else if (c === 10) { /* continuation */ }
        else out.push(c);
      } else out.push(c);
    }
    return out;
  }
  function decodeHex(b, s, e) {
    const hex = latin(b, s + 1, e - 1).replace(/[^0-9a-fA-F]/g, '');
    const out = [];
    for (let i = 0; i < hex.length; i += 2) out.push(parseInt((hex[i] + (hex[i + 1] || '0')), 16));
    return out;
  }
  function stringBytes(b, tok) {
    return tok.t === 'str' ? decodeLiteral(b, tok.s, tok.e) : decodeHex(b, tok.s, tok.e);
  }

  function makeEngine(PDFLib) {
    const { PDFName, PDFDict, PDFArray, PDFRef, PDFRawStream, PDFNumber, decodePDFRawStream } = PDFLib;

    function lookup(ctx, o) { return o instanceof PDFRef ? ctx.lookup(o) : o; }
    function dictGet(ctx, dict, key) {
      if (!dict || !(dict instanceof PDFDict || (dict && dict.dict instanceof PDFDict))) return undefined;
      const d = dict instanceof PDFDict ? dict : dict.dict;
      return lookup(ctx, d.get(PDFName.of(key)));
    }
    function decodeStream(s) {
      if (s instanceof PDFRawStream) return decodePDFRawStream(s).decode();
      if (typeof s.getContents === 'function') return s.getContents();
      throw new Error('Unsupported stream');
    }
    function nameOf(o) { return o instanceof PDFName ? o.asString().slice(1) : null; }

    function colorKind(ctx, resources, csName) {
      if (!csName) return 'other';
      if (csName === 'DeviceGray' || csName === 'G' || csName === 'CalGray') return 'gray';
      if (csName === 'DeviceRGB' || csName === 'RGB' || csName === 'CalRGB') return 'rgb';
      if (csName === 'DeviceCMYK' || csName === 'CMYK') return 'cmyk';
      const csDict = dictGet(ctx, resources, 'ColorSpace');
      const cs = csDict ? lookup(ctx, csDict.get(PDFName.of(csName))) : undefined;
      if (cs instanceof PDFName) return colorKind(ctx, null, nameOf(cs));
      if (cs instanceof PDFArray) {
        const fam = nameOf(lookup(ctx, cs.get(0)));
        if (fam === 'ICCBased') {
          const st = lookup(ctx, cs.get(1));
          const N = st && st.dict && lookup(ctx, st.dict.get(PDFName.of('N')));
          const k = N instanceof PDFNumber ? N.asNumber() : 0;
          return k === 1 ? 'gray' : k === 3 ? 'rgb' : k === 4 ? 'cmyk' : 'other';
        }
        if (fam === 'CalRGB') return 'rgb';
        if (fam === 'CalGray') return 'gray';
      }
      return 'other';
    }
    function isWhite(kind, v) {
      if (!v || !v.length) return false;
      const T = 0.97;
      if (kind === 'gray' && v.length === 1) return v[0] >= T;
      if (kind === 'rgb' && v.length === 3) return v.every((x) => x >= T);
      if (kind === 'cmyk' && v.length === 4) return v.every((x) => x <= 1 - T);
      return false;
    }

    const fontCache = new Map();
    function fontInfo(fontRef, font) {
      const key = fontRef instanceof PDFRef ? fontRef.toString() : font;
      if (fontCache.has(key)) return fontCache.get(key);
      const info = { twoByte: false, sure: true, widths: new Map(), dw: 500, type3: false };
      try {
        const ctx = font.context;
        const g = (d, k) => lookup(ctx, d.get(PDFName.of(k)));
        const num = (x) => { x = lookup(ctx, x); return x instanceof PDFNumber ? x.asNumber() : 0; };
        const sub = nameOf(g(font, 'Subtype'));
        if (sub === 'Type0') {
          info.twoByte = true; // Identity-H / UCS-2 style encodings (by far the most common)
          const encn = nameOf(g(font, 'Encoding'));
          info.sure = encn === 'Identity-H' || encn === 'Identity-V';
          const desc = g(font, 'DescendantFonts');
          const df = desc instanceof PDFArray ? lookup(ctx, desc.get(0)) : null;
          if (df) {
            const dw = g(df, 'DW'); info.dw = dw instanceof PDFNumber ? dw.asNumber() : 1000;
            const W = g(df, 'W');
            if (W instanceof PDFArray) {
              const a = W.asArray().map((x) => lookup(ctx, x));
              for (let i = 0; i < a.length;) {
                const first = num(a[i]);
                if (a[i + 1] instanceof PDFArray) {
                  a[i + 1].asArray().forEach((w, k) => info.widths.set(first + k, num(w)));
                  i += 2;
                } else {
                  const last = num(a[i + 1]); const w = num(a[i + 2]);
                  for (let c = first; c <= last && c - first < 70000; c++) info.widths.set(c, w);
                  i += 3;
                }
              }
            }
          }
        } else {
          const fc = g(font, 'FirstChar'); const W = g(font, 'Widths');
          let scale = 1;
          if (sub === 'Type3') {
            info.type3 = true;
            const fm = g(font, 'FontMatrix');
            if (fm instanceof PDFArray) scale = num(fm.get(0)) * 1000;
          }
          if (W instanceof PDFArray) {
            const f0 = fc instanceof PDFNumber ? fc.asNumber() : 0;
            W.asArray().forEach((w, k) => info.widths.set(f0 + k, num(w) * scale));
          }
          const fd = g(font, 'FontDescriptor');
          const mw = fd ? g(fd, 'MissingWidth') : null;
          info.dw = mw instanceof PDFNumber ? mw.asNumber() : 500;
        }
      } catch (e) { /* fall back to defaults */ }
      fontCache.set(key, info);
      return info;
    }

    // ---- PNG predictor (DecodeParms /Predictor >= 10) ----
    function unPredict(data, colors, bpc, columns) {
      const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
      const rowLen = Math.ceil((colors * bpc * columns) / 8);
      const rows = Math.floor(data.length / (rowLen + 1));
      const out = new Uint8Array(rows * rowLen);
      let prev = new Uint8Array(rowLen);
      for (let r = 0; r < rows; r++) {
        const ft = data[r * (rowLen + 1)];
        const src = data.subarray(r * (rowLen + 1) + 1, (r + 1) * (rowLen + 1));
        const cur = out.subarray(r * rowLen, (r + 1) * rowLen);
        for (let i = 0; i < rowLen; i++) {
          const a = i >= bpp ? cur[i - bpp] : 0, up = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
          let v = src[i];
          if (ft === 1) v += a;
          else if (ft === 2) v += up;
          else if (ft === 3) v += (a + up) >> 1;
          else if (ft === 4) { const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
          cur[i] = v & 255;
        }
        prev = cur;
      }
      return out;
    }

    async function process(bytes, opts = {}) {
      const o = Object.assign({ removeImages: true, keepGraphics: true, removeBackgrounds: true, dropHiddenText: true, thinLine: 2.5 }, opts);
      const doc = await PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
      if (doc.isEncrypted) {
        const err = new Error('This PDF is password-protected or locked, so it can’t be changed. Open it, choose Print and then “Save as PDF” to make an unlocked copy, and load that instead.');
        err.code = 'ENCRYPTED';
        throw err;
      }
      const ctx = doc.context;
      const stats = { pages: 0, textOps: 0, images: 0, inlineImages: 0, graphicsKept: 0, fillsRemoved: 0, shadings: 0, hiddenText: 0, warnings: [], scannedPages: [] };
      const imageRefs = new Set();
      const doneForms = new Set();
      const doneType3 = new Set();
      const graphicCache = new Map();
      const g = (d, k) => lookup(ctx, (d instanceof PDFDict ? d : d.dict).get(PDFName.of(k)));
      const numOf = (x, dflt) => { x = lookup(ctx, x); return x instanceof PDFNumber ? x.asNumber() : dflt; };
      const COLOR_OPS = new Set(['cs', 'CS', 'sc', 'scn', 'SC', 'SCN', 'g', 'G', 'rg', 'RG', 'k', 'K']);

      function filterOk(st) {
        const f = lookup(ctx, st.dict.get(PDFName.of('Filter')));
        if (f === undefined) return true;
        const names = f instanceof PDFArray ? f.asArray().map((x) => nameOf(lookup(ctx, x))) : [nameOf(f)];
        return names.every((n) => n === 'FlateDecode' || n === 'Fl' || n === 'LZWDecode' || n === 'LZW');
      }
      function rawPixels(st) {
        let data = decodeStream(st);
        let dp = lookup(ctx, st.dict.get(PDFName.of('DecodeParms')));
        if (dp instanceof PDFArray) dp = lookup(ctx, dp.get(0));
        if (dp instanceof PDFDict) {
          const pred = numOf(dp.get(PDFName.of('Predictor')), 1);
          if (pred >= 10) data = unPredict(data, numOf(dp.get(PDFName.of('Colors')), 1), numOf(dp.get(PDFName.of('BitsPerComponent')), 8), numOf(dp.get(PDFName.of('Columns')), 1));
          else if (pred !== 1) return null;
        }
        return data;
      }
      // colour space of an image -> {n, lut?:{base n, table}} or null
      function imageSpace(cs) {
        cs = lookup(ctx, cs);
        const nm = nameOf(cs);
        if (nm === 'DeviceGray' || nm === 'G' || nm === 'CalGray') return { n: 1 };
        if (nm === 'DeviceRGB' || nm === 'RGB' || nm === 'CalRGB') return { n: 3 };
        if (nm === 'DeviceCMYK' || nm === 'CMYK') return { n: 4 };
        if (cs instanceof PDFArray) {
          const fam = nameOf(lookup(ctx, cs.get(0)));
          if (fam === 'ICCBased') { const N = numOf(lookup(ctx, cs.get(1)).dict.get(PDFName.of('N')), 0); return N ? { n: N } : null; }
          if (fam === 'CalRGB') return { n: 3 };
          if (fam === 'CalGray') return { n: 1 };
          if (fam === 'Indexed' || fam === 'I') {
            const base = imageSpace(cs.get(1));
            const lk = lookup(ctx, cs.get(3));
            let table = null;
            if (lk && typeof lk.asBytes === 'function') table = lk.asBytes();
            else if (lk && lk.dict) table = decodeStream(lk);
            return base && !base.lut && table ? { n: 1, lut: { n: base.n, table } } : null;
          }
        }
        return null;
      }
      const lum = (c, n) => n === 1 ? c[0] : n === 3 ? 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2] : n === 4 ? 255 - Math.min(255, 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2] + c[3]) : c[0];

      // Is this picture really lettering / a logo (one flat colour on a transparent background)?
      // Decided before the pages are rewritten, because JPEG colour data has to be decoded asynchronously.
      async function classify(ref, xo) {
        const key = ref.toString();
        if (graphicCache.has(key)) return;
        let res = false;
        try {
          const d = xo.dict;
          const sm = lookup(ctx, d.get(PDFName.of('SMask')));
          if (sm && sm.dict && filterOk(sm) && numOf(sm.dict.get(PDFName.of('BitsPerComponent')), 8) === 8) {
            const sW = numOf(sm.dict.get(PDFName.of('Width')), 0), sH = numOf(sm.dict.get(PDFName.of('Height')), 0);
            const al = rawPixels(sm);
            if (al && sW && sH && al.length >= sW * sH) {
              // how much of the picture is opaque? (a photo with a soft edge is mostly opaque)
              let op = 0, seen = 0;
              const st = Math.max(1, Math.floor((sW * sH) / 160000));
              for (let i = 0; i < sW * sH; i += st) { seen++; if (al[i] >= 128) op++; }
              const cover = op / Math.max(1, seen);
              if (op > 0 && cover <= 0.9) {
                // colour pixels: { W, H, n, get(i) -> component array }
                let W = numOf(d.get(PDFName.of('Width')), 0), H = numOf(d.get(PDFName.of('Height')), 0);
                let px = null, n = 0, stride = 0, lut = null;
                const f = lookup(ctx, d.get(PDFName.of('Filter')));
                const fname = f instanceof PDFArray ? (f.size() === 1 ? nameOf(lookup(ctx, f.get(0))) : null) : nameOf(f);
                if (filterOk(xo) && numOf(d.get(PDFName.of('BitsPerComponent')), 8) === 8) {
                  const sp = imageSpace(d.get(PDFName.of('ColorSpace')));
                  if (sp) { px = rawPixels(xo); n = sp.lut ? sp.lut.n : sp.n; stride = sp.lut ? 1 : sp.n; lut = sp.lut; }
                } else if ((fname === 'DCTDecode' || fname === 'DCT') && o.decodeJpeg) {
                  const img = await o.decodeJpeg(xo.contents);
                  if (img && img.data) { px = img.data; W = img.width; H = img.height; n = 3; stride = 4; }
                }
                if (px && W && H && px.length >= W * H * stride) {
                  const total = W * H, step = Math.max(1, Math.floor(total / 160000));
                  let cnt = 0, sum = 0, sq = 0;
                  const c = [0, 0, 0, 0];
                  for (let i = 0; i < total; i += step) {
                    const x = i % W, y = (i / W) | 0;
                    if (al[((y * sH / H) | 0) * sW + ((x * sW / W) | 0)] < 128) continue;
                    cnt++;
                    if (lut) { const idx = px[i]; for (let k = 0; k < n; k++) c[k] = lut.table[idx * n + k] || 0; }
                    else for (let k = 0; k < n; k++) c[k] = px[i * stride + k];
                    const L = lum(c, n);
                    sum += L; sq += L * L;
                  }
                  if (cnt > 0) {
                    const mean = sum / cnt, sd = Math.sqrt(Math.max(0, sq / cnt - mean * mean));
                    res = sd < 32;
                  }
                }
              }
            }
          }
        } catch (e) { res = false; }
        graphicCache.set(key, res);
        if (res) {
          // repaint the picture solid black, keeping its transparency as the shape
          const d = xo.dict;
          const W = numOf(d.get(PDFName.of('Width')), 1), H = numOf(d.get(PDFName.of('Height')), 1);
          const st = ctx.flateStream(new Uint8Array(W * H));
          for (const k of ['Type', 'Subtype', 'Width', 'Height', 'SMask', 'Interpolate']) { const v = d.get(PDFName.of(k)); if (v !== undefined) st.dict.set(PDFName.of(k), v); }
          st.dict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceGray'));
          st.dict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
          const sm = lookup(ctx, d.get(PDFName.of('SMask')));
          if (sm && sm.dict) sm.dict.delete(PDFName.of('Matte'));
          ctx.assign(ref, st);
        }
      }
      const isGraphic = (ref) => graphicCache.get(ref.toString()) === true;

      // Type3 fonts whose glyphs set their own colour (d0): strip that colour so the glyph takes the text colour (black)
      function processType3(fontDict) {
        const key = fontDict;
        if (doneType3.has(key)) return;
        doneType3.add(key);
        const procs = lookup(ctx, fontDict.get(PDFName.of('CharProcs')));
        if (!(procs instanceof PDFDict)) return;
        for (const [, ref] of procs.entries()) {
          if (!(ref instanceof PDFRef)) continue;
          const st = ctx.lookup(ref);
          let data;
          try { data = decodeStream(st); } catch (e) { continue; }
          const ops = tokenize(data);
          if (!ops.length || ops[0].op !== 'd0') continue;
          const parts = [];
          for (const op of ops) if (!COLOR_OPS.has(op.op)) parts.push(latin(data, op.s, op.e));
          ctx.assign(ref, newStreamFrom(st.dict, enc(parts.join('\n'))));
        }
      }

      const center = (bx) => [(bx[0] + bx[2]) / 2, (bx[1] + bx[3]) / 2];
      const inside = (p, bx, t = 1) => p[0] >= bx[0] - t && p[0] <= bx[2] + t && p[1] >= bx[1] - t && p[1] <= bx[3] + t;

      function rewrite(b, resources, startCtm, pageArea, pageStats, pageBox) {
        const ops = tokenize(b);
        const items = []; // Uint8Array | {defer: () => string} | null
        const put = (u8) => { items.push(u8); };
        const putRange = (s, e) => put(b.subarray(s, e));
        const putStr = (s) => put(enc(s));

        const blank = () => ({ cs: null, val: null, kind: 'gray', v: [0] });
        let gs = { ctm: startCtm.slice(), fill: blank(), stroke: blank(), fa: 1, smask: false, bmNormal: true, clip: null };
        const stack = [];
        let pendingClip = false;
        let path = null;
        let lastFill = null, lastStroke = null; // colour we last emitted (null = unknown)
        let tm = [1, 0, 0, 1, 0, 0], tlm = [1, 0, 0, 1, 0, 0];
        const ts = { font: null, fs: 0, tc: 0, tw: 0, th: 1, tl: 0, rise: 0, mode: 0 };
        const texts = [];       // {item, order, box, visible}
        const covers = [];      // opaque things painted on top: {order, box}
        const removed = [];     // coloured areas / pictures taken away: {order, box}
        const removedPanels = [];
        const marks = [];       // fills decided once we know whether text sits on them
        let order = 0;

        const clipTo = (bx) => gs.clip ? [Math.max(bx[0], gs.clip[0]), Math.max(bx[1], gs.clip[1]), Math.min(bx[2], gs.clip[2]), Math.min(bx[3], gs.clip[3])] : bx;
        const tx = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
        const boxOf = (pts) => {
          const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
          return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
        };
        const pt = (x, y) => {
          const [X, Y] = tx(gs.ctm, x, y);
          if (!path) path = { x0: X, y0: Y, x1: X, y1: Y, sub: 0, curves: 0, verts: 0 };
          path.x0 = Math.min(path.x0, X); path.x1 = Math.max(path.x1, X);
          path.y0 = Math.min(path.y0, Y); path.y1 = Math.max(path.y1, Y);
          path.verts++;
        };
        const emitColor = (which, c) => {
          const key = 'o' + (c.cs ? c.cs.join(',') : '') + '|' + (c.val ? c.val.join(',') : '');
          if (which === 'f' ? lastFill === key : lastStroke === key) return;
          if (c.cs) putRange(c.cs[0], c.cs[1]);
          if (c.val) putRange(c.val[0], c.val[1]);
          if (!c.cs && !c.val) putStr(which === 'f' ? '0 g' : '0 G');
          if (which === 'f') lastFill = key; else lastStroke = key;
        };
        const emitFixed = (which, v) => {
          if (which === 'f') { if (lastFill === v) return; lastFill = v; putStr(v + ' g'); }
          else { if (lastStroke === v) return; lastStroke = v; putStr(v + ' G'); }
        };
        const overRemoved = (bx, ord) => { const c = center(bx); return removed.some((r) => r.order < ord && inside(c, r.box, 0.5)); };

        function glyphWidth(bytesArr, twoByte) {
          const fi = ts.font || { widths: new Map(), dw: 500 };
          let w = 0;
          if (twoByte) {
            for (let i = 0; i + 1 < bytesArr.length; i += 2) {
              const code = (bytesArr[i] << 8) | bytesArr[i + 1];
              w += ((fi.widths.has(code) ? fi.widths.get(code) : fi.dw) / 1000) * ts.fs + ts.tc;
            }
          } else {
            for (const code of bytesArr) w += ((fi.widths.has(code) ? fi.widths.get(code) : fi.dw) / 1000) * ts.fs + ts.tc + (code === 32 ? ts.tw : 0);
          }
          return w * ts.th;
        }
        function showString(bytesArr) {
          const fi = ts.font;
          if (!fi || !fi.twoByte) return glyphWidth(bytesArr, false);
          if (fi.sure) return glyphWidth(bytesArr, true);
          return Math.max(glyphWidth(bytesArr, true), glyphWidth(bytesArr, false)); // unsure encoding: assume the wider
        }
        function textShow(op) {
          let total = 0;
          if (op.op === 'TJ') {
            const arr = op.args.find((a) => a.t === 'arr');
            if (arr) {
              const sub = b.subarray(arr.s + 1, arr.e - 1);
              for (const t of tokenizeOperands(sub)) {
                if (t.t === 'num') total -= (t.v / 1000) * ts.fs * ts.th;
                else if (t.t === 'str' || t.t === 'hex') total += showString(stringBytes(sub, t));
              }
            }
          } else {
            const st = [...op.args].reverse().find((a) => a.t === 'str' || a.t === 'hex');
            if (st) total = showString(stringBytes(b, st));
          }
          const trm = mul(tm, gs.ctm);
          const lo = -0.25 * ts.fs + ts.rise, hi = 0.85 * ts.fs + ts.rise;
          const box = boxOf([tx(trm, 0, lo), tx(trm, total, lo), tx(trm, 0, hi), tx(trm, total, hi)]);
          tm = mul([1, 0, 0, 1, total, 0], tm);
          return box;
        }
        const nextLine = () => { tlm = mul([1, 0, 0, 1, 0, -ts.tl], tlm); tm = tlm.slice(); };

        for (const op of ops) {
          const name = op.op;
          order++;
          switch (name) {
            case 'q':
              stack.push({ gs: Object.assign({}, gs, { ctm: gs.ctm.slice() }), lf: lastFill, ls: lastStroke });
              putRange(op.s, op.e); break;
            case 'Q': {
              const prev = stack.pop();
              if (prev) { gs = prev.gs; lastFill = prev.lf; lastStroke = prev.ls; }
              putRange(op.s, op.e); break;
            }
            case 'cm': {
              const v = nums(op.args);
              if (v.length === 6) gs.ctm = mul(v, gs.ctm);
              putRange(op.s, op.e); break;
            }
            case 'gs': {
              const nm = op.args.length && op.args[0].t === 'name' ? op.args[0].v : null;
              const egd = dictGet(ctx, resources, 'ExtGState');
              const eg = egd && nm ? lookup(ctx, egd.get(PDFName.of(nm))) : null;
              if (eg instanceof PDFDict) {
                const ca = lookup(ctx, eg.get(PDFName.of('ca')));
                if (ca instanceof PDFNumber) gs.fa = ca.asNumber();
                const sm = lookup(ctx, eg.get(PDFName.of('SMask')));
                if (sm !== undefined) gs.smask = !(sm instanceof PDFName && nameOf(sm) === 'None');
                let bm = lookup(ctx, eg.get(PDFName.of('BM')));
                if (bm instanceof PDFArray) bm = lookup(ctx, bm.get(0));
                if (bm !== undefined) gs.bmNormal = ['Normal', 'Compatible'].includes(nameOf(bm));
              }
              putRange(op.s, op.e); break;
            }
            // ---- colour operators: swallowed, tracked ----
            case 'cs': case 'CS': {
              const nm = op.args.length && op.args[0].t === 'name' ? op.args[0].v : null;
              const c = { cs: [op.s, op.e], val: null, kind: colorKind(ctx, resources, nm), v: null };
              if (name === 'cs') gs.fill = c; else gs.stroke = c;
              break;
            }
            case 'sc': case 'scn': case 'SC': case 'SCN': {
              const prev = name[0] === 's' ? gs.fill : gs.stroke;
              const hasPattern = op.args.some((a) => a.t === 'name');
              const c = { cs: prev.cs, val: [op.s, op.e], kind: hasPattern ? 'other' : prev.kind, v: nums(op.args) };
              if (name[0] === 's') gs.fill = c; else gs.stroke = c;
              break;
            }
            case 'g': case 'rg': case 'k': case 'G': case 'RG': case 'K': {
              const kind = { g: 'gray', rg: 'rgb', k: 'cmyk' }[name.toLowerCase()];
              const c = { cs: null, val: [op.s, op.e], kind, v: nums(op.args) };
              if (name === name.toLowerCase()) gs.fill = c; else gs.stroke = c;
              break;
            }
            // ---- text state ----
            case 'BT': tm = [1, 0, 0, 1, 0, 0]; tlm = [1, 0, 0, 1, 0, 0]; putRange(op.s, op.e); break;
            case 'Tf': {
              const nm = op.args.find((a) => a.t === 'name');
              const v = nums(op.args);
              if (v.length) ts.fs = v[v.length - 1];
              const fd = dictGet(ctx, resources, 'Font');
              const raw = fd && nm ? fd.get(PDFName.of(nm.v)) : undefined;
              const f = lookup(ctx, raw);
              ts.font = f instanceof PDFDict ? fontInfo(raw, f) : null;
              if (ts.font && ts.font.type3) processType3(f);
              putRange(op.s, op.e); break;
            }
            case 'Tc': { const v = nums(op.args); if (v.length) ts.tc = v[0]; putRange(op.s, op.e); break; }
            case 'Tw': { const v = nums(op.args); if (v.length) ts.tw = v[0]; putRange(op.s, op.e); break; }
            case 'Tz': { const v = nums(op.args); if (v.length) ts.th = v[0] / 100; putRange(op.s, op.e); break; }
            case 'TL': { const v = nums(op.args); if (v.length) ts.tl = v[0]; putRange(op.s, op.e); break; }
            case 'Ts': { const v = nums(op.args); if (v.length) ts.rise = v[0]; putRange(op.s, op.e); break; }
            case 'Tr': {
              const v = nums(op.args);
              if (v.length) ts.mode = v[0];
              // "clip only" text (letters used as a window onto a picture or gradient) would vanish once
              // the picture goes: paint it black as well, keeping the clip
              if (ts.mode === 7 && (o.removeImages || o.removeBackgrounds)) { ts.mode = 4; putStr('4 Tr'); }
              else putRange(op.s, op.e);
              break;
            }
            case 'Tm': { const v = nums(op.args); if (v.length === 6) { tm = v.slice(); tlm = v.slice(); } putRange(op.s, op.e); break; }
            case 'Td': case 'TD': {
              const v = nums(op.args);
              if (v.length === 2) { if (name === 'TD') ts.tl = -v[1]; tlm = mul([1, 0, 0, 1, v[0], v[1]], tlm); tm = tlm.slice(); }
              putRange(op.s, op.e); break;
            }
            case 'T*': nextLine(); putRange(op.s, op.e); break;
            case 'Tj': case 'TJ': case "'": case '"': {
              if (name === '"') { const v = nums(op.args); if (v.length >= 2) { ts.tw = v[0]; ts.tc = v[1]; } }
              if (name === "'" || name === '"') nextLine();
              emitFixed('f', '0'); emitFixed('s', '0');
              stats.textOps++;
              const box = textShow(op);
              const visible = ts.mode !== 3 && ts.mode !== 7;
              if (visible) pageStats.visibleText++;
              texts.push({ item: items.length, order, box, visible, clips: ts.mode >= 4 });
              if (o.dropText) break; // background-only copy for Word/PowerPoint export
              putRange(op.s, op.e); break;
            }
            // ---- path construction ----
            case 'm': { const v = nums(op.args); if (v.length >= 2) { pt(v[0], v[1]); path.sub++; } putRange(op.s, op.e); break; }
            case 'l': { const v = nums(op.args); if (v.length >= 2) pt(v[0], v[1]); putRange(op.s, op.e); break; }
            case 'c': case 'v': case 'y': {
              const v = nums(op.args);
              for (let k = 0; k + 1 < v.length; k += 2) pt(v[k], v[k + 1]);
              if (path) path.curves++;
              putRange(op.s, op.e); break;
            }
            case 're': {
              const v = nums(op.args);
              if (v.length === 4) { pt(v[0], v[1]); pt(v[0] + v[2], v[1]); pt(v[0] + v[2], v[1] + v[3]); pt(v[0], v[1] + v[3]); path.sub++; }
              putRange(op.s, op.e); break;
            }
            case 'W': case 'W*': pendingClip = true; putRange(op.s, op.e); break;
            // ---- painting ----
            case 'f': case 'F': case 'f*': case 'B': case 'B*': case 'b': case 'b*': case 'S': case 's': case 'n': {
              const applyClip = () => { if (pendingClip && path) gs.clip = clipTo([path.x0, path.y0, path.x1, path.y1]); pendingClip = false; };
              if (name === 'n' || !path) { applyClip(); putRange(op.s, op.e); path = null; break; }
              const hasFill = name !== 'S' && name !== 's';
              const hasStroke = /^[BbSs]/.test(name);
              const w = path.x1 - path.x0, h = path.y1 - path.y0, area = w * h;
              const box = clipTo([path.x0, path.y0, path.x1, path.y1]);
              const boxy = path.sub <= 2 && path.curves === 0 && path.verts <= 10;
              const visibleFill = gs.fa > 0.05;
              if (hasFill && boxy && gs.fa >= 0.99 && !gs.smask && gs.bmNormal && w > 1 && h > 1) covers.push({ order, box });
              if (!o.removeBackgrounds) {
                if (hasFill) emitColor('f', gs.fill);
                if (hasStroke) emitColor('s', gs.stroke);
                putRange(op.s, op.e); applyClip(); path = null; break;
              }
              const white = isWhite(gs.fill.kind, gs.fill.v);
              const thin = Math.min(w, h) <= o.thinLine;
              const artwork = path.sub >= 3 && path.curves > 0 && area < 0.2 * pageArea;
              const big = area >= 0.2 * pageArea;
              const smallShape = !boxy && area < 0.03 * pageArea;
              // fill decision: 'keep' (white), 'black', 'remove' or 'defer' (depends on whether text sits on it)
              // small boxes: a white one with no text on it, sitting on a removed dark background, is a mark
              // (e.g. an outlined letter "I"); so is a narrow coloured one there
              const smallBox = boxy && area < 0.03 * pageArea && (white || Math.max(w, h) >= 3 * Math.min(w, h));
              let fillMode = 'none';
              if (hasFill) {
                if (thin) fillMode = white ? 'defer' : 'black';
                else if (big && !artwork) fillMode = white ? 'keep' : 'remove';
                else if (artwork || smallShape) fillMode = 'defer';
                else if (smallBox) fillMode = 'deferBox';
                else fillMode = white ? 'keep' : 'remove';
              }
              const bigPanel = Math.min(w, h) > 36 && !artwork;
              if (fillMode === 'remove') {
                stats.fillsRemoved++;
                if (visibleFill) removed.push({ order, box });
                if (bigPanel) removedPanels.push([path.x0, path.y0, path.x1, path.y1]);
              }
              const tracesRemoved = removedPanels.some((r) => Math.abs(r[0] - path.x0) < 2 && Math.abs(r[1] - path.y0) < 2 && Math.abs(r[2] - path.x1) < 2 && Math.abs(r[3] - path.y1) < 2);
              const keepStroke = hasStroke && !(bigPanel && tracesRemoved && fillMode !== 'keep');
              // a white line or outline over a removed dark background would vanish on paper: make it black
              const strokeVal = isWhite(gs.stroke.kind, gs.stroke.v) && !overRemoved(box, order) ? '1' : '0';
              const strokeOnly = name.startsWith('b') ? 's' : 'S';
              const fillOnly = name.endsWith('*') ? 'f*' : 'f';
              const assemble = (fill) => { // fill: null (no fill) or '0'/'1'
                if (fill === null) return keepStroke ? strokeVal + ' G\n' + strokeOnly : 'n';
                return fill + ' g\n' + (keepStroke ? strokeVal + ' G\n' + name : fillOnly);
              };
              if (o.onPaint) o.onPaint({ op: name, fillMode, keepStroke, path, fill: gs.fill, stroke: gs.stroke });
              if (fillMode === 'defer' || fillMode === 'deferBox') {
                marks.push({ item: items.length, order, box, white, assemble, boxOnly: fillMode === 'deferBox' });
                items.push(null); // filled in below
                lastFill = null; lastStroke = null;
              } else {
                const fill = !hasFill || fillMode === 'remove' ? null : fillMode === 'keep' ? '1' : '0';
                const s = assemble(fill);
                if (s === 'n') putStr('n');
                else {
                  if (fill !== null) emitFixed('f', fill);
                  if (keepStroke) emitFixed('s', strokeVal);
                  putStr(fill === null ? strokeOnly : keepStroke ? name : fillOnly);
                }
              }
              applyClip(); path = null; break;
            }
            case 'sh':
              if (o.removeBackgrounds) { stats.shadings++; removed.push({ order, box: gs.clip || pageBox }); break; }
              putRange(op.s, op.e); break;
            case 'BI': {
              const head = latin(b, op.s, Math.min(op.e, op.s + 400));
              const stencil = /\/(IM|ImageMask)\s+true/.test(head.split(/\sID\s/)[0] || '');
              if (o.removeImages && !stencil) { stats.inlineImages++; pageStats.images++; break; }
              if (stencil) pageStats.visibleText++;
              emitFixed('f', '0');
              putRange(op.s, op.e); break;
            }
            case 'Do': {
              const nm = op.args.length && op.args[0].t === 'name' ? op.args[0].v : null;
              const xdict = dictGet(ctx, resources, 'XObject');
              const raw = xdict && nm ? xdict.get(PDFName.of(nm)) : undefined;
              const xo = lookup(ctx, raw);
              const sub = xo && xo.dict ? nameOf(lookup(ctx, xo.dict.get(PDFName.of('Subtype')))) : null;
              if (sub === 'Image' || sub === 'PS') {
                const d = xo.dict;
                const im = lookup(ctx, d.get(PDFName.of('ImageMask')));
                const stencil = !!(im && typeof im.asBoolean === 'function' && im.asBoolean());
                const ibox = clipTo(boxOf([tx(gs.ctm, 0, 0), tx(gs.ctm, 1, 0), tx(gs.ctm, 0, 1), tx(gs.ctm, 1, 1)]));
                const opaque = sub === 'Image' && !stencil && gs.fa >= 0.99 && !gs.smask && gs.bmNormal && !d.get(PDFName.of('SMask')) && !d.get(PDFName.of('Mask'));
                if (opaque) covers.push({ order, box: ibox });
                if (!o.removeImages) { emitFixed('f', '0'); putRange(op.s, op.e); break; }
                // stencil masks are shapes painted in the current colour: keep them, in black
                // pictures of lettering or logos (flat colour on transparency) are kept, in black
                if (sub === 'Image' && (stencil || (o.keepGraphics && raw instanceof PDFRef && isGraphic(raw)))) {
                  stats.graphicsKept++; pageStats.visibleText++;
                  emitFixed('f', '0'); putRange(op.s, op.e); break;
                }
                stats.images++; pageStats.images++;
                if (raw instanceof PDFRef) imageRefs.add(raw);
                if (gs.fa > 0.05) removed.push({ order, box: ibox });
                break;
              }
              if (sub === 'Form' && raw instanceof PDFRef) {
                const mtx = lookup(ctx, xo.dict.get(PDFName.of('Matrix')));
                let fm = [1, 0, 0, 1, 0, 0];
                if (mtx instanceof PDFArray && mtx.size() === 6) fm = mtx.asArray().map((x) => numOf(x, 0));
                processForm(raw, xo, resources, mul(fm, gs.ctm), pageArea, pageStats, pageBox);
              }
              putRange(op.s, op.e); break;
            }
            default:
              putRange(op.s, op.e);
          }
        }

        // shapes whose fate depends on what is drawn on top of them
        for (const m of marks) {
          const textOn = texts.some((t) => t.order > m.order && inside(center(t.box), m.box, 1));
          let fill;
          if (m.white) fill = textOn ? '1' : overRemoved(m.box, m.order) ? '0' : '1';
          else if (m.boxOnly) fill = !textOn && overRemoved(m.box, m.order) ? '0' : null;
          else fill = textOn ? null : '0'; // coloured backdrop under text goes; a lone shape (outlined lettering, icon) prints black
          if (fill === null) stats.fillsRemoved++;
          items[m.item] = enc(m.assemble(fill));
        }

        // drop text that something opaque was painted over (it was hidden in the original)
        if (o.dropHiddenText) {
          for (const t of texts) {
            let [x0, y0, x1, y1] = t.box;
            if (!(x1 > x0) || !(y1 > y0) || t.clips) continue;
            const pad = (x1 - x0) * 0.15; // allow for imperfect width estimates
            x1 += pad;
            const hidden = covers.some((c) => c.order > t.order && c.box[0] - 1 <= x0 && c.box[1] - 1 <= y0 && c.box[2] + 1 >= x1 && c.box[3] + 1 >= y1);
            if (hidden) {
              items[t.item] = null; stats.hiddenText++;
              if (t.visible) pageStats.visibleText--;
            }
          }
        }

        let size = 0;
        for (const it of items) if (it) size += it.length + 1;
        const out = new Uint8Array(size);
        let p = 0;
        for (const it of items) { if (!it) continue; out.set(it, p); p += it.length; out[p++] = 10; }
        return out;
      }

      function newStreamFrom(oldDict, content) {
        const stream = ctx.flateStream(content);
        for (const [k, v] of oldDict.entries()) {
          const key = k.asString();
          if (key === '/Length' || key === '/Filter' || key === '/DecodeParms' || key === '/DL') continue;
          stream.dict.set(k, v);
        }
        return stream;
      }

      function processForm(ref, xo, parentRes, ctm, pageArea, pageStats, pageBox) {
        const key = ref.toString();
        if (doneForms.has(key)) return;
        doneForms.add(key);
        let data;
        try { data = decodeStream(xo); } catch (e) { stats.warnings.push('A part of the file in an unusual format was left as it was.'); return; }
        const res = dictGet(ctx, xo, 'Resources') || parentRes;
        const out = rewrite(data, res, ctm, pageArea, pageStats, pageBox);
        ctx.assign(ref, newStreamFrom(xo.dict, out));
      }

      if (o.removeImages && o.keepGraphics) {
        const cands = [];
        for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
          if (obj && obj.dict && nameOf(lookup(ctx, obj.dict.get(PDFName.of('Subtype')))) === 'Image' && obj.dict.get(PDFName.of('SMask')) instanceof PDFRef) cands.push([ref, obj]);
        }
        for (let i = 0; i < cands.length; i++) {
          await classify(cands[i][0], cands[i][1]);
          if (o.onProgress && i % 4 === 3) await new Promise((r) => setTimeout(r, 0));
        }
      }

      const pages = doc.getPages();
      for (const page of pages) {
        stats.pages++;
        if (o.onProgress) { o.onProgress(stats.pages, pages.length); await new Promise((r) => setTimeout(r, 0)); }
        const node = page.node;
        const { width, height } = page.getSize();
        const pageArea = Math.abs(width * height) || 1;
        const mb = page.getMediaBox();
        const pageBox = [mb.x, mb.y, mb.x + mb.width, mb.y + mb.height];
        const res = node.Resources();
        const pageStats = { visibleText: 0, images: 0 };
        const contents = node.get(PDFName.of('Contents'));
        if (contents) {
          const resolved = lookup(ctx, contents);
          const streams = resolved instanceof PDFArray ? resolved.asArray().map((r) => lookup(ctx, r)) : [resolved];
          const parts = [];
          let ok = true;
          for (const s of streams) { try { parts.push(decodeStream(s)); } catch (e) { ok = false; } }
          if (!ok) stats.warnings.push('Page ' + stats.pages + ' uses an unusual format and was left as it was.');
          else {
            const total = parts.reduce((a, p) => a + p.length + 1, 0);
            const joined = new Uint8Array(total);
            let p = 0;
            for (const part of parts) { joined.set(part, p); p += part.length; joined[p++] = 10; }
            const out = rewrite(joined, res, [1, 0, 0, 1, 0, 0], pageArea, pageStats, pageBox);
            node.set(PDFName.of('Contents'), ctx.register(ctx.flateStream(out)));
            if (pageStats.images > 0 && pageStats.visibleText <= 0) stats.scannedPages.push(stats.pages);
          }
        }
        // annotation appearances (comments, stamps, form fields) get the same treatment
        const annots = lookup(ctx, node.get(PDFName.of('Annots')));
        if (annots instanceof PDFArray) {
          for (const a of annots.asArray()) {
            const ad = lookup(ctx, a);
            if (!(ad instanceof PDFDict)) continue;
            const ap = lookup(ctx, ad.get(PDFName.of('AP')));
            if (!(ap instanceof PDFDict)) continue;
            const N = ap.get(PDFName.of('N'));
            const refs = [];
            const Nl = lookup(ctx, N);
            if (N instanceof PDFRef && Nl && Nl.dict) refs.push(N);
            else if (Nl instanceof PDFDict) for (const [, v] of Nl.entries()) if (v instanceof PDFRef) refs.push(v);
            for (const r of refs) {
              const st = ctx.lookup(r);
              if (st && st.dict) processForm(r, st, res, [1, 0, 0, 1, 0, 0], pageArea, { visibleText: 0, images: 0 }, pageBox);
            }
          }
        }
      }

      // shrink the file: replace removed images (and their masks) with a 1x1 white pixel
      if (o.removeImages) {
        const tiny = () => {
          const st = ctx.flateStream(new Uint8Array([255]));
          st.dict.set(PDFName.of('Type'), PDFName.of('XObject'));
          st.dict.set(PDFName.of('Subtype'), PDFName.of('Image'));
          st.dict.set(PDFName.of('Width'), PDFNumber.of(1));
          st.dict.set(PDFName.of('Height'), PDFNumber.of(1));
          st.dict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceGray'));
          st.dict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
          return st;
        };
        for (const ref of imageRefs) {
          if (graphicCache.get(ref.toString())) continue;
          const im = ctx.lookup(ref);
          if (im && im.dict) {
            for (const k of ['SMask', 'Mask']) {
              const m = im.dict.get(PDFName.of(k));
              if (m instanceof PDFRef) ctx.assign(m, tiny());
            }
          }
          ctx.assign(ref, tiny());
        }
      }

      const out = await doc.save({ useObjectStreams: true });
      return { bytes: out, stats };
    }

    return { process, tokenize };
  }

  const api = { makeEngine, tokenize };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.InkSaver = api;
})(typeof window !== 'undefined' ? window : this);
