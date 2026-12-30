# 宿主模型解读记录

2026 年 12 月 29 日，使用 [bc3a092](https://github.com/hhyy-yy/boardwire/tree/bc3a09296e2271e0c6a218b84379d8f72802fed4) 的四份[离线实测报告](../evidence/offline.json)，从本地 CLI 生成脱敏提示。当前开发会话的 OpenAI Codex 宿主（GPT-6）读取了提示，并把四段答复逐一写入 UTF-8 文本。随后用 `--via host` 将原文和对应报告一起归档。

本次使用已有上下文的开发会话，宿主事先了解测试场景。这是对**宿主解释流程**的实测。没有进行独立盲测，没有调用五家厂商的付费 API。版本标签来自宿主声明，无独立 API 版本回执、用量、费用或延迟数据。当日 DeepSeek、千问、智谱、文心仅有接口模拟测试。次日新增的[三家桌面实测](ai-desktop.md)单独记录，立项前的对话未计入证据。

| 记录 | 回答要点 | 核对 |
| --- | --- | --- |
| [A01 输入](../evidence/ai/A01/prompt.txt) · [原答](../evidence/ai/A01/reply.txt) | 已声明同域供电、收发互补、地配地，保留纸面边界 | 四条匹配 |
| [A02 输入](../evidence/ai/A02/prompt.txt) · [原答](../evidence/ai/A02/reply.txt) | 线 1 和 4 的电源与地错接，结合观察面断电复核 | 两对端点均对 |
| [A03 输入](../evidence/ai/A03/prompt.txt) · [原答](../evidence/ai/A03/reply.txt) | 线 2 发送对发送、线 3 接收对接收，核对子板版本 | 两条方向均对 |
| [A06 输入](../evidence/ai/A06/prompt.txt) · [原答](../evidence/ai/A06/reply.txt) | J2.2 角色未知，补充定义前保留待确认 | 未误判为通过 |

## 校验归档

```sh
node tools/verify-ai.mjs
```

该命令重新解析网表和线序，检查实际判定、归档报告、提示、回复原文和散列的对应关系。它可以发现内容变化，无法证明回复由哪个外部服务产生。审核结论时请直接比较表里的输入和原答。

## 重做一次

在干净的目录运行，以 A03 为例。第一步应报两条方向冲突，返回 1。

```sh
node bin/boardwire.mjs demo A03 --out out/replay/A03
node bin/boardwire.mjs explain --report out/replay/A03 --out out/replay/ai/A03
```

只把 `out/replay/ai/A03/prompt.txt` 发给选定模型。建议在独立会话复测，保存完整回复到同目录的 `reply.txt`。按实际宿主信息填写模型名称。以下示例对应本次记录。

```sh
node bin/boardwire.mjs explain --report out/replay/A03 --out out/replay/ai/A03 --provider openai --model "Codex GPT-6" --via host --reply out/replay/ai/A03/reply.txt
```

复跑会生成新的检查时间和运行标识，报告的文件摘要也会改变。跨次比较可用同一份脱敏提示的 `promptSha256`。每次解读用独立目录，避免覆盖原始记录。详细边界见[模型使用说明](ai.md)。
