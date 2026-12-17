#!/usr/bin/env node
/**
 * detect_cli.mjs —— 检测本机嘉立创EDA 专业版（lceda-pro）/ EasyEDA Pro（easyeda-pro）命令行
 *
 * 用法：
 *   node scripts/detect_cli.mjs            输出中文状态说明
 *   node scripts/detect_cli.mjs --json     输出 JSON（给 AI Agent 读取）
 *   node scripts/detect_cli.mjs --no-doctor  不运行 doctor（更快）
 *
 * 特点：零依赖、跨平台（Windows / macOS / Linux）、只读检测，不修改任何文件。
 * 查找顺序：环境变量 LCEDA_PRO_PATH / EASYEDA_PRO_PATH → PATH → 常见安装目录。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';

const MIN_VERSION = '4.1.70';      // CLI 最低版本
const RECOMMENDED = '4.1.118';     // 官方推荐版本
const NAMES = ['lceda-pro', 'easyeda-pro'];
const isWin = process.platform === 'win32';

function cmpVer(a, b) {
  const pa = String(a || '0').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

function isFile(p) {
  try { return fs.statSync(p).isFile(); } catch { return false; }
}

function exeNames(name) {
  return isWin ? [name + '.exe', name + '.cmd', name + '.bat'] : [name];
}

/** 收集候选可执行文件 */
function findCandidates() {
  const found = [];
  const add = (p, source) => {
    if (!p) return;
    const clean = String(p).trim().replace(/^"|"$/g, '');
    if (!clean) return;
    let full = clean;
    if (isFile(clean)) full = path.resolve(clean);
    else if (fs.existsSync(clean) && fs.statSync(clean).isDirectory()) {
      // 给的是安装目录：在目录里找 exe
      const hit = NAMES.flatMap(exeNames).map((n) => path.join(clean, n)).find(isFile);
      if (!hit) return;
      full = path.resolve(hit);
    } else return;
    const leaf = path.basename(full).toLowerCase().replace(/\.(exe|cmd|bat)$/, '');
    if (!NAMES.includes(leaf)) return;
    if (!found.some((f) => f.path.toLowerCase() === full.toLowerCase())) {
      found.push({ path: full, name: leaf, source });
    }
  };

  for (const env of ['LCEDA_PRO_PATH', 'EASYEDA_PRO_PATH']) {
    if (process.env[env]) add(process.env[env], '环境变量 ' + env);
  }

  const pathDirs = (process.env.PATH || process.env.Path || '').split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    for (const n of NAMES.flatMap(exeNames)) {
      const p = path.join(dir, n);
      if (isFile(p)) add(p, 'PATH');
    }
  }

  const home = os.homedir();
  const dirs = [];
  if (isWin) {
    for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
      dirs.push(letter + ':\\lceda-pro', letter + ':\\easyeda-pro', letter + ':\\Program Files\\lceda-pro', letter + ':\\Program Files\\easyeda-pro');
    }
    if (process.env.LOCALAPPDATA) {
      dirs.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'lceda-pro'));
      dirs.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'easyeda-pro'));
    }
    if (process.env.ProgramFiles) dirs.push(path.join(process.env.ProgramFiles, 'lceda-pro'), path.join(process.env.ProgramFiles, 'easyeda-pro'));
    if (process.env['ProgramFiles(x86)']) dirs.push(path.join(process.env['ProgramFiles(x86)'], 'lceda-pro'), path.join(process.env['ProgramFiles(x86)'], 'easyeda-pro'));
  } else if (process.platform === 'darwin') {
    dirs.push('/Applications/嘉立创EDA(专业版).app/Contents/MacOS', '/Applications/EasyEDA Pro.app/Contents/MacOS',
      path.join(home, 'Applications', 'EasyEDA Pro.app', 'Contents', 'MacOS'));
  } else {
    dirs.push('/opt/lceda-pro', '/opt/easyeda-pro', '/usr/local/bin', path.join(home, '.local', 'bin'));
  }
  for (const d of dirs) {
    for (const n of NAMES.flatMap(exeNames)) {
      const p = path.join(d, n);
      if (isFile(p)) add(p, '常见安装目录');
    }
  }
  return found;
}

function run(exe, args, timeoutMs = 20000) {
  const r = spawnSync(exe, args, {
    encoding: 'utf8', timeout: timeoutMs, windowsHide: true, shell: false, maxBuffer: 8 * 1024 * 1024,
  });
  return {
    ok: !r.error && r.status === 0,
    status: r.status,
    stdout: r.stdout || '',
    stderr: r.stderr || '',
    error: r.error ? String(r.error.message || r.error) : '',
    timedOut: !!(r.error && r.error.code === 'ETIMEDOUT'),
  };
}

function tryJson(text) {
  const s = String(text || '').trim();
  const i = s.indexOf('{');
  if (i < 0) return null;
  try { return JSON.parse(s.slice(i)); } catch { /* 可能后面还有别的输出 */ }
  // 逐行尝试
  for (const line of s.split(/\r?\n/)) {
    const t = line.trim();
    if (t.startsWith('{')) { try { return JSON.parse(t); } catch { /* 忽略 */ } }
  }
  return null;
}

