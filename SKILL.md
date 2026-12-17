---
name: esp32-sch-guard
description: Check EasyEDA Pro (.eprj3) ESP32 schematics via lceda-pro CLI and rule checks, and report beginner-friendly Chinese fix suggestions.
---

# ESP32 原理图避坑检查助手

`#嘉立创EDA AI生态热身赛`

## 适用场景
当用户希望检查一个嘉立创EDA 专业版（`.eprj3`）ESP32 原理图是否存在常见设计错误（如供电、串口下载、启动引脚、仅输入引脚误用等）时使用本技能。

## 工作流程
1. 运行 `node scripts/detect_cli.mjs`，确认本机嘉立创EDA 专业版命令行可用、版本不低于 v4.1.70。
2. 确认目标 `.eprj3` 工程已在嘉立创EDA 中保存（工程是一个文件夹，里面有 `<工程名>.eprj3` 索引和 `sch/` 目录）。
3. 运行 `node scripts/check_esp32.mjs <工程路径> --json`，读取原理图器件、引脚与网络连接并执行规则检查。
4. 根据 JSON 里的 `findings`，用通俗易懂的中文分条说明：问题位置（证据 `evidence`）、原因（`reason`）、怎么改（`fix`）。先讲“严重”，再讲“警告”和“提示”。
5. 用户修改并保存后，再运行一次检查进行复验，对比前后结果。

## 规则列表
| 规则编号 | 等级 | 含义 |
| --- | --- | --- |
| ESP32-PWR-01 | 严重 | 3V3 供电脚接到 5V / VBUS |
| ESP32-PWR-02 | 警告 | 3.3V 缺少去耦电容 |
| ESP32-BOOT-01 | 严重 / 警告 | EN 接 GND 或缺少上拉 |
| ESP32-BOOT-02 | 严重 / 警告 / 提示 | 启动配置脚电平风险（IO0、IO12、IO15、S3 的 IO45 等） |
| ESP32-UART-01 | 严重 | 串口芯片 TX/RX 与 ESP32 直连 |
| ESP32-GPIO-01 | 严重 | 仅输入脚 GPIO34–39 接输出负载 |
| ESP32-NET-01 | 严重 / 警告 | 关键脚未连接、悬空网络标签 |
| ESP32-BOM-01 | 提示 | 缺少位号、封装或立创编号 |

## 输出约定
- `counts`：各等级问题数量；`passed`：没有“严重”问题时为 `true`。
- 如果 `stats.esp32Found` 为 0，要提醒用户原理图里没有识别到 ESP32（器件名称需包含 ESP32）。
- 不要自动修改用户工程；只给出修改建议，由用户确认后修改。

## 自测
`node scripts/selftest.mjs` 会生成正常板与埋坑板并验证每条规则。
