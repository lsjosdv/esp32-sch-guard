#!/usr/bin/env node
/**
 * check_esp32.mjs —— ESP32 原理图避坑检查助手（v1）
 *
 * 用法：
 *   node scripts/check_esp32.mjs <工程文件夹 | 工程里的 .eprj3 索引文件 | 单个 .esch2> [--json] [--strict]
 *
 *   --json     输出 JSON，方便 AI Agent 读取
 *   --strict   有“警告”时也返回退出码 1（默认只有“严重”才返回 1）
 *
 * 零依赖，只读取文件，不修改工程。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { locateProject, buildDesign } from './lib/eprj3_reader.mjs';

export const VERSION = '1.0.0';

// ------------------------------------------------------------------ 小工具
const up = (s) => String(s || '').toUpperCase().replace(/\s+/g, '');
const refOf = (c) => c.designator || c.deviceTitle || c.symbolTitle || '(无位号器件)';
const pinLabel = (c, p) => refOf(c) + '.' + (p.num || '?') + (p.name && p.name !== p.num ? '(' + p.name + ')' : '');
const netLabel = (n) => (!n ? '未连接' : n.name ? n.name : '未命名网络');
const compText = (c) => [c.designator, c.deviceTitle, c.symbolTitle, c.value, c.name, c.lcscName, c.manufacturerPart].filter(Boolean).join(' ');

function isGndName(n) { return /(^|[^A-Z])(GND|AGND|DGND|PGND|VSS|GROUND)([^A-Z]|$)/.test(up(n)) || /GND$/.test(up(n)); }
function is5VName(n) {
  const s = up(n);
  if (/3V3|3\.3V|3V3D|1V8/.test(s)) return false;
  return /(^|[^0-9.])\+?5(\.0)?V([^0-9]|$)/.test(s) || /VBUS|VUSB|USB5V|USB_5V/.test(s);
}
function is3V3Name(n) { return /3V3|3\.3V|\+3V3|3V3D|VDD33/.test(up(n)); }
function isPowerName(n) { return /^\+?(VCC|VDD|VBUS|VIN|\d+(\.\d+)?V\d*|\d+V\d+|3V3|VBAT|VSYS)/.test(up(n)); }
function netIsGnd(n) { return !!n && [...n.names].some(isGndName); }
function netIs5V(n) { return !!n && [...n.names].some(is5VName); }
function netIs3V3(n) { return !!n && [...n.names].some(is3V3Name); }

function prefixOf(c) {
  const m = String(c.designator || '').match(/^([A-Za-z]+)/);
  return m ? m[1].toUpperCase() : '';
}
function isResistor(c) { return prefixOf(c) === 'R' || /电阻|resistor/i.test(compText(c)); }
function isCapacitor(c) { return prefixOf(c) === 'C' || /电容|capacitor/i.test(compText(c)); }
function isEsp32(c) { return /ESP32/i.test(compText(c)) && !isResistor(c) && !isCapacitor(c); }
function bridgeKind(c) {
  const t = compText(c);
  const m = t.match(/CH340|CH341|CH9102|CH343|CP210\d?|FT232|FT231|FT230/i);
  return m ? m[0].toUpperCase() : '';
}

/** 把引脚名规范成 ESP32 的 GPIO 编号或特殊名 */
function gpioOf(name) {
  const s = up(name).replace(/[~/]/g, '');
  let m = s.match(/^(?:GPIO|IO)0*(\d{1,2})(?![0-9])/);
  if (m) return Number(m[1]);
  if (/^(SENSOR_VP|VP)$/.test(s)) return 36;
  if (/^(SENSOR_VN|VN)$/.test(s)) return 39;
  if (/^(SENSOR_CAPP|CAP1)$/.test(s)) return 37;
  if (/^(SENSOR_CAPN|CAP2)$/.test(s)) return 38;
  if (/^(U0TXD|TXD0|TX0)$/.test(s)) return 1;
  if (/^(U0RXD|RXD0|RX0)$/.test(s)) return 3;
  if (/^MTDI$/.test(s)) return 12;
  if (/^MTDO$/.test(s)) return 15;
  if (/^MTCK$/.test(s)) return 13;
  if (/^MTMS$/.test(s)) return 14;
  return null;
}
function isEnPin(p) { return /^(EN|CHIP_PU|CHIP_EN|ENABLE)$/.test(up(p.name)); }
function isPowerPin(p) { return /^(3V3|VDD|VCC|VDDA|VDD3P3.*|VDD3P3_RTC|VDD3P3_CPU|VDD_SPI|3\.3V)$/.test(up(p.name)); }
function isGndPin(p) { return /^(GND|VSS|AGND|EPAD|GND_PAD|PAD)$/.test(up(p.name)); }

