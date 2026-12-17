#!/usr/bin/env node
/**
 * selftest.mjs —— esp32-sch-guard 自测
 *
 * 在系统临时目录里生成若干符合 .eprj3/.esch2 格式的 ESP32 测试工程：
 *   - 1 个正常参考板：应当 0 问题
 *   - 多个埋坑板：每个坑都必须被对应规则发现
 * 另外检查 JSON 输出、传入 .eprj3 索引文件、错误路径的处理，以及 detect_cli.mjs 能正常运行。
 *
 * 用法：node scripts/selftest.mjs [--keep]   （--keep 保留生成的测试工程）
 * 全部通过返回 0，有失败返回 1。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildEsp32Board } from './lib/esp32_boards.mjs';
import { runCheck } from './check_esp32.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const keep = process.argv.includes('--keep');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'esp32-sch-guard-selftest-'));

let pass = 0; let fail = 0;
function ok(cond, msg) {
  if (cond) { pass += 1; console.log('  ✅ ' + msg); } else { fail += 1; console.log('  ❌ ' + msg); }
}

const cases = [
  { name: 'good', opts: {}, expect: [], clean: true, desc: '正常参考板（应无任何问题）' },
  { name: 'good_s3', opts: { chip: 'ESP32-S3-WROOM-1' }, expect: [], clean: true, desc: 'ESP32-S3 正常参考板' },
  { name: 'vcc_5v', opts: { vcc5v: true }, expect: ['ESP32-PWR-01'], desc: '3V3 脚接到 5V' },
  { name: 'no_decoupling', opts: { noDecoupling: true }, expect: ['ESP32-PWR-02'], clean: ['ESP32-PWR-01'], desc: '3.3V 没有去耦电容' },
  { name: 'en_no_pullup', opts: { enNoPullup: true }, expect: ['ESP32-BOOT-01'], desc: 'EN 没有上拉电阻' },
  { name: 'en_to_gnd', opts: { enToGnd: true }, expect: ['ESP32-BOOT-01'], desc: 'EN 直接接 GND' },
  { name: 'en_floating', opts: { enFloating: true }, expect: ['ESP32-NET-01'], notExpect: ['ESP32-BOOT-01'], desc: 'EN 悬空' },
  { name: 'io0_to_gnd', opts: { io0ToGnd: true }, expect: ['ESP32-BOOT-02'], desc: 'IO0 直接接 GND' },
  { name: 'io12_pullup', opts: { io12Pullup: true }, expect: ['ESP32-BOOT-02'], desc: 'IO12 上拉到 3.3V' },
  { name: 's3_io12_pullup', opts: { chip: 'ESP32-S3-WROOM-1', io12Pullup: true }, expect: [], clean: true, desc: 'ESP32-S3 的 IO12 不是启动配置脚，不应误报' },
  { name: 'uart_straight', opts: { uartStraight: true }, expect: ['ESP32-UART-01'], desc: 'CH340 与 ESP32 串口直连' },
  { name: 'io34_led', opts: { io34Led: true }, expect: ['ESP32-GPIO-01'], desc: 'IO34（仅输入）接 LED' },
  { name: 'dangling_label', opts: { danglingLabel: true }, expect: ['ESP32-NET-01'], desc: '只有一个引脚的网络标签' },
  { name: 'missing_part_info', opts: { ch340NoPart: true }, expect: ['ESP32-BOM-01'], desc: 'CH340 缺少封装和立创编号' },
  { name: 'many_bugs', opts: { vcc5v: true, enNoPullup: true, io0ToGnd: true, uartStraight: true, io34Led: true, danglingLabel: true },
    expect: ['ESP32-PWR-01', 'ESP32-BOOT-01', 'ESP32-BOOT-02', 'ESP32-UART-01', 'ESP32-GPIO-01', 'ESP32-NET-01'], desc: '多个坑同时存在' },
];

console.log('==== esp32-sch-guard 自测 ====');
console.log('测试工程目录：' + tmp);
const dirs = {};
for (const c of cases) {
  const dir = path.join(tmp, c.name);
  dirs[c.name] = dir;
  console.log('\n[' + c.name + '] ' + c.desc);
  try {
    buildEsp32Board(c.name, c.opts).writeProject(dir);
    const r = runCheck(dir);
    const rules = new Set(r.findings.map((f) => f.rule));
    ok(r.stats.esp32Found === 1, '识别到 1 个 ESP32 器件');
    if (c.clean === true) ok(r.findings.length === 0, '没有任何问题（实际 ' + r.findings.length + ' 个' + (r.findings.length ? '：' + r.findings.map((f) => f.rule + '/' + f.target).join('，') : '') + '）');
    for (const e of c.expect) ok(rules.has(e), '发现 ' + e);
    for (const e of c.notExpect || []) ok(!rules.has(e), '没有误报 ' + e);
    for (const e of Array.isArray(c.clean) ? c.clean : []) ok(!rules.has(e), '没有误报 ' + e);
    for (const f of r.findings) {
      if (!f.reason || !f.fix || !f.evidence) ok(false, f.rule + ' 缺少证据/原因/修改建议');
    }
  } catch (e) {
    ok(false, '运行出错：' + (e && e.stack || e));
  }
}

console.log('\n[命令行]');
const node = process.execPath;
const run = (script, args) => spawnSync(node, [path.join(here, script), ...args], { encoding: 'utf8' });

let r = run('check_esp32.mjs', [dirs.good]);
ok(r.status === 0 && /通过/.test(r.stdout), '正常板：中文报告，退出码 0');
r = run('check_esp32.mjs', [dirs.vcc_5v]);
ok(r.status === 1 && /不通过/.test(r.stdout) && /怎么改/.test(r.stdout), '严重问题板：退出码 1，报告含修改建议');
r = run('check_esp32.mjs', [path.join(dirs.uart_straight, 'uart_straight.eprj3'), '--json']);
let j = null; try { j = JSON.parse(r.stdout); } catch { /* 失败 */ }
ok(!!j && j.findings.some((f) => f.rule === 'ESP32-UART-01'), '传入 .eprj3 索引文件 + --json 输出可解析');
r = run('check_esp32.mjs', [path.join(dirs.good, 'sch', 'Schematic1', 'P1.esch2'), '--json']);
j = null; try { j = JSON.parse(r.stdout); } catch { /* 失败 */ }
ok(!!j && j.stats.esp32Found === 1, '传入单个 .esch2 图页也能检查');
r = run('check_esp32.mjs', [dirs.no_decoupling, '--strict']);
ok(r.status === 1, '--strict 时警告也返回退出码 1');
r = run('check_esp32.mjs', [path.join(tmp, 'not_exist')]);
ok(r.status === 2, '路径不存在时返回退出码 2');
r = run('detect_cli.mjs', ['--json', '--no-doctor']);
j = null; try { j = JSON.parse(r.stdout); } catch { /* 失败 */ }
ok(!!j && Array.isArray(j.installations), 'detect_cli.mjs --json 输出可解析');
r = run('detect_cli.mjs', ['--no-doctor']);
ok(/CLI）检测/.test(r.stdout), 'detect_cli.mjs 输出中文检测结果');

if (!keep) fs.rmSync(tmp, { recursive: true, force: true });
else console.log('\n已保留测试工程：' + tmp);
console.log('\n==== 自测结果：通过 ' + pass + ' 项，失败 ' + fail + ' 项 ====');
process.exitCode = fail ? 1 : 0;
