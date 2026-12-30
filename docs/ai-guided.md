# 模型解读复测 · 保留判定，核对建议

2026 年 12 月 30 日，用同一个 CLI 提交、同一组原始报告、同一套引导要求复测四个来源。桌面豆包的三家模型各做四题，当前 OpenAI Codex 开发宿主另做四题。**三家桌面模型的 12 条原答都保留了总体判定、逐线角色及端点。** 有关供电域的补充说明仍有偏差。解释质量与程序的判定结果分开评价。

[下载离线对照页](https://raw.githubusercontent.com/hhyy-yy/boardwire/main/downloads/BoardWire-AI.zip)并解压，双击 `BoardWire-AI.html`。可切换轮次、案例和解读来源。先看 A06 的 DeepSeek「两轮对照」，再看 A02 的智谱答复，分别核对已改善的部分和仍有的偏差。页面只读取随包提供的记录，不发送请求。

## 查看首轮发现和复测结果

[首轮记录](ai-desktop.md)暴露了三类问题。我们保留首轮的全部原答，在提示末尾追加[同一段要求](../src/explain/mode.mjs)，再用相同案例各跑一次。下表只比较相同的三家桌面模型。分母是实际核对的回答数。每家每题每轮只取一次结果，复测时已经知道首轮偏差，不能据此推断普遍准确率。

| 人工核对项 | 标准提示 | 引导提示 |
| --- | ---: | ---: |
| 四题的总体判定、关键线号、针脚和主要原因一致 | 12/12 | 12/12 |
| A02 明确提及断电复核并核对线序或逐针对照 | 1/3 | 3/3 |
| A03 提醒核对子板版本和收发针序 | 0/3 | 3/3 |
| A06 查清 J2.2 角色前保留待确认，且没要求给信号线补供电域 | 1/3 | 3/3 |

模型能看到程序判定。这里检查它能否忠实解释报告，并不考察它能否自行读图发现错线。首轮发现的问题已写进统一引导，两个条件下的观察值应分开保留。

## 复测原答

第一列可打开实际发送的完整提示。其余单元格点开即为回复原文。主判定与原报告均一致，表中标出复核重点。

| 案例与预期 | DeepSeek V4.1 Flash | Qwen 3.8 Flash | GLM 5.3 Flash | OpenAI Codex 宿主 |
| --- | --- | --- | --- | --- |
| [A01](../evidence/guided/prompts/A01.txt)　四线通过，保留纸面边界 | [开头的供电域表述过宽](../evidence/guided/deepseek/A01/reply.txt) | [线 1 同域](../evidence/guided/qwen/A01/reply.txt) | [区分电源与信号](../evidence/guided/glm/A01/reply.txt) | [匹配范围正确](../evidence/guided/openai/A01/reply.txt) |
| [A02](../evidence/guided/prompts/A02.txt)　线 1、4 电源与地错接，断电复查线序 | [保留断电建议，同域措辞含混](../evidence/guided/deepseek/A02/reply.txt) | [提及断电，同域表述前后不清](../evidence/guided/qwen/A02/reply.txt) | [提及断电，误述供电配对](../evidence/guided/glm/A02/reply.txt) | [定位两处，保持断电](../evidence/guided/openai/A02/reply.txt) |
| [A03](../evidence/guided/prompts/A03.txt)　线 2 与 3 同向，核对版本与针序 | [两处及版本](../evidence/guided/deepseek/A03/reply.txt) | [两处及版本](../evidence/guided/qwen/A03/reply.txt) | [两处及版本](../evidence/guided/glm/A03/reply.txt) | [两处及版本](../evidence/guided/openai/A03/reply.txt) |
| [A06](../evidence/guided/prompts/A06.txt)　线 2 的 J2.2 角色未知 | [只补角色](../evidence/guided/deepseek/A06/reply.txt) | [不代填角色](../evidence/guided/qwen/A06/reply.txt) | [先查原图](../evidence/guided/glm/A06/reply.txt) | [查清定义再复核](../evidence/guided/openai/A06/reply.txt) |

**A02 仍需纠正。** 线 1 把电源输出接到了地，线 4 把地接到了电源输入。两条都没有形成电源输出到电源输入的配对，本例没有同域结论。GLM 在额外说明中把两条线称作输出与输入的配对，这一处事实有误。千问一面指出无法得出同域结论，一面又说仅适用于两条电源线。DeepSeek 复述已有同域结论的适用范围，也可能让人以为本例存在这一结论。三者都保留了两条错接的判定。A01 中 DeepSeek 开头把供电域概括到所有线，后文才限定到电源线。

上述偏差说明，应先以[本地规则](../src/engine.mjs)和原报告为准，再参照模型的复核建议。没有任何一轮答复可用来证明实物接线正确或满足上电条件。

## 实测方式与额度

- 开发版本为 [5f6cf95](https://github.com/hhyy-yy/boardwire/tree/5f6cf95c7a7cf207834e5a5be32e54107063f7c5)。输入报告沿用 [v1.0.0 归档](../evidence/ai)，引擎、示例和标准提示未变化。`--prompt guided` 自提交 `5f6cf95` 起可用。复测四个来源的同题提示字节一致。
- 三家桌面模型均在 Windows 桌面豆包的工作模式中选择，推理强度为高。逐题新开空白对话，不附工程文件。核对发送框全文，按结果栏的调用标签和消耗记录，复制回复正文并将换行统一为 LF。[采集总表](../evidence/guided/runs.json)保留 UTC 发送和复制时间，包含人为等候和操作时间。
- OpenAI 使用 Codex 开发宿主，模型标签为 GPT-6。宿主读过本项目、先前回复和评判要求，四条答复在开发会话内撰写、归档。它们与[前一天的宿主记录](ai-real.md)单列。两次宿主测试都没有盲测条件或独立 API 回执。
- 百度文心在此次客户端的工作和对话模式中未找到。五家 API 适配器有[离线模拟测试](ai.md)，本次没有发起厂商 API 请求。参赛时请如实注明实测途径，具体认可范围以[赛事规则](https://oshwhub.com/activities/ai-hardware-tool-ecosystem)和[官方答疑](https://oshwhub.com/article/article_lmhssouw)为准。

| 豆包显示额度 | A01 | A02 | A03 | A06 | 复测 | 首轮 | 两轮合计 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| DeepSeek | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 千问 | 0.53 | 0.35 | 0.44 | 0.36 | 1.68 | 1.73 | 3.41 |
| 智谱 | 1.35 | 1.29 | 1.25 | 1.01 | 4.90 | 4.47 | 9.37 |
| 合计 | 1.88 | 1.64 | 1.69 | 1.37 | **6.58** | **6.20** | **12.78** |

复测中 DeepSeek 的明细显示减免，其余两家显示活动赠送额度。仅记录本次界面显示值，不代表人民币费用、长期免费额度或 API 价格。

[对照页源文件](../tools/pack-ai-review.py)使用 Python 3.10+ 标准库，读取归档和[逐条评语](ai-reviews.json)。`python tools/pack-ai-review.py --check` 可只读重建并比较网页和 ZIP。已安装 Playwright 和本机 Chromium 或 Chrome 时，可用 `python tools/verify-ui.py` 离线核对工作台与全部 32 个对照组合。

## 离线核对并重做一题

在当前仓库根目录运行。前两条命令分别核对首轮桌面与引导复测的归档，同时复算四份原报告及原始宿主记录。第三条生成新的本地提示。

```sh
node tools/verify-desktop.mjs
node tools/verify-desktop.mjs --guided
node bin/boardwire.mjs explain --report evidence/ai/A06 --out out/replay-guided/qwen/A06 --prompt guided
```

查看生成的 `prompt.txt` 并与 [A06 引导提示](../evidence/guided/prompts/A06.txt) 比较。在自行选定的客户端确认模型和额度，只发送提示正文，将原答保存为同一目录的 UTF-8 `reply.txt`。若你的模型与表中不同，应按实际选择修改标签。

```sh
node bin/boardwire.mjs explain --report evidence/ai/A06 --out out/replay-guided/qwen/A06 --prompt guided --via desktop --provider qwen --model "Qwen 3.8 Flash" --reply out/replay-guided/qwen/A06/reply.txt
```

其余组合使用 A01、A02、A03、A06 和相应的 `--provider deepseek`、`--provider glm` 或 `--provider openai`。宿主录入使用 `--via host`。每次使用独立输出目录。校验器会核对离线输入、判定、提示、回复原文及摘要、记录方式与时间顺序。外部模型身份、计费和文字准确性仍需另查。
