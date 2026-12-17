/**
 * lib/fixture_writer.mjs —— 生成符合 .eprj3 / .esch2 格式的小型测试工程（仅用于自测）
 *
 * 记录格式与官方示例一致：{"type":"T","ticket":N,"id":"..."}||{内容}|
 * 用法：const s = new Schematic('demo'); s.symbol(...); s.place(...); s.wire([...]); s.connect(a, b); s.writeProject(dir)
 */
import fs from 'node:fs';
import path from 'node:path';

let counter = 0;
const uid = () => (++counter).toString(16).padStart(16, '0');
const rec = (type, id, body, ticket = 1) => JSON.stringify({ type, ticket, id }) + '||' + (body === undefined ? '' : JSON.stringify(body)) + '|';

export class Schematic {
  constructor(name) {
    this.name = name;
    this.symbols = new Map(); // key -> {uuid, devUuid, pins, docType, title, deviceAttrs}
    this.placed = [];
    this.wires = []; // {points:[[x,y]...], net}
    this.flags = [];
    this.labels = [];
  }

  /** 定义一个符号。pins: [{num,name,x,y}] */
  symbol(key, { title = key, docType = 2, pins = [], deviceAttrs = {} } = {}) {
    this.symbols.set(key, { uuid: uid(), devUuid: uid(), title, docType, pins, deviceAttrs });
    return this;
  }

  place(symKey, ref, x, y, { rotation = 0, mirror = false, attrs = {}, footprint = 'auto' } = {}) {
    const comp = { id: uid(), symKey, ref, x, y, rotation, mirror, attrs, footprint };
    this.placed.push(comp);
    return comp;
  }

  flag(net, x, y, kind = 'power') {
    const key = '__flag_' + kind + '_' + net;
    if (!this.symbols.has(key)) this.symbol(key, { title: (kind === 'port' ? 'Port-' : 'Power-') + net, docType: kind === 'port' ? 19 : 18, pins: [{ num: '1', name: 'Pin1', x: 0, y: 0 }] });
    this.flags.push({ id: uid(), key, net, x, y });
  }

  /** 一条折线导线 */
  wire(points, net = '') { this.wires.push({ id: uid(), points, net }); }

  netLabel(net, x, y) { this.labels.push({ net, x, y }); }

  pinPos(comp, num) {
    const sym = this.symbols.get(comp.symKey);
    const p = sym.pins.find((q) => String(q.num) === String(num));
    if (!p) throw new Error('符号 ' + comp.symKey + ' 没有引脚 ' + num);
    let px = comp.mirror ? -p.x : p.x;
    let py = p.y;
    const d = ((comp.rotation % 360) + 360) % 360;
    let rx = px; let ry = py;
    if (d === 90) { rx = -py; ry = px; } else if (d === 180) { rx = -px; ry = -py; } else if (d === 270) { rx = py; ry = -px; }
    return [comp.x + rx, comp.y + ry];
  }

  /** 直接用一根导线连接两个引脚（简单折线） */
  connect(a, aPin, b, bPin, net = '') {
    const [x1, y1] = this.pinPos(a, aPin);
    const [x2, y2] = this.pinPos(b, bPin);
    if (x1 === x2 || y1 === y2) this.wire([[x1, y1], [x2, y2]], net);
    else this.wire([[x1, y1], [x2, y1], [x2, y2]], net);
  }

  /** 从引脚拉一小段线并放电源/网络符号 */
  pinFlag(comp, num, net, dir = 'up', kind = 'power') {
    const [x, y] = this.pinPos(comp, num);
    const len = 20;
    const [ex, ey] = dir === 'up' ? [x, y + len] : dir === 'down' ? [x, y - len] : dir === 'left' ? [x - len, y] : [x + len, y];
    this.wire([[x, y], [ex, ey]]);
    this.flag(net, ex, ey, kind);
  }

