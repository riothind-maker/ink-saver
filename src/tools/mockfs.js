// stand-in for the Firestore REST calls Ink Saver makes, with the same checks the real security rules make
const http = require('http');
const PORT = +process.argv[2] || 8787, KEY = 'TESTKEY', P = 'inksaver-test';
const docs = new Map();
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS', 'Access-Control-Allow-Headers': 'content-type' };
const send = (res, code, obj) => { res.writeHead(code, Object.assign({ 'Content-Type': 'application/json' }, cors)); res.end(JSON.stringify(obj)); };
http.createServer((req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/dump') return send(res, 200, [...docs.values()]);
  if (u.pathname === '/forge') { const id = 'forged' + docs.size; docs.set(id, { name: `projects/${P}/databases/(default)/documents/inksaver_activity/${id}`, fields: { v: { integerValue: '1' }, iv: { stringValue: 'AAAAAAAAAAAAAAAA' }, c: { stringValue: 'bm90IHJlYWw=' }, at: { timestampValue: new Date().toISOString() } }, createTime: new Date().toISOString() }); return send(res, 200, { ok: id }); }
  let body = '';
  req.on('data', (d) => body += d);
  req.on('end', () => {
    if (u.searchParams.get('key') !== KEY) return send(res, 400, { error: { code: 400, status: 'INVALID_ARGUMENT', message: 'API key not valid' } });
    const base = `/v1/projects/${P}/databases/(default)/documents`;
    let j; try { j = JSON.parse(body); } catch (e) { return send(res, 400, { error: { status: 'INVALID_ARGUMENT' } }); }
    if (u.pathname === base + ':commit') {
      const w = j.writes && j.writes[0];
      if (!w || j.writes.length !== 1) return send(res, 400, { error: { status: 'INVALID_ARGUMENT' } });
      const name = w.update.name, id = name.split('/').pop();
      if (!name.startsWith(`projects/${P}/databases/(default)/documents/inksaver_activity/`)) return send(res, 403, { error: { code: 403, status: 'PERMISSION_DENIED' } });
      const f = w.update.fields, keys = Object.keys(f).sort().join(',');
      const tr = w.updateTransforms || [];
      // same as the rules: only v, iv, c sent, plus server time in "at"; no overwriting
      if (keys !== 'c,iv,v' || f.v.integerValue !== '1' || typeof f.c.stringValue !== 'string' || f.c.stringValue.length >= 6000 || f.iv.stringValue.length > 40
          || tr.length !== 1 || tr[0].fieldPath !== 'at' || tr[0].setToServerValue !== 'REQUEST_TIME') return send(res, 403, { error: { code: 403, status: 'PERMISSION_DENIED' } });
      if (docs.has(id)) return send(res, 409, { error: { code: 409, status: 'ALREADY_EXISTS' } });
      const now = new Date().toISOString();
      docs.set(id, { name, fields: Object.assign({}, f, { at: { timestampValue: now } }), createTime: now });
      return send(res, 200, { writeResults: [{ updateTime: now }], commitTime: now });
    }
    if (u.pathname === base + ':runQuery') {
      const q = j.structuredQuery, since = Date.parse(q.where.fieldFilter.value.timestampValue);
      const out = [...docs.values()].filter((d) => Date.parse(d.fields.at.timestampValue) >= since).sort((a, b) => Date.parse(b.fields.at.timestampValue) - Date.parse(a.fields.at.timestampValue)).slice(0, q.limit || 1000);
      return send(res, 200, out.length ? out.map((d) => ({ document: d, readTime: new Date().toISOString() })) : [{ readTime: new Date().toISOString() }]);
    }
    send(res, 404, { error: { code: 404 } });
  });
}).listen(PORT, '127.0.0.1', () => console.log('mock on', PORT));