function readBuildId(exe) {
  try {
    const vf = path.join(path.dirname(exe), 'version');
    if (isFile(vf)) return fs.readFileSync(vf, 'utf8').trim().slice(0, 80);
  } catch { /* 忽略 */ }
  return '';
}

function inspect(c, withDoctor) {
  const info = { ...c, edition: c.name === 'lceda-pro' ? '嘉立创EDA 专业版（国内版）' : 'EasyEDA Pro（国际版）',
    installDir: path.dirname(c.path), version: null, buildId: readBuildId(c.path), cliCapable: false, helpError: '', doctor: null };
  const help = run(c.path, ['--help']);
  const text = help.stdout + '\n' + help.stderr;
  const m = text.match(/(\d+\.\d+\.\d+)(?:\.([0-9a-f]{6,}))?/i);
  if (m) info.version = m[1];
  info.cliCapable = /\bdoctor\b/.test(text) || /\bdoc\b/.test(text);
  if (!help.ok && !text.trim()) info.helpError = help.error || ('退出码 ' + help.status);
  info.versionOk = info.version ? cmpVer(info.version, MIN_VERSION) >= 0 : null;
  info.recommendedOk = info.version ? cmpVer(info.version, RECOMMENDED) >= 0 : null;
  if (withDoctor) {
    const d = run(c.path, ['doctor']);
    const j = tryJson(d.stdout) || tryJson(d.stderr);
    const v = j && (j.value || j.data || j);
    info.doctor = {
      ran: true,
      exitCode: d.status,
      connected: !!(j && (j.ok === true || (v && (v.connected === true || v.bridge === true)))),
      ok: j ? j.ok : null,
      bridgeVersion: v && (v.bridgeVersion || v.bridge_version) || null,
      versionMatch: v && typeof v.versionMatch === 'boolean' ? v.versionMatch : null,
      raw: (d.stdout || d.stderr || d.error || '').trim().slice(0, 1500),
    };
  }
  return info;
}

function main() {
  const args = process.argv.slice(2);
  const jsonMode = args.includes('--json');
  const withDoctor = !args.includes('--no-doctor');
  if (args.includes('--help') || args.includes('-h')) {
    console.log('用法：node scripts/detect_cli.mjs [--json] [--no-doctor]');
    return;
  }
  const candidates = findCandidates();
  const installs = candidates.map((c) => inspect(c, withDoctor));
  const best = installs.find((i) => i.versionOk !== false) || installs[0] || null;
  const result = {
    ok: !!best && best.versionOk !== false,
    platform: process.platform,
    minVersion: MIN_VERSION,
    recommendedVersion: RECOMMENDED,
    selected: best ? best.path : null,
    installations: installs,
  };

  if (jsonMode) {
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.ok ? 0 : 1;
    return;
  }

  console.log('==== 嘉立创EDA 专业版命令行（CLI）检测 ====');
  if (!installs.length) {
    console.log('❌ 没有找到 lceda-pro 或 easyeda-pro。');
    console.log('   请安装嘉立创EDA 专业版桌面客户端（v' + MIN_VERSION + ' 及以上），网页版没有命令行。');
    console.log('   如果装在了其他位置，可以设置环境变量 LCEDA_PRO_PATH 指向 lceda-pro.exe。');
    process.exitCode = 1;
    return;
  }
  for (const i of installs) {
    console.log('');
    console.log('• ' + i.edition);
    console.log('  位置：' + i.path + '（来源：' + i.source + '）');
    console.log('  版本：' + (i.version || '未知') + (i.buildId ? '（build ' + i.buildId + '）' : ''));
    if (i.versionOk === false) console.log('  ⚠️ 版本低于 v' + MIN_VERSION + '，不支持命令行，请升级。');
    else if (i.versionOk === true && i.recommendedOk === false) console.log('  ℹ️ 版本满足最低要求，但低于推荐的 v' + RECOMMENDED + '，建议升级到最新版。');
    else if (i.versionOk === true) console.log('  ✅ 版本满足要求。');
    if (i.helpError) console.log('  ⚠️ 运行 --help 失败：' + i.helpError);
    if (i.doctor) {
      if (i.doctor.connected) {
        console.log('  ✅ doctor：已连接到正在运行的嘉立创EDA 客户端' + (i.doctor.bridgeVersion ? '（bridge ' + i.doctor.bridgeVersion + '）' : '') + '。');
        if (i.doctor.versionMatch === false) console.log('  ⚠️ CLI 与客户端桥接版本不一致，请重启客户端或升级。');
      } else {
        console.log('  ⚠️ doctor：没有连上客户端。请先打开嘉立创EDA 专业版桌面客户端，再重新检测。');
        if (i.doctor.raw) console.log('     原始输出：' + i.doctor.raw.split(/\r?\n/)[0].slice(0, 200));
      }
    }
  }
  console.log('');
  console.log(result.ok ? '结论：命令行可用。' : '结论：命令行暂不可用，请按上面的提示处理。');
  console.log('说明：本工具只读取原理图文件，不依赖客户端是否打开；doctor 只用于确认客户端连接状态。');
  process.exitCode = result.ok ? 0 : 1;
}

main();