function otherPins(net, comp, pin) {
  if (!net) return [];
  return net.pins.filter((x) => !(x.comp === comp && x.pin === pin));
}
function netHasPinOf(net, pred) {
  return !!net && net.pins.some((x) => pred(x.comp, x.pin));
}
/** 网络上接了哪些“两端器件”的另一端 */
function throughTwoPin(net, comp, isKind) {
  const out = [];
  if (!net) return out;
  for (const x of net.pins) {
    const c = x.comp;
    if (c === comp || !isKind(c) || c.pins.length !== 2) continue;
    const other = c.pins.find((p) => p !== x.pin);
    out.push({ comp: c, otherNet: other ? other.net : null });
  }
  return out;
}

// ------------------------------------------------------------------ 规则
export const RULES = [
  { id: 'ESP32-PWR-01', title: 'ESP32 供电脚接到了 5V' },
  { id: 'ESP32-PWR-02', title: 'ESP32 的 3.3V 缺少去耦电容' },
  { id: 'ESP32-BOOT-01', title: 'EN（CHIP_PU）缺少上拉电阻' },
  { id: 'ESP32-BOOT-02', title: '启动配置引脚（Strapping）电平有风险' },
  { id: 'ESP32-UART-01', title: 'USB 转串口 TX/RX 没有交叉连接' },
  { id: 'ESP32-GPIO-01', title: '仅输入引脚被当作输出使用' },
  { id: 'ESP32-NET-01', title: '悬空网络或关键引脚未连接' },
  { id: 'ESP32-BOM-01', title: '器件缺少位号或封装/立创料号' },
];

