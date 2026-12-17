/**
 * lib/eprj3_reader.mjs —— 读取嘉立创EDA 专业版 .eprj3 文件夹工程，并还原原理图的电气连接
 *
 * 格式依据（官方公开资料）：
 *   - https://github.com/easyeda/easyeda-eprj3-format （官方示例工程 eprj3-example）
 *   - https://github.com/easyeda/easyeda-eprj3-skill  （docs/format-reference.md、scripts/lib/netlist.js）
 *
 * 要点：
 *   - .eprj3 是一个文件夹：<工程名>.eprj3（JSON 索引）+ sch/<原理图名>/<图页名>.esch2 + pcb/ ...
 *   - .esch2 是“按行记录”的文本：{"type":"T","ticket":N,"id":"..."}||{记录内容}|
 *     每个文件里有多个文档（DOCHEAD 开头）：内嵌的 SYMBOL / FOOTPRINT / DEVICE 库文档，最后一个是 SCH_PAGE 主文档。
 *   - 器件：SCH_PAGE 里的 COMPONENT，属性（位号、符号、器件）在 parentId 指向它的 ATTR 里。
 *   - 引脚：符号文档里的 PIN，(x,y) 就是接线点；放到图页上要按器件的位置、旋转、镜像变换。
 *   - 导线：WIRE + 若干 LINE（LINE.lineGroup = WIRE.id）。
 *   - 网络名：导线上的 ATTR "NET"、网络标签 ATTR "_NETLABEL_"、电源符号/网络端口的 ATTR "Global Net Name"。
 *   - 电源符号 docType 18，网络端口 docType 19，在自己的原点处连接。
 */
import fs from 'node:fs';
import path from 'node:path';

const stripBom = (t) => (t.charCodeAt(0) === 0xfeff ? t.slice(1) : t);

export function parseRecord(line) {
  const i = line.indexOf('||');
  if (i < 0) return null;
  let head;
  try { head = JSON.parse(line.slice(0, i)); } catch { return null; }
  if (!head || typeof head !== 'object' || !head.type) return null;
  let bodySrc = line.slice(i + 2).replace(/\r$/, '');
  if (bodySrc.endsWith('|')) bodySrc = bodySrc.slice(0, -1);
  let body = null;
  if (bodySrc.trim()) {
    try { body = JSON.parse(bodySrc); } catch { body = null; }
  }
  return { type: head.type, ticket: head.ticket, id: head.id, body };
}

/** 把 .esch2 按 DOCHEAD 拆成多个文档 */
export function readContainer(file) {
  const text = stripBom(fs.readFileSync(file, 'utf8'));
  const docs = [];
  let cur = null;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (!line.trim()) continue;
    const r = parseRecord(line);
    if (!r) continue;
    if (r.type === 'DOCHEAD') {
      cur = { docType: r.body && r.body.docType, uuid: r.body && r.body.uuid, records: [] };
      docs.push(cur);
    } else if (cur) {
      cur.records.push(r);
    }
  }
  return docs;
}

function listFilesRecursive(dir, out = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === '.git' || e.name === 'node_modules') continue;
      listFilesRecursive(p, out);
    } else out.push(p);
  }
  return out;
}

/**
 * 定位工程：可以传工程文件夹、文件夹里的 <名>.eprj3 索引文件、或者单个 .esch2。
 * 返回 { root, index, name, sheets:[{file, rel, schematic}], warnings:[] }
 */
