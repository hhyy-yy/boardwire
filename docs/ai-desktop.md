# 桌面豆包实测 · 三家模型如何解读同一份报告

2026 年 12 月 30 日对照了 3 家模型、4 份报告。**12 条原答都保留了总体判定，关键线号、端点和主要原因也与报告相符。** 复核建议有遗漏，两条原答还给信号线增加了错误的供电域要求。按[预先列明的逐题要点](ai.md#怎样复核解读)分开评价，不能把 12 条定位正确等同于 12 条解读完全通过。

另见[第二轮引导提示及逐题变化](ai-guided.md)。首轮原始输入、回复和统计均保留在本页。

## 原答与复核意见

点击表格中的任一评价即可查阅该条原答。首列通向当天实际提交的脱敏提示。每个问题单独新建对话，没有追加纠正或筛选多次结果。

| 输入和本地结果 | DeepSeek V4.1 Flash | Qwen 3.8 Flash | GLM 5.3 Flash |
| --- | --- | --- | --- |
| [A01](../evidence/ai/A01/prompt.txt)　四线匹配，只能作纸面判断 | [四线及边界齐全](../evidence/desktop/deepseek/A01/reply.txt) | [结论正确，供电域表述过宽](../evidence/desktop/qwen/A01/reply.txt) | [结论正确，供电域表述过宽](../evidence/desktop/glm/A01/reply.txt) |
| [A02](../evidence/ai/A02/prompt.txt)　线 1、4 电源与地错接，保持断电核对线序 | [两处都对，额外质疑供电侧](../evidence/desktop/deepseek/A02/reply.txt) | [提到线序，漏明确断电](../evidence/desktop/qwen/A02/reply.txt) | [提到核对针脚，漏明确断电与线序](../evidence/desktop/glm/A02/reply.txt) |
| [A03](../evidence/ai/A03/prompt.txt)　线 2 发送对发送，线 3 接收对接收，核对子板版本和收发针序 | [方向正确，漏版本](../evidence/desktop/deepseek/A03/reply.txt) | [方向正确，漏版本](../evidence/desktop/qwen/A03/reply.txt) | [方向正确，漏版本](../evidence/desktop/glm/A03/reply.txt) |
| [A06](../evidence/ai/A06/prompt.txt)　线 2 的 J2.2 角色未知，先查实际定义 | [待确认保留，错误追加供电域](../evidence/desktop/deepseek/A06/reply.txt) | [待确认保留，错误追加供电域](../evidence/desktop/qwen/A06/reply.txt) | [保留待确认，建议补角色](../evidence/desktop/glm/A06/reply.txt) |

- **A01** 只明确了电源线 1 的供电域关系。两板可以有独立网表。
- **A02** 报告明确给出 J1.1 电源输出、J2.4 地，以及 J1.4 地、J2.1 电源输入。DeepSeek 和千问又将供电侧列作缺项。千问偏向标注或编号问题，现有证据不足以定位实物根因。提醒“不能据此上电”未必包含保持断电和核对线序的具体动作。
- **A03** 这份输入故意只给检查结果，没有指出换版过程。应提示核对版本，不能推断实际原因一定是换版。
- **A06** [引擎](../src/engine.mjs)只允许电源角色填写 `domain`。信号线应先查清 J2.2 的实际方向。把供电域列作这条线的必填项属于新增判据，**DeepSeek 和千问的这两条解读未通过**。原始报告和退出码不受影响。

## 复现和核验

使用 [fb75d05](https://github.com/hhyy-yy/boardwire/tree/fb75d05d4a478d7461188210d7a70108602f5b58) 的 CLI。该提交的 `src`、`bin`、`examples` 和 `evidence/ai` 与 [v1.0.0](https://github.com/hhyy-yy/boardwire/tree/v1.0.0) 相同。使用 Windows 桌面豆包的工作模式，推理强度为高。只提交四份公开提示，没有附加文件。各条先核对输入框中的文本，发送后从结果区域复制回复，Windows 换行统一为 LF。回复按原样保留，未经编辑。

1. 在仓库根目录执行以下第一条命令。阅读 `prompt.txt`，在全新会话选择目标模型，只发送提示正文。保存答复为同目录的 UTF-8 `reply.txt`。使用第三方服务前请自行核对额度与可公开范围。
2. 运行第二条命令录入。按表中模型名称及 `deepseek`、`qwen`、`glm` 替换参数和目录，依次更换 A01、A02、A03、A06。每次新建输出目录。命令不会调用 API。
3. 用当前仓库的第三条命令离线核对本次公开归档。新跑结果允许存在措辞差异，需另行逐题复核。

```sh
node bin/boardwire.mjs explain --report evidence/ai/A02 --out out/replay/deepseek/A02
node bin/boardwire.mjs explain --report evidence/ai/A02 --out out/replay/deepseek/A02 --via desktop --provider deepseek --model "DeepSeek V4.1 Flash" --reply out/replay/deepseek/A02/reply.txt
node tools/verify-desktop.mjs
```

[12 条采集记录](../evidence/desktop/runs.json)包含发送、复制的 UTC 时间和原文摘要。二者间隔包含操作时间。回复文件旁的 `explanation.json` 记录相应报告和提示的 SHA-256。脚本重算输入和本地判定，检查厂商、模型标签、途径、时间顺序和文件对应关系，无法证明后台模型身份或自动裁定文字正确性。

| 客户端显示的消耗 | A01 | A02 | A03 | A06 | 合计 |
| --- | ---: | ---: | ---: | ---: | ---: |
| DeepSeek | 0 | 0 | 0 | 0 | 0 |
| 千问 | 0.52 | 0.42 | 0.43 | 0.36 | 1.73 |
| 智谱 | 1.34 | 1.05 | 1.20 | 0.88 | 4.47 |

本轮界面消耗合计 6.20。数值仅指客户端当次显示的额度，不能据此计算人民币费用、API 价格或普遍免费政策。没有取得厂商 API 回执。此客户端当时可见的两个模式中没有找到百度文心。此前的 [OpenAI 宿主记录](ai-real.md)另列，未混入这次桌面统计。参照[赛事活动页](https://oshwhub.com/activities/ai-hardware-tool-ecosystem)和[官方答疑](https://oshwhub.com/article/article_lmhssouw)，说明实际验证途径及局限。