export function checkDesign(design) {
  const findings = [];
  const add = (rule, severity, target, evidence, reason, fix) => findings.push({ rule, severity, target, evidence, reason, fix });
  const comps = design.components;
  const esp = comps.filter(isEsp32);

  for (const u of esp) {
    const chip = compText(u);
    const isS3 = /ESP32-?S3/i.test(chip);
    const isClassic = !/ESP32-?(S2|S3|C2|C3|C5|C6|C61|H2|P4|S31)/i.test(chip);
    const powerPins = u.pins.filter(isPowerPin);

    // ---- ESP32-PWR-01：供电脚接 5V
    for (const p of powerPins) {
      if (p.net && netIs5V(p.net)) {
        add('ESP32-PWR-01', '严重', pinLabel(u, p),
          pinLabel(u, p) + ' 接到了网络 ' + netLabel(p.net),
          'ESP32 的供电脚只能接 3.3V，接到 5V 很可能直接烧坏芯片。',
          '把 ' + pinLabel(u, p) + ' 改接到 3.3V 网络（例如 AMS1117-3.3 或 ME6211 的输出），5V 只能接到稳压芯片的输入端。');
      }
    }

    // ---- ESP32-PWR-02：3.3V 去耦电容
    const pnets = [...new Set(powerPins.map((p) => p.net).filter(Boolean))];
    if (pnets.length) {
      const caps = [];
      for (const n of pnets) {
        for (const t of throughTwoPin(n, u, isCapacitor)) {
          if (netIsGnd(t.otherNet)) caps.push(t.comp);
        }
      }
      if (!caps.length) {
        add('ESP32-PWR-02', '警告', refOf(u),
          refOf(u) + ' 的供电网络 ' + pnets.map((n) => netLabel(n)).join('、') + ' 上没有找到接到 GND 的电容',
          'ESP32 发射 WiFi 时电流会突然变大，供电脚旁边没有去耦电容（常见 100nF/0.1uF 和 10uF）容易导致重启或工作不稳定。',
          '在 ' + refOf(u) + ' 的 3V3 脚附近加一个 0.1uF 电容，再并联一个 10uF 电容，另一端都接 GND，并且尽量靠近芯片。');
      }
    }

    // ---- ESP32-BOOT-01：EN 上拉
    for (const p of u.pins.filter(isEnPin)) {
      const n = p.net;
      if (!p.connected) continue; // 未连接由 ESP32-NET-01 报告
      if (netIsGnd(n)) {
        add('ESP32-BOOT-01', '严重', pinLabel(u, p),
          pinLabel(u, p) + ' 接到了 ' + netLabel(n),
          'EN 是芯片使能脚，低电平时芯片一直处于复位状态，接 GND 会导致 ESP32 完全不工作。',
          'EN 不能直接接 GND。给 EN 接一个 10kΩ 上拉电阻到 3.3V，再接一个约 1uF（或 0.1uF）电容到 GND，复位按键接在 EN 和 GND 之间。');
        continue;
      }
      if (netIs3V3(n)) continue; // 直接接 3.3V 也能启动
      const pull = throughTwoPin(n, u, isResistor).filter((t) => t.otherNet && !netIsGnd(t.otherNet) && t.otherNet !== n && (netIs3V3(t.otherNet) || !netIs5V(t.otherNet)));
      const pull5 = throughTwoPin(n, u, isResistor).filter((t) => netIs5V(t.otherNet));
      if (!pull.length) {
        add('ESP32-BOOT-01', '警告', pinLabel(u, p),
          pinLabel(u, p) + ' 所在网络 ' + netLabel(n) + ' 上没有找到接到 3.3V 的上拉电阻' + (pull5.length ? '（只找到接到 5V 的电阻 ' + refOf(pull5[0].comp) + '）' : ''),
          'EN 悬空或没有上拉时，芯片可能无法可靠启动，或者时而复位。',
          '给 EN 加一个 10kΩ 电阻上拉到 3.3V，并在 EN 和 GND 之间加一个电容（常用 1uF），组成 RC 复位电路。');
      } else if (pull.some((t) => netIs5V(t.otherNet))) {
        // 不会到这里
      }
      if (pull5.length && pull.length) {
        add('ESP32-BOOT-01', '严重', pinLabel(u, p),
          pinLabel(u, p) + ' 通过 ' + refOf(pull5[0].comp) + ' 上拉到了 5V 网络 ' + netLabel(pull5[0].otherNet),
          'EN 脚耐压只有 3.3V，上拉到 5V 可能损坏芯片。',
          '把 ' + refOf(pull5[0].comp) + ' 的上拉端改接到 3.3V。');
      }
    }

    // ---- ESP32-BOOT-02：启动配置引脚
    const strap = isS3 ? [0, 3, 45, 46] : isClassic ? [0, 2, 5, 12, 15] : [0];
    for (const p of u.pins) {
      const g = gpioOf(p.name);
      if (g == null || !strap.includes(g) || !p.net) continue;
      const n = p.net;
      const pullups = throughTwoPin(n, u, isResistor).filter((t) => t.otherNet && (netIs3V3(t.otherNet) || netIs5V(t.otherNet)));
      const pulldowns = throughTwoPin(n, u, isResistor).filter((t) => t.otherNet && netIsGnd(t.otherNet));
      const tgt = pinLabel(u, p);
      if (g === 0 && netIsGnd(n)) {
        add('ESP32-BOOT-02', '严重', tgt, tgt + ' 直接接到了 ' + netLabel(n),
          'IO0 在上电时为低电平，ESP32 会一直停在下载模式，不会运行你烧录的程序。',
          'IO0 不要直接接 GND。让 IO0 通过 10kΩ 电阻上拉到 3.3V，BOOT 按键接在 IO0 和 GND 之间（按下才拉低）。');
      } else if (g === 0 && pulldowns.length) {
        add('ESP32-BOOT-02', '警告', tgt, tgt + ' 通过 ' + refOf(pulldowns[0].comp) + ' 下拉到 ' + netLabel(pulldowns[0].otherNet),
          'IO0 上电时被拉低，ESP32 会进入下载模式而不运行程序。',
          '把 IO0 的下拉电阻去掉或改成上拉到 3.3V；下载按键只在按下时把 IO0 接到 GND。');
      }
      if (g === 12 && isClassic && (netIs3V3(n) || pullups.length)) {
        add('ESP32-BOOT-02', '警告', tgt, tgt + ' ' + (netIs3V3(n) ? '直接接到 ' + netLabel(n) : '通过 ' + refOf(pullups[0].comp) + ' 上拉到 ' + netLabel(pullups[0].otherNet)),
          'ESP32 上电时 IO12（MTDI）为高电平，会把内部 Flash 供电电压设成 1.8V，使用 3.3V Flash 的模组会启动失败或反复重启。',
          '去掉 IO12 的上拉；如果需要确定电平，改为 10kΩ 下拉到 GND，或者改用其他普通 GPIO。');
      }
      if (g === 45 && isS3 && (netIs3V3(n) || pullups.length)) {
        add('ESP32-BOOT-02', '警告', tgt, tgt + ' ' + (netIs3V3(n) ? '直接接到 ' + netLabel(n) : '通过 ' + refOf(pullups[0].comp) + ' 上拉到 ' + netLabel(pullups[0].otherNet)),
          'ESP32-S3 的 IO45 是启动配置脚，上电时为高电平会改变 VDD_SPI（Flash 供电）电压设置，可能导致无法启动。',
          '去掉 IO45 的上拉，让它保持默认下拉，或者改用其他普通 GPIO。');
      }
      if (g === 15 && isClassic && (netIsGnd(n) || pulldowns.length)) {
        add('ESP32-BOOT-02', '提示', tgt, tgt + ' ' + (netIsGnd(n) ? '直接接到 ' + netLabel(n) : '通过 ' + refOf(pulldowns[0].comp) + ' 下拉到 GND'),
          'IO15（MTDO）上电时为低电平会关闭串口启动打印信息，不影响运行，但排查问题时看不到启动日志。',
          '如果需要看启动日志，不要把 IO15 下拉到 GND。');
      }
      if ((netIs5V(n)) || pullups.some((t) => netIs5V(t.otherNet))) {
        add('ESP32-BOOT-02', '严重', tgt, tgt + ' 接到了 5V 网络',
          'ESP32 的 GPIO 只能承受 3.3V，接 5V 可能损坏芯片。',
          '改为 3.3V 电平，必要时加电平转换。');
      }
    }

    // ---- ESP32-GPIO-01：仅输入引脚接输出负载
    if (isClassic) {
      for (const p of u.pins) {
        const g = gpioOf(p.name);
        if (![34, 35, 36, 37, 38, 39].includes(g) || !p.net) continue;
        const loads = findOutputLoads(p.net, u, 0, new Set());
        if (loads.length) {
          add('ESP32-GPIO-01', '严重', pinLabel(u, p),
            pinLabel(u, p) + '（仅输入）所在网络 ' + netLabel(p.net) + ' 接到了 ' + loads.map((l) => refOf(l)).join('、'),
            'GPIO34、35、36、39 只能当输入用，没有输出驱动能力，接 LED、蜂鸣器、继电器或 MOS 管栅极是不会工作的。',
            '把这个输出负载改接到可以输出的普通 GPIO（例如 IO2、IO4、IO16、IO17 等），GPIO34–39 只用来接按键、传感器等输入信号。');
        }
      }
    }

    // ---- ESP32-NET-01：关键引脚未连接
    for (const p of u.pins) {
      if (p.connected) continue;
      if (isEnPin(p)) {
        add('ESP32-NET-01', '严重', pinLabel(u, p), pinLabel(u, p) + ' 没有连接任何导线或网络',
          'EN 悬空时芯片不能可靠启动。', '给 EN 接上拉电阻到 3.3V，并加复位电容和复位按键。');
      } else if (isPowerPin(p)) {
        add('ESP32-NET-01', '严重', pinLabel(u, p), pinLabel(u, p) + ' 没有连接任何导线或网络',
          '供电脚没接，ESP32 不会工作。', '把供电脚接到 3.3V 网络，并加上去耦电容。');
      } else if (isGndPin(p)) {
        const anyGnd = u.pins.some((q) => isGndPin(q) && q.connected);
        add('ESP32-NET-01', anyGnd ? '警告' : '严重', pinLabel(u, p), pinLabel(u, p) + ' 没有连接任何导线或网络',
          '地脚没接，ESP32 不会工作。模组背面的散热焊盘也要接地。', '把 GND 脚（包括模组底部的 GND 焊盘）接到 GND 网络。');
      }
    }
  }

  // ---- ESP32-UART-01：串口交叉
  const bridges = comps.map((c) => ({ c, kind: bridgeKind(c) })).filter((x) => x.kind && !isEsp32(x.c));
  for (const u of esp) {
    const espTx = u.pins.find((p) => /^(U0TXD|TXD0|TXD|TX)$/.test(up(p.name)) || (gpioOf(p.name) === 1 && /TX/i.test(p.name)));
    const espRx = u.pins.find((p) => /^(U0RXD|RXD0|RXD|RX)$/.test(up(p.name)) || (gpioOf(p.name) === 3 && /RX/i.test(p.name)));
    if (!espTx && !espRx) continue;
    for (const { c: b, kind } of bridges) {
      const bTx = b.pins.find((p) => /^TXD?\d?$/.test(up(p.name)));
      const bRx = b.pins.find((p) => /^RXD?\d?$/.test(up(p.name)));
      if (!bTx || !bRx) continue;
      const same = (a, c) => a && c && a.net && c.net && a.net === c.net;
      const straight = same(bTx, espTx) || same(bRx, espRx);
      const crossed = same(bTx, espRx) || same(bRx, espTx);
      if (straight && !crossed) {
        const ev = [];
        if (same(bTx, espTx)) ev.push(pinLabel(b, bTx) + ' 与 ' + pinLabel(u, espTx) + ' 接在同一网络 ' + netLabel(bTx.net));
        if (same(bRx, espRx)) ev.push(pinLabel(b, bRx) + ' 与 ' + pinLabel(u, espRx) + ' 接在同一网络 ' + netLabel(bRx.net));
        add('ESP32-UART-01', '严重', refOf(b) + ' ↔ ' + refOf(u), ev.join('；'),
          kind + ' 串口芯片和 ESP32 的 TX 接 TX、RX 接 RX，两边都在发送或都在接收，串口下载和打印都无法通信。',
          '串口要交叉连接：' + kind + ' 的 TXD 接 ESP32 的 RXD（U0RXD/IO3），' + kind + ' 的 RXD 接 ESP32 的 TXD（U0TXD/IO1）。');
      } else if (straight && crossed) {
        add('ESP32-UART-01', '警告', refOf(b) + ' ↔ ' + refOf(u), '同时存在交叉和直连的串口连接',
          '串口连接关系混乱，可能有一根线接错。', '确认 TXD→RXD、RXD→TXD 交叉连接。');
      }
    }
  }
  if (esp.length && !bridges.length) {
    // 不报错，仅在没有串口芯片时不检查
  }

  // ---- ESP32-NET-01：只有一个引脚的有名网络（悬空标签）
  if (esp.length) {
    for (const n of design.nets) {
      if (n.anonymous || !n.name) continue;
      const realPins = n.pins;
      if (realPins.length <= 1 && ![...n.names].some((x) => isGndName(x) || isPowerName(x))) {
        const only = realPins[0];
        if (only && isEsp32(only.comp) && (isEnPin(only.pin) || isPowerPin(only.pin) || isGndPin(only.pin))) continue; // 上面已报
        add('ESP32-NET-01', '警告', '网络 ' + n.name,
          '网络 ' + n.name + (only ? ' 只连到了 ' + pinLabel(only.comp, only.pin) : ' 上没有任何器件引脚'),
          '同名网络标签只出现一次，通常是导线没接到引脚、标签名拼写不一致，或者漏接了另一端。',
          '检查网络 ' + n.name + ' 的导线是否真正连到了目标引脚，确认两端的网络标签名字完全一致（区分大小写）。');
      }
    }
  }

  // ---- ESP32-BOM-01：位号 / 封装 / 料号
  for (const c of comps) {
    if (c.addIntoBom && /^no$/i.test(c.addIntoBom)) continue;
    const miss = [];
    if (!c.designator || /\?$/.test(c.designator)) miss.push('位号');
    if (!c.footprint) miss.push('封装');
    if (!c.lcscPart) miss.push('立创商城编号');
    if (!miss.length) continue;
    add('ESP32-BOM-01', '提示', refOf(c) + (c.deviceTitle ? '（' + c.deviceTitle + '）' : ''),
      refOf(c) + ' 缺少' + miss.join('、'),
      '缺少位号会导致 BOM 和 PCB 对不上；缺少封装或立创料号会影响转 PCB、打板和贴片。',
      '在器件属性里补全' + miss.join('、') + '（可以从立创商城/系统库选择带封装和编号的器件）。');
  }

  const order = { '严重': 0, '警告': 1, '提示': 2 };
  findings.sort((a, b) => order[a.severity] - order[b.severity] || a.rule.localeCompare(b.rule));
  return { esp32: esp.map((u) => ({ ref: refOf(u), device: u.deviceTitle || u.symbolTitle, sheet: u.sheet })), findings };
}