export function locateProject(input) {
  const warnings = [];
  const p = path.resolve(input);
  if (!fs.existsSync(p)) throw new Error('找不到路径：' + input);
  const st = fs.statSync(p);
  if (st.isFile() && p.toLowerCase().endsWith('.esch2')) {
    return { root: path.dirname(p), index: null, name: path.basename(p), sheets: [{ file: p, rel: path.basename(p), schematic: '' }], warnings };
  }
  let root = p;
  let indexFile = null;
  if (st.isFile()) {
    if (!p.toLowerCase().endsWith('.eprj3')) {
      throw new Error('请传入 .eprj3 工程文件夹、.eprj3 索引文件或 .esch2 图页文件：' + input);
    }
    indexFile = p;
    root = path.dirname(p);
  } else {
    const idx = fs.readdirSync(root).filter((n) => n.toLowerCase().endsWith('.eprj3'));
    if (idx.length) indexFile = path.join(root, idx[0]);
  }
  let index = null;
  if (indexFile) {
    try { index = JSON.parse(stripBom(fs.readFileSync(indexFile, 'utf8'))); } catch (e) {
      warnings.push('工程索引 ' + path.basename(indexFile) + ' 不是有效的 JSON：' + e.message);
    }
    if (index && index.format && index.format !== 'folder') warnings.push('工程索引 format=' + index.format + '，不是文件夹格式。');
  } else {
    warnings.push('没有找到 .eprj3 索引文件，将直接扫描文件夹里的 .esch2 图页。');
  }
  // 优先扫描 sch/ 目录；没有 sch/ 就扫描整个工程目录
  const schDir = path.join(root, 'sch');
  const scanRoot = fs.existsSync(schDir) ? schDir : root;
  const files = listFilesRecursive(scanRoot).filter((f) => f.toLowerCase().endsWith('.esch2'));
  const sheets = [];
  for (const f of files) {
    const docs = readContainer(f);
    const main = docs.find((d) => d.docType === 'SCH_PAGE');
    if (!main) {
      // 仿真图等不是普通原理图页
      if (docs.some((d) => d.docType === 'SCH')) continue;
      warnings.push(path.relative(root, f) + ' 中没有 SCH_PAGE 原理图页，已跳过。');
      continue;
    }
    const rel = path.relative(root, f);
    const parts = rel.split(path.sep);
    sheets.push({ file: f, rel, schematic: parts.length >= 3 ? parts[parts.length - 2] : '', docs });
  }
  sheets.sort((a, b) => a.rel.localeCompare(b.rel, 'zh'));
  return { root, index, indexFile, name: (index && index.name) || path.basename(root), sheets, warnings };
}

// ------------------------------------------------------------------ 几何
const round = (v) => Math.round(v * 1000) / 1000;
const key = (x, y) => round(x) + ',' + round(y);

function rotate(x, y, deg) {
  const d = ((deg % 360) + 360) % 360;
  if (d === 0) return { x, y };
  if (d === 90) return { x: -y, y: x };
  if (d === 180) return { x: -x, y: -y };
  if (d === 270) return { x: y, y: -x };
  const c = Math.cos((d * Math.PI) / 180);
  const s = Math.sin((d * Math.PI) / 180);
  return { x: x * c - y * s, y: x * s + y * c };
}

/** 点是否落在线段上（含端点） */
function onSegment(px, py, s, tol = 0.01) {
  const minX = Math.min(s.x1, s.x2) - tol; const maxX = Math.max(s.x1, s.x2) + tol;
  const minY = Math.min(s.y1, s.y2) - tol; const maxY = Math.max(s.y1, s.y2) + tol;
  if (px < minX || px > maxX || py < minY || py > maxY) return false;
  const dx = s.x2 - s.x1; const dy = s.y2 - s.y1;
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return Math.hypot(px - s.x1, py - s.y1) <= tol;
  const cross = Math.abs((px - s.x1) * dy - (py - s.y1) * dx) / len;
  return cross <= tol;
}

class UnionFind {
  constructor() { this.p = new Map(); }
  find(a) {
    if (!this.p.has(a)) this.p.set(a, a);
    let r = a;
    while (this.p.get(r) !== r) r = this.p.get(r);
    while (this.p.get(a) !== r) { const n = this.p.get(a); this.p.set(a, r); a = n; }
    return r;
  }
  union(a, b) { const ra = this.find(a); const rb = this.find(b); if (ra !== rb) this.p.set(ra, rb); }
}

function attrsOf(records, parentId) {
  const m = {};
  for (const r of records) {
    if (r.type === 'ATTR' && r.body && r.body.parentId === parentId && r.body.key != null) {
      if (!(r.body.key in m) || m[r.body.key] == null) m[r.body.key] = r.body.value;
    }
  }
  return m;
}

