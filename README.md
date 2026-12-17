# ESP32 原理图避坑检查助手（esp32-sch-guard）

`#嘉立创EDA AI生态热身赛`

面向电子研发新手的 **嘉立创EDA 专业版（.eprj3 / lceda-pro CLI）** AI Agent 技能，用于自动检查 ESP32 系列开发板与模块原理图中的常见硬件踩坑点，并输出通俗易懂的中文修改建议。

## 参赛赛道
- **AI Agent 赛道**（Agent Skill + 可复现检查脚本）

## 检查项（v1 已实现）
| 规则编号 | 等级 | 检查内容 |
| --- | --- | --- |
| ESP32-PWR-01 | 严重 | ESP32 的 3V3 供电脚接到了 5V / VBUS 网络 |
| ESP32-PWR-02 | 警告 | ESP32 的 3.3V 供电网络上没有接到 GND 的去耦电容 |
| ESP32-BOOT-01 | 严重 / 警告 | EN（CHIP_PU）接 GND、缺少上拉到 3.3V 的电阻 |
| ESP32-BOOT-02 | 严重 / 警告 / 提示 | 启动配置脚：IO0 直接接 GND 或下拉、ESP32 的 IO12 上拉、ESP32-S3 的 IO45 上拉、IO15 下拉、启动脚接 5V |
| ESP32-UART-01 | 严重 | CH340 / CP2102 / FT232 等串口芯片与 ESP32 的 TX/RX 直连（应为 TX 接 RX 交叉连接） |
| ESP32-GPIO-01 | 严重 | ESP32 仅输入脚（GPIO34–39）接了 LED、蜂鸣器、继电器、MOS 管等输出负载 |
| ESP32-NET-01 | 严重 / 警告 | EN、3V3、GND 关键脚未连接；只有一个引脚的悬空网络标签 |
| ESP32-BOM-01 | 提示 | 器件缺少位号、封装或立创商城编号 |

后续计划：电池充电保护基础项、SPI/I2C 常用引脚冲突、电源符号命名一致性等。

## 目录结构
- `SKILL.md`：AI Agent 技能说明与执行规范
- `CHECKLIST.md`：项目立项目标与验收表
- `scripts/detect_cli.mjs`：检测本机 `lceda-pro` / `easyeda-pro` 命令行与版本
- `scripts/check_esp32.mjs`：读取 `.eprj3` 工程并执行 ESP32 避坑规则检查
- `scripts/lib/eprj3_reader.mjs`：`.eprj3` / `.esch2` 解析与网络连接还原
- `scripts/selftest.mjs`：自测（自动生成正常板与埋坑板并逐条验证规则）
- `scripts/lib/fixture_writer.mjs`、`scripts/lib/esp32_boards.mjs`：自测用的 `.eprj3` 测试工程生成器
- `cases/`：3 个可运行的真实 `.eprj3` 测试案例与预期结果（下一步制作）
- `docs/`：规则说明、模型实测记录与复现指南（后续补充）

## 环境要求
- Node.js 18 或更高版本（脚本零依赖，不需要 npm install）
- 嘉立创EDA 专业版桌面客户端（v4.1.70+，推荐 v4.1.118+，内置 `lceda-pro` CLI）
- 支持 `SKILL.md` 的 AI Agent（如 Claude Code、Codex、Grok Bot 等）

## 使用方法（小白步骤）
1. 打开终端（Windows 可用 PowerShell），进入本仓库目录。
2. 检查命令行环境：
   ```
   node scripts/detect_cli.mjs
   ```
3. 检查一个 `.eprj3` 工程（可以传工程文件夹，也可以传文件夹里的 `.eprj3` 索引文件）：
   ```
   node scripts/check_esp32.mjs D:\我的工程\esp32_board
   ```
4. 需要给 AI Agent 读取时加 `--json`：
   ```
   node scripts/check_esp32.mjs D:\我的工程\esp32_board --json
   ```
5. 按报告里的“怎么改”修改原理图并保存后，再运行一次即可复验。
6. 运行自测：
   ```
   node scripts/selftest.mjs
   ```

退出码：`0` = 没有严重问题；`1` = 有严重问题（加 `--strict` 时有警告也为 1）；`2` = 路径错误或无法读取。

## 报告内容
每条问题包含：规则编号、等级（严重 / 警告 / 提示）、具体器件与引脚或网络证据、为什么有问题、具体怎么改。

## 说明
- 检查脚本只读取工程文件，不会修改你的工程。
- v1 的自测工程由脚本按官方 `.eprj3` 格式生成；真实嘉立创EDA 保存的 `.eprj3` 测试案例将在下一步加入 `cases/` 并实测。