/** 查找网络上（可经过一个串联电阻）的输出负载 */
function findOutputLoads(net, source, depth, seen) {
  const loads = [];
  if (!net || seen.has(net)) return loads;
  seen.add(net);
  for (const x of net.pins) {
    const c = x.comp;
    if (c === source) continue;
    const t = compText(c);
    const pre = prefixOf(c);
    if (/LED|发光|BUZZER|蜂鸣|RELAY|继电器|MOTOR|电机/i.test(t) || pre === 'LED' || pre === 'BZ' || pre === 'LS') { loads.push(c); continue; }
    if (/MOSFET|MOS管|NMOS|PMOS|AO34|SI23|2N7002|三极管|TRANSISTOR|S8050|S8550|SS8050/i.test(t) || pre === 'Q') {
      if (/^(G|GATE|B|BASE)$/i.test(x.pin.name) || depth > 0 || !x.pin.name || x.pin.name === x.pin.num) loads.push(c);
      continue;
    }
    if (depth === 0 && isResistor(c) && c.pins.length === 2) {
      const other = c.pins.find((p) => p !== x.pin);
      if (other && other.net && !netIsGnd(other.net)) loads.push(...findOutputLoads(other.net, c, depth + 1, seen));
    }
  }
  return loads;
}

// ------------------------------------------------------------------ 报告
export function runCheck(input) {
  const project = locateProject(input);
  const design = buildDesign(project);
  const { esp32, findings } = checkDesign(design);
  const counts = { '严重': 0, '警告': 0, '提示': 0 };
  for (const f of findings) counts[f.severity] += 1;
  const pinTotal = design.components.reduce((s, c) => s + c.pins.length, 0);
  return {
    tool: 'esp32-sch-guard',
    version: VERSION,
    project: { name: project.name, root: project.root, sheets: project.sheets.map((s) => s.rel) },
    stats: {
      sheets: project.sheets.length,
      components: design.components.length,
      pins: pinTotal,
      nets: design.nets.length,
      esp32Found: esp32.length,
    },
    esp32,
    counts,
    passed: counts['严重'] === 0,
    findings,
    warnings: project.warnings.filter((w) => !/没有 SCH_PAGE/.test(w)),
  };
}