  toEsch2(sheetTitle = 'P1') {
    const L = [];
    let t = 1;
    const used = new Set([...this.placed.map((p) => p.symKey), ...this.flags.map((f) => f.key)]);
    for (const [key, s] of this.symbols) {
      if (!used.has(key)) continue;
      L.push(JSON.stringify({ type: 'DOCHEAD' }) + '||' + JSON.stringify({ docType: 'SYMBOL', client: '0000000000000000', uuid: s.uuid, updateTime: 1, version: '1', editVersion: '2.3.0', user: {} }) + '|');
      L.push(rec('META', 'META', { title: s.title, description: '', tags: s.docType === 2 ? [] : ['特殊器件', '网络标识'], docType: s.docType, source: '' }, t++));
      L.push(rec('PART', 'pid8a0e77bacb214e', { BBOX: [-10, -10, 10, 10], title: '' }, t++));
      for (const p of s.pins) {
        const pid = 'p' + key.replace(/\W/g, '') + '_' + p.num;
        L.push(rec('PIN', pid, { partId: 'pid8a0e77bacb214e', groupId: '', locked: false, zIndex: 1, display: true, x: p.x, y: p.y, length: 10, rotation: 0, color: null, pinShape: 'NONE' }, t++));
        L.push(rec('ATTR', pid + 'n', { key: 'Pin Name', value: p.name, parentId: pid }, t++));
        L.push(rec('ATTR', pid + 'u', { key: 'Pin Number', value: String(p.num), parentId: pid }, t++));
      }
      L.push(JSON.stringify({ type: 'DOCHEAD' }) + '||' + JSON.stringify({ docType: 'DEVICE', client: '0000000000000000', uuid: s.devUuid, updateTime: 1, version: '1', editVersion: '2.3.0', user: {} }) + '|');
      L.push(rec('META', 'META', { title: s.title, tags: [], source: '', images: [], attributes: { Symbol: s.uuid, ...s.deviceAttrs } }, t++));
    }
    L.push(JSON.stringify({ type: 'DOCHEAD', ticket: 1 }) + '||' + JSON.stringify({ docType: 'SCH_PAGE', client: '0000000000000000', uuid: uid(), updateTime: 1, version: '1', editVersion: '2.3.0', user: {} }) + '|');
    L.push(rec('META', 'META', { title: sheetTitle, schematic: 'sch0000000000001', source: '', zIndex: 1 }, t++));
    const attr = (parentId, key, value) => L.push(rec('ATTR', uid(), { x: null, y: null, rotation: 0, key, value, parentId }, t++));
    for (const c of this.placed) {
      const s = this.symbols.get(c.symKey);
      L.push(rec('COMPONENT', c.id, { partId: 'pid8a0e77bacb214e', x: c.x, y: c.y, rotation: c.rotation, isMirror: c.mirror, attrs: { DeviceName: JSON.stringify({ uuid: s.devUuid, name: s.title, source: '' }) }, zIndex: 1 }, t++));
      attr(c.id, 'Symbol', s.uuid);
      attr(c.id, 'Device', s.devUuid);
      attr(c.id, 'Designator', c.ref);
      if (c.footprint !== 'auto') attr(c.id, 'Footprint', c.footprint);
      for (const [k, v] of Object.entries(c.attrs)) attr(c.id, k, v);
    }
    for (const f of this.flags) {
      const s = this.symbols.get(f.key);
      L.push(rec('COMPONENT', f.id, { partId: 'pid8a0e77bacb214e', x: f.x, y: f.y, rotation: 0, isMirror: false, attrs: { DeviceName: null }, zIndex: 1 }, t++));
      attr(f.id, 'Symbol', s.uuid);
      attr(f.id, 'Device', s.devUuid);
      attr(f.id, 'Name', f.net);
      attr(f.id, 'Global Net Name', f.net);
    }
    for (const w of this.wires) {
      L.push(rec('WIRE', w.id, { zIndex: 1 }, t++));
      for (let i = 1; i < w.points.length; i += 1) {
        const [x1, y1] = w.points[i - 1]; const [x2, y2] = w.points[i];
        L.push(rec('LINE', uid(), { startX: x1, startY: y1, endX: x2, endY: y2, lineGroup: w.id }, t++));
      }
      if (w.net) attr(w.id, 'NET', w.net);
    }
    for (const l of this.labels) L.push(rec('ATTR', uid(), { key: '_NETLABEL_', value: l.net, x: l.x, y: l.y, parentId: null }, t++));
    return L.join('\n') + '\n';
  }