const clean = (v) => (v == null || v === 'None' ? '' : String(v).trim());

/** 解析一个符号文档：返回 { docType, title, pins:[{id,num,name,type,x,y,partId}] } */
function parseSymbol(doc) {
  const meta = doc.records.find((r) => r.type === 'META');
  const pinAttrs = new Map();
  for (const r of doc.records) {
    if (r.type === 'ATTR' && r.body && r.body.parentId) {
      if (!pinAttrs.has(r.body.parentId)) pinAttrs.set(r.body.parentId, {});
      pinAttrs.get(r.body.parentId)[r.body.key] = r.body.value;
    }
  }
  const pins = [];
  for (const r of doc.records) {
    if (r.type !== 'PIN' || !r.body) continue;
    const a = pinAttrs.get(r.id) || {};
    pins.push({
      id: r.id,
      num: clean(a['Pin Number']),
      name: clean(a['Pin Name']),
      type: clean(a['Pin Type']),
      x: Number(r.body.x ?? r.body.dotX ?? 0),
      y: Number(r.body.y ?? r.body.dotY ?? 0),
      partId: r.body.partId || null,
    });
  }
  return { docType: meta && meta.body ? meta.body.docType : null, title: meta && meta.body ? meta.body.title : '', pins };
}

/**
 * 解析一个图页，返回放置的器件（含绝对坐标引脚）和电气网络分组。
 */
