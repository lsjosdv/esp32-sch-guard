---
name: esp32-sch-guard
description: Check EasyEDA Pro (.eprj3) ESP32 schematics via lceda-pro CLI and rule checks, and report beginner-friendly Chinese fix suggestions.
---

# ESP32 原理图避坑检查助手

## 适用场景
当用户希望检查一个嘉立创EDA 专业版（`.eprj3`）ESP32 原理图是否存在常见设计错误（如供电、串口下载、启动引脚、仅输入引脚误用等）时使用本技能。

## 工作流程（草案）
1. 运行 `lceda-pro doctor` 确认嘉立创EDA 专业版客户端已连接。
2. 读取目标 `.eprj3` 工程目录与原理图网表/器件数据。
3. 运行 `scripts/` 下的规则检查脚本，汇总错误等级（严重 / 警告 / 提示）。
4. 用通俗易懂的中文分条说明问题原因、影响以及具体怎么改。