  writeProject(dir) {
    fs.mkdirSync(path.join(dir, 'sch', 'Schematic1'), { recursive: true });
    fs.writeFileSync(path.join(dir, this.name + '.eprj3'), JSON.stringify({ name: this.name, format: 'folder', profile: { schematics: {}, sheets: {} } }, null, 2));
    fs.writeFileSync(path.join(dir, 'sch', 'Schematic1', 'P1.esch2'), this.toEsch2('P1'));
    fs.writeFileSync(path.join(dir, 'sch', 'Schematic1', 'Schematic1.ecfg'), '');
    return dir;
  }
}

// ------------------------------------------------ 常用符号
export const PINS_2 = [{ num: '1', name: '1', x: -20, y: 0 }, { num: '2', name: '2', x: 20, y: 0 }];

export function addCommonSymbols(s, esp32Title = 'ESP32-WROOM-32E') {
  const bom = (n) => ({ 'Supplier Part': 'C' + n, Footprint: 'fp' + n, 'Supplier Footprint': '0603' });
  s.symbol('R', { title: '0603WAF1002T5E', pins: PINS_2, deviceAttrs: { ...bom(25804), Value: '10kΩ', Designator: 'R?' } });
  s.symbol('C', { title: 'CL10B104KB8NNNC', pins: PINS_2, deviceAttrs: { ...bom(1591), Value: '100nF', Designator: 'C?' } });
  s.symbol('LED', { title: 'KT-0603R', pins: [{ num: '1', name: 'A', x: -20, y: 0 }, { num: '2', name: 'K', x: 20, y: 0 }], deviceAttrs: { ...bom(2286), Designator: 'LED?' } });
  s.symbol('SW', { title: 'TS-1088', pins: PINS_2, deviceAttrs: { ...bom(720477), Designator: 'SW?' } });
  // ESP32 模组：左边引脚朝左，右边引脚朝右
  const left = ['3V3', 'EN', 'SENSOR_VP', 'SENSOR_VN', 'IO34', 'IO35', 'IO32', 'IO33', 'IO25', 'IO26', 'IO27', 'IO14', 'IO12', 'GND', 'IO13'];
  const right = ['GND', 'IO23', 'IO22', 'TXD0', 'RXD0', 'IO21', 'GND2', 'IO19', 'IO18', 'IO5', 'IO17', 'IO16', 'IO4', 'IO0', 'IO2', 'IO15'];
  const pins = [];
  left.forEach((n, i) => pins.push({ num: String(i + 1), name: n, x: -60, y: 70 - i * 10 }));
  right.forEach((n, i) => pins.push({ num: String(left.length + right.length - i), name: n === 'GND2' ? 'GND' : n, x: 60, y: 70 - i * 10 }));
  pins.push({ num: '39', name: 'GND', x: 0, y: -100 });
  s.symbol('ESP32', { title: esp32Title, pins, deviceAttrs: { ...bom(701341), Designator: 'U?', 'Manufacturer Part': esp32Title } });
  // CH340C：左边 TXD/RXD
  s.symbol('CH340', { title: 'CH340C', pins: [
    { num: '1', name: 'GND', x: -40, y: 20 }, { num: '2', name: 'TXD', x: -40, y: 10 }, { num: '3', name: 'RXD', x: -40, y: 0 }, { num: '4', name: 'V3', x: -40, y: -10 },
    { num: '5', name: 'UD+', x: 40, y: 10 }, { num: '6', name: 'UD-', x: 40, y: 0 }, { num: '7', name: 'VCC', x: 40, y: -10 }, { num: '8', name: 'RTS', x: 40, y: -20 },
  ], deviceAttrs: { ...bom(84681), Designator: 'U?' } });
  return s;
}