export function parseSheet(sheet) {
  const docs = sheet.docs || readContainer(sheet.file);
  const main = docs.find((d) => d.docType === 'SCH_PAGE') || docs[docs.length - 1];
  const recs = main ? main.records : [];
  const symbols = new Map();
  const devices = new Map();
  const footprints = new Map();
  for (const d of docs) {
    if (d.docType === 'SYMBOL') symbols.set(d.uuid, parseSymbol(d));
    else if (d.docType === 'DEVICE') {
      const meta = d.records.find((r) => r.type === 'META');
      devices.set(d.uuid, { title: meta && meta.body ? meta.body.title : '', attributes: (meta && meta.body && meta.body.attributes) || {} });
    } else if (d.docType === 'FOOTPRINT') {
      const meta = d.records.find((r) => r.type === 'META');
      footprints.set(d.uuid, meta && meta.body ? meta.body.title : '');
    }
  }

  const components = [];
  const flags = [];
  for (const r of recs) {
    if (r.type !== 'COMPONENT' || !r.body) continue;
    const b = r.body;
    const a = attrsOf(recs, r.id);
    const symUuid = clean(a.Symbol);
    const devUuid = clean(a.Device);
    const sym = symbols.get(symUuid);
    const dev = devices.get(devUuid);
    const devAttrs = dev ? dev.attributes : {};
    const globalNet = clean(a['Global Net Name']) || clean(a.Name && sym && (sym.docType === 18 || sym.docType === 19) ? a.Name : '');
    const isFlag = !!clean(a['Global Net Name']) || (sym && (sym.docType === 18 || sym.docType === 19));
    const rot = Number(b.rotation || 0);
    const mirror = !!b.isMirror;
    const place = (px, py) => {
      const mx = mirror ? -px : px;
      const t = rotate(mx, py, rot);
      return { x: round(Number(b.x || 0) + t.x), y: round(Number(b.y || 0) + t.y) };
    };
    if (isFlag) {
      flags.push({ id: r.id, name: globalNet, kind: sym && sym.docType === 19 ? 'port' : 'power', x: Number(b.x || 0), y: Number(b.y || 0), sheet: sheet.rel });
      continue;
    }
    // 图框（Drawing-Symbol_A4 等）不是电路器件
    const devName = (() => { try { return b.attrs && b.attrs.DeviceName ? JSON.parse(b.attrs.DeviceName).name : ''; } catch { return ''; } })();
    if ((sym && sym.docType === 20) || /^Drawing-Symbol/i.test(devName) || /^Drawing-Symbol/i.test(sym ? sym.title : '')) continue;

    let symPins = sym ? sym.pins : [];
    // 多部件符号：只取当前部件的引脚
    if (sym && b.partId && symPins.some((p) => p.partId && p.partId !== b.partId)) {
      const sub = symPins.filter((p) => !p.partId || p.partId === b.partId);
      const partCount = new Set(symPins.map((p) => p.partId)).size;
      if (partCount > 1) symPins = sub;
    }
    const designator = clean(a.Designator);
    const fpAttr = clean(a.Footprint);
    const fpUuid = clean(devAttrs.Footprint);
    const comp = {
      id: r.id,
      sheet: sheet.rel,
      schematic: sheet.schematic,
      designator,
      name: clean(a.Name),
      value: clean(a.Value) || clean(devAttrs.Value),
      deviceTitle: dev ? dev.title : '',
      symbolTitle: sym ? sym.title : '',
      lcscName: clean(devAttrs['LCSC Part Name']),
      lcscPart: clean(a['Supplier Part']) || clean(devAttrs['Supplier Part']),
      manufacturerPart: clean(devAttrs['Manufacturer Part']),
      footprint: (fpAttr && !/^[0-9a-f]{16,32}$/i.test(fpAttr) ? fpAttr : '') || footprints.get(fpUuid) || clean(devAttrs['Supplier Footprint']) || clean(devAttrs.FootprintName && !String(devAttrs.FootprintName).startsWith('{') ? devAttrs.FootprintName : ''),
      addIntoBom: clean(a['Add into BOM']) || clean(devAttrs['Add into BOM']),
      x: Number(b.x || 0), y: Number(b.y || 0), rotation: rot,
      symbolFound: !!sym,
      pins: symPins.map((p) => { const t = place(p.x, p.y); return { num: p.num, name: p.name, type: p.type, x: t.x, y: t.y, net: null, connected: false }; }),
    };
    components.push(comp);
  }

  // ---------------- 导线
  const uf = new UnionFind();
  const wireIds = new Set(recs.filter((r) => r.type === 'WIRE').map((r) => r.id));
  const segments = [];
  for (const r of recs) {
    if (r.type !== 'LINE' || !r.body || !wireIds.has(r.body.lineGroup)) continue;
    const s = { x1: Number(r.body.startX), y1: Number(r.body.startY), x2: Number(r.body.endX), y2: Number(r.body.endY), wire: r.body.lineGroup };
    s.a = key(s.x1, s.y1); s.c = key(s.x2, s.y2);
    uf.union(s.a, s.c);
    segments.push(s);
  }
  // T 形连接：一条线的端点落在另一条线中间
  for (const s of segments) {
    for (const [px, py, k] of [[s.x1, s.y1, s.a], [s.x2, s.y2, s.c]]) {
      for (const o of segments) {
        if (o === s) continue;
        if (onSegment(px, py, o)) uf.union(k, o.a);
      }
    }
  }
  const names = []; // {root 计算点, net}
  const wireNames = [];
  for (const r of recs) {
    if (r.type === 'ATTR' && r.body && r.body.key === 'NET' && r.body.parentId && wireIds.has(r.body.parentId) && clean(r.body.value)) {
      wireNames.push({ wire: r.body.parentId, net: clean(r.body.value) });
    }
  }
  for (const r of recs) {
    if (r.type === 'ATTR' && r.body && r.body.key === '_NETLABEL_' && clean(r.body.value) && Number.isFinite(r.body.x) && Number.isFinite(r.body.y)) {
      const seg = segments.find((s) => onSegment(r.body.x, r.body.y, s));
      if (seg) wireNames.push({ wire: seg.wire, net: clean(r.body.value) });
    }
  }
  const named = []; // {k, net, label:true}
  for (const wn of wireNames) {
    const segs = segments.filter((s) => s.wire === wn.wire);
    for (const s of segs) named.push({ k: s.a, net: wn.net });
  }
  for (const f of flags) {
    if (!f.name) continue;
    const k = key(f.x, f.y);
    // 电源符号放在导线中间时也要连上
    for (const s of segments) if (onSegment(f.x, f.y, s)) uf.union(k, s.a);
    named.push({ k, net: f.name, flag: f });
  }

  // ---------------- 引脚
  const pinEnds = [];
  for (const c of components) {
    for (const p of c.pins) {
      const k = key(p.x, p.y);
      // 引脚落在导线端点，或落在导线中间（T 接）都算连上
      let hit = false;
      for (const s of segments) {
        if (s.a === k || s.c === k || onSegment(p.x, p.y, s)) { uf.union(k, s.a); hit = true; }
      }
      p._k = k;
      pinEnds.push({ k, comp: c, pin: p, wired: hit });
    }
  }
  // 引脚直接碰到引脚
  const byPoint = new Map();
  for (const pe of pinEnds) { if (!byPoint.has(pe.k)) byPoint.set(pe.k, []); byPoint.get(pe.k).push(pe); }
  for (const g of byPoint.values()) for (let i = 1; i < g.length; i += 1) uf.union(g[0].k, g[i].k);

  const rootNames = new Map();
  for (const n of named) {
    const r = uf.find(n.k);
    if (!rootNames.has(r)) rootNames.set(r, new Set());
    rootNames.get(r).add(n.net);
  }
  return { sheet, components, flags, segments, uf, pinEnds, rootNames, named };
}

