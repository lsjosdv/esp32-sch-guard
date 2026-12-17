/**
 * esp32_boards.mjs —— 自测与演示用的 ESP32 最小系统原理图（由 fixture_writer 生成）
 *
 * 布局（单位：图页单位，Y 向上）：
 *   U1  ESP32 模组放在 (600, -400)
 *   U2  CH340C 放在 U1 右侧
 *   其余电阻、电容、LED、按键按需摆放，并用导线 / 电源符号 / 网络端口连接。
 */
import { Schematic, addCommonSymbols } from './fixture_writer.mjs';

const UX = 600; const UY = -400;
const LX = UX - 60; const RX = UX + 60;
const ly = (i) => UY + 70 - i * 10;   // 左侧第 i 个引脚
const ry = (i) => UY + 70 - i * 10;   // 右侧第 i 个引脚
const L = { '3V3': 0, EN: 1, SENSOR_VP: 2, SENSOR_VN: 3, IO34: 4, IO35: 5 };
const Rr = { TXD0: 3, RXD0: 4, IO0: 13, IO2: 14, IO15: 15, IO12_LEFT: 12 };

export function buildEsp32Board(name, o = {}) {
  const s = new Schematic(name);
  addCommonSymbols(s, o.chip || 'ESP32-WROOM-32E');
  const u1 = s.place('ESP32', 'U1', UX, UY);
  const u2 = s.place('CH340', 'U2', 1000, -370);
  if (o.ch340NoPart) {
    // 模拟器件没有立创编号和封装
    s.symbols.get('CH340').deviceAttrs = { Designator: 'U?' };
  }

  // ---- 3V3 供电
  const p3 = [LX, ly(L['3V3'])];
  if (o.vcc5v) {
    s.wire([p3, [LX - 40, p3[1]]]); s.flag(o.vcc5vName || '5V', LX - 40, p3[1]);
  } else {
    s.wire([p3, [LX - 40, p3[1]]]); s.flag('+3V3', LX - 40, p3[1]);
    if (!o.noDecoupling) {
      // C1 100nF：上端接 3V3 供电线，下端接 GND
      const c1 = s.place('C', 'C1', LX - 40, p3[1] - 20, { rotation: 90 });
      // 旋转 90° 后：引脚 1 在 (x, y-20)? —— 用 pinPos 计算
      const a = s.pinPos(c1, 1); const b = s.pinPos(c1, 2);
      const top = a[1] > b[1] ? ['1', a] : ['2', b];
      const bot = a[1] > b[1] ? ['2', b] : ['1', a];
      s.wire([top[1], [top[1][0], p3[1]]]);
      s.wire([bot[1], [bot[1][0], bot[1][1] - 15]]);
      s.flag('GND', bot[1][0], bot[1][1] - 15);
    }
  }

  // ---- GND
  s.pinFlag(u1, 14, 'GND', 'left');
  s.pinFlag(u1, 31, 'GND', 'right');
  s.pinFlag(u1, 25, 'GND', 'right');
  s.pinFlag(u1, 39, 'GND', 'down');

  // ---- EN
  const en = [LX, ly(L.EN)];
  if (o.enFloating) {
    // 不接
  } else if (o.enToGnd) {
    s.wire([en, [LX - 30, en[1]]]); s.flag('GND', LX - 30, en[1]);
  } else {
    s.wire([en, [LX - 80, en[1]]]);
    if (!o.enNoPullup) {
      const r = s.place('R', 'R1', LX - 50, en[1] + 20, { rotation: 90 });
      const a = s.pinPos(r, 1); const b = s.pinPos(r, 2);
      const top = a[1] > b[1] ? a : b; const bot = a[1] > b[1] ? b : a;
      s.wire([bot, [bot[0], en[1]]]);
      s.wire([top, [top[0], top[1] + 15]]); s.flag('+3V3', top[0], top[1] + 15);
    }
    // EN 复位电容 C3 到 GND
    const c = s.place('C', 'C3', LX - 80, en[1] - 20, { rotation: 90 });
    const a = s.pinPos(c, 1); const b = s.pinPos(c, 2);
    const top = a[1] > b[1] ? a : b; const bot = a[1] > b[1] ? b : a;
    s.wire([top, [top[0], en[1]]]);
    s.wire([bot, [bot[0], bot[1] - 15]]); s.flag('GND', bot[0], bot[1] - 15);
  }

  // ---- IO0
  const io0 = [RX, ry(Rr.IO0)];
  if (o.io0ToGnd) {
    s.wire([io0, [RX + 30, io0[1]]]); s.flag('GND', RX + 30, io0[1]);
  } else {
    s.wire([io0, [RX + 80, io0[1]]]);
    const r = s.place('R', 'R2', RX + 40, io0[1] + 20, { rotation: 90 });
    const a = s.pinPos(r, 1); const b = s.pinPos(r, 2);
    const top = a[1] > b[1] ? a : b; const bot = a[1] > b[1] ? b : a;
    s.wire([bot, [bot[0], io0[1]]]);
    s.wire([top, [top[0], top[1] + 15]]); s.flag('+3V3', top[0], top[1] + 15);
    // BOOT 按键到 GND
    const sw = s.place('SW', 'SW1', RX + 80, io0[1] - 20, { rotation: 90 });
    const p = s.pinPos(sw, 1); const q = s.pinPos(sw, 2);
    const t2 = p[1] > q[1] ? p : q; const b2 = p[1] > q[1] ? q : p;
    s.wire([t2, [t2[0], io0[1]]]);
    s.wire([b2, [b2[0], b2[1] - 15]]); s.flag('GND', b2[0], b2[1] - 15);
  }

  // ---- IO12
  if (o.io12Pullup) {
    const io12 = [LX, ly(Rr.IO12_LEFT)];
    s.wire([io12, [LX - 40, io12[1]]]);
    const r = s.place('R', 'R5', LX - 40, io12[1] + 20, { rotation: 90 });
    const a = s.pinPos(r, 1); const b = s.pinPos(r, 2);
    const top = a[1] > b[1] ? a : b; const bot = a[1] > b[1] ? b : a;
    s.wire([bot, [bot[0], io12[1]]]);
    s.wire([top, [top[0], top[1] + 15]]); s.flag('+3V3', top[0], top[1] + 15);
  }

  // ---- 串口：用网络端口连接 CH340 与 ESP32
  const tx = [RX, ry(Rr.TXD0)]; const rx = [RX, ry(Rr.RXD0)];
  const bTx = s.pinPos(u2, 2); const bRx = s.pinPos(u2, 3);
  s.wire([tx, [RX + 30, tx[1]]]); s.wire([rx, [RX + 30, rx[1]]]);
  s.wire([bTx, [bTx[0] - 30, bTx[1]]]); s.wire([bRx, [bRx[0] - 30, bRx[1]]]);
  if (o.uartStraight) {
    // 错误：TXD0 和 CH340 TXD 用了同一个名字 TXD；RXD0 和 CH340 RXD 用了同一个名字 RXD
    s.flag('TXD', RX + 30, tx[1], 'port'); s.flag('RXD', RX + 30, rx[1], 'port');
    s.flag('TXD', bTx[0] - 30, bTx[1], 'port'); s.flag('RXD', bRx[0] - 30, bRx[1], 'port');
  } else {
    // 正确：ESP32 TXD0 → CH340 RXD（网络 ESP_TXD）；ESP32 RXD0 → CH340 TXD（网络 ESP_RXD）
    s.flag('ESP_TXD', RX + 30, tx[1], 'port'); s.flag('ESP_RXD', RX + 30, rx[1], 'port');
    s.flag('ESP_TXD', bRx[0] - 30, bRx[1], 'port'); s.flag('ESP_RXD', bTx[0] - 30, bTx[1], 'port');
  }
  s.pinFlag(u2, 1, 'GND', 'left');
  s.pinFlag(u2, 7, '5V', 'right');

  // ---- IO2 接 LED（正常输出）
  const io2 = [RX, ry(Rr.IO2)];
  s.wire([io2, [RX + 20, io2[1]], [RX + 20, io2[1] - 60]]);
  const r3 = s.place('R', 'R3', RX + 40, io2[1] - 60);
  const r3p1 = s.pinPos(r3, 1);
  s.wire([[RX + 20, io2[1] - 60], r3p1]);
  const led = s.place('LED', 'LED1', RX + 100, io2[1] - 60);
  s.connect(r3, 2, led, 1);
  s.pinFlag(led, 2, 'GND', 'right');

  // ---- IO34（仅输入）
  const io34 = [LX, ly(L.IO34)];
  if (o.io34Led) {
    s.wire([io34, [LX - 30, io34[1]]]);
    const r4 = s.place('R', 'R4', LX - 50, io34[1]);
    s.wire([[LX - 30, io34[1]], s.pinPos(r4, 2)]);
    const led2 = s.place('LED', 'LED2', LX - 110, io34[1]);
    s.connect(r4, 1, led2, 2);
    s.pinFlag(led2, 1, '+3V3', 'left');
  } else {
    // 正常：IO34 接按键输入
    s.wire([io34, [LX - 30, io34[1]]]);
    const sw = s.place('SW', 'SW2', LX - 50, io34[1]);
    s.wire([[LX - 30, io34[1]], s.pinPos(sw, 2)]);
    s.pinFlag(sw, 1, 'GND', 'left');
  }

  // ---- 悬空网络标签
  if (o.danglingLabel) {
    const io15 = [RX, ry(Rr.IO15)];
    s.wire([io15, [RX + 25, io15[1]]], 'IO15_SPARE');
  }
  return s;
}