export function formatReport(r) {
  const L = [];
  L.push('========== ESP32 原理图避坑检查报告 ==========');
  L.push('工程：' + r.project.name);
  L.push('图页：' + (r.project.sheets.join('、') || '（没有找到原理图页）'));
  L.push('器件 ' + r.stats.components + ' 个，引脚 ' + r.stats.pins + ' 个，网络 ' + r.stats.nets + ' 个');
  if (r.esp32.length) L.push('找到 ESP32：' + r.esp32.map((e) => e.ref + '（' + (e.device || '未命名') + '）').join('、'));
  else L.push('⚠️ 没有在原理图里找到 ESP32 器件，ESP32 专项规则不会执行。请确认 ESP32 器件名称里包含 “ESP32”。');
  L.push('');
  L.push('结果：严重 ' + r.counts['严重'] + ' 个，警告 ' + r.counts['警告'] + ' 个，提示 ' + r.counts['提示'] + ' 个');
  L.push(r.passed ? (r.counts['警告'] ? '结论：没有发现严重问题，但还有警告需要确认。' : '结论：✅ 通过，没有发现严重问题。') : '结论：❌ 不通过，有严重问题必须修改。');
  const groups = [['严重', '🔴'], ['警告', '🟡'], ['提示', '🔵']];
  let idx = 0;
  for (const [sev, icon] of groups) {
    const list = r.findings.filter((f) => f.severity === sev);
    if (!list.length) continue;
    L.push('');
    L.push('---- ' + icon + ' ' + sev + '（' + list.length + '）----');
    for (const f of list) {
      idx += 1;
      const rule = RULES.find((x) => x.id === f.rule);
      L.push(idx + '. [' + f.rule + '] ' + (rule ? rule.title : '') + ' —— ' + f.target);
      L.push('   证据：' + f.evidence);
      L.push('   原因：' + f.reason);
      L.push('   怎么改：' + f.fix);
    }
  }
  if (r.warnings.length) {
    L.push('');
    L.push('文件提示：');
    for (const w of r.warnings) L.push('  - ' + w);
  }
  L.push('');
  L.push('说明：本检查只读取文件，不会修改工程；修改后可以再运行一次进行复验。');
  return L.join('\n');
}

function main() {
  const args = process.argv.slice(2);
  if (!args.length || args.includes('--help') || args.includes('-h')) {
    console.log('用法：node scripts/check_esp32.mjs <工程文件夹 | .eprj3 索引文件 | .esch2 图页> [--json] [--strict]');
    process.exitCode = args.length ? 0 : 2;
    return;
  }
  const jsonMode = args.includes('--json');
  const strict = args.includes('--strict');
  const input = args.find((a) => !a.startsWith('--'));
  let r;
  try {
    r = runCheck(input);
  } catch (e) {
    if (jsonMode) console.log(JSON.stringify({ ok: false, error: e.message }, null, 2));
    else console.error('检查失败：' + e.message);
    process.exitCode = 2;
    return;
  }
  if (jsonMode) console.log(JSON.stringify(r, null, 2));
  else console.log(formatReport(r));
  process.exitCode = !r.passed || (strict && r.counts['警告'] > 0) ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