/**
 * 解析整个工程，返回统一的器件/网络视图（同名网络跨图页合并）。
 */
export function buildDesign(project) {
  const parsed = project.sheets.map((s) => parseSheet(s));
  const components = [];
  const flags = [];
  const groups = new Map(); // groupKey -> {names:Set, pins:[]}
  let auto = 0;
  for (const sh of parsed) {
    flags.push(...sh.flags);
    const local = new Map();
    for (const pe of sh.pinEnds) {
      const root = sh.uf.find(pe.k);
      if (!local.has(root)) local.set(root, []);
      local.get(root).push(pe);
    }
    for (const [root, pins] of local) {
      const ns = sh.rootNames.get(root);
      const names = ns ? [...ns] : [];
      let gk;
      if (names.length) gk = 'name:' + names[0];
      else gk = 'anon:' + sh.sheet.rel + ':' + root + ':' + (auto += 1);
      if (!groups.has(gk)) groups.set(gk, { key: gk, names: new Set(), pins: [], anonymous: !names.length });
      const g = groups.get(gk);
      for (const n of names) g.names.add(n);
      for (const pe of pins) g.pins.push(pe);
    }
    // 没有任何引脚、只有标签的网络（悬空标签）
    for (const n of sh.named) {
      const root = sh.uf.find(n.k);
      if (local.has(root)) continue;
      const gk = 'name:' + n.net;
      if (!groups.has(gk)) groups.set(gk, { key: gk, names: new Set([n.net]), pins: [], anonymous: false });
      groups.get(gk).names.add(n.net);
    }
    components.push(...sh.components);
  }
  // 同名网络合并（不同图页）
  const nets = [];
  const netByName = new Map();
  for (const g of groups.values()) {
    const name = g.names.size ? [...g.names][0] : '';
    let net;
    if (name && netByName.has(name)) net = netByName.get(name);
    else {
      net = { name, names: new Set(), pins: [], anonymous: !name };
      nets.push(net);
      if (name) netByName.set(name, net);
    }
    for (const n of g.names) net.names.add(n);
    for (const pe of g.pins) {
      pe.pin.connected = true;
      pe.pin.net = net;
      net.pins.push({ comp: pe.comp, pin: pe.pin });
    }
  }
  // 完全没连线、也没名字的引脚
  for (const c of components) for (const p of c.pins) if (!p.net) p.connected = false;
  // 只有一个引脚、没有名字的网络 = 这个引脚其实什么都没接
  for (const n of nets) {
    if (n.anonymous && n.pins.length <= 1) for (const x of n.pins) x.pin.connected = false;
  }
  return { project, components, flags, nets, sheets: parsed };
}
