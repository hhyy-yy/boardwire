# 可选的模型解读

本地 `check` 和 `demo` 独立作出判定。两者都不调用大模型。需要帮忙解释时，才对已有 `report.json` 单独运行 `explain`。退出码 0 表示预览或留证完成，2 表示这次解读未完成。线束是否通过，始终查看原报告的 `status`。

## 评委复跑一次宿主解读

在仓库根目录依次运行以下命令。A03 的两条方向冲突是有意设置的，第一条命令应返回 1。请继续执行第二条。

```sh
node bin/boardwire.mjs demo A03 --out out/A03
node bin/boardwire.mjs explain --report out/A03 --out out/ai/host/A03
```

核对第二条命令的输出，在选定模型的 Agent 宿主里新开对话，把 `out/ai/host/A03/prompt.txt` 的全文原样粘贴进去。记录界面显示的模型名与版本。回复应同时定位第 2 线 TX 接 TX 和第 3 线 RX 接 RX，并建议核对子板版本及线序。按下方路线一录入回复，再对照 `out/A03/report.html` 中的原始冲突。改测 A01、A02、A06 时只需替换案例编号。重复同一案例时，请给每次解读使用新的留证目录。

## 追加复核要求

[三家桌面实测](ai-desktop.md)中，有答复漏掉核对版本或把供电域当成信号线的必填条件。[引导提示复测](ai-guided.md)记录了改进和仍需纠正的附加说明。当前仓库的 CLI 可通过 `--prompt guided` 把一段[固定的复核要求](../src/explain/mode.mjs)附在原提示末尾。它适用于全部案例，提醒保持断电、核对版本和针序、限定供电域的适用范围。它不会改动本地判定，模型答复仍需逐项复核。

```sh
node bin/boardwire.mjs explain --report evidence/ai/A06 --out out/guided/A06 --prompt guided
```

录入答复或经确认发送 API 请求时，保留同一个 `--prompt guided` 和同一输出目录。工作台与已发布的 v1.0.0 使用标准提示。当前 CLI 省略该选项或指定 `--prompt standard` 时也沿用原文和摘要。两种模式与各自预览绑定，不能混用留证目录或确认码。引导模式在预览和解读记录内增加 `promptMode` 字段，值为 `guided`。

## 先看清会发出什么

第二条命令在本机生成 `prompt.txt` 与 `preview.json`，不读取模型密钥。只想查看提示也可以运行 `node bin/boardwire.mjs explain --report out/A03/report.json`。检查结果为输入错误、解读所需字段有误、线与未接端点合计超过 128 项，都会停止预览。

- 提示用 J1、J2 代指左端和右端。只保留一至四位纯数字线号和针号，其他线号按报告中出现的顺序改作 W1、W2 等。非数字或较长的针号改作 P1、P2 等，左右各自计数。先逐行走 `wires`，再走 `missing`。数字编号不占别名序号。定位原针脚时对照本地报告同一行，不能把 P1 直接当成实物标号。
- 角色和判断依据取自固定词表。工具会用本地规则复核逐线结论。板名、原位号、网名、电源域名、文件路径、运行标识、原始备注、试换结果、原始网表和工程均不进入请求。
- 脱敏摘要仍透露连接关系、线数、部分针号和角色。含保密设计时先确认有权发送。只把 `prompt.txt` 的内容交给模型，保留其余文件在本地。

## 路线一　用 Agent 宿主或桌面客户端

1. 选定模型，在全新对话里只提供刚才预览的提示，记录界面显示的模型名称、版本和平台。若使用宿主直接读取提示文件，请只让它读取这一份提示，不给预期答案。
2. 将实际回复原文以 UTF-8 文本保存为 `out/ai/host/A03/reply.txt`，最大 64 KiB。不要包含账号、密钥、请求头或无关对话。
3. 例如，OpenAI 的 Codex 宿主可执行下方命令。将模型标签替换为实际可确认的名称及版本。桌面客户端改用 `--via desktop`，并选对应的厂商和模型。

```sh
node bin/boardwire.mjs explain --report out/A03 --out out/ai/host/A03 --provider openai --model "Codex" --via host --reply out/ai/host/A03/reply.txt
```

人工录入核对预览目录中的提示文本、报告和提示摘要值。重新运行检查后，即使结论相同，报告标识也可能改变，请另建目录重新预览。录入过程不调用 API，记录保留来源类型、用户填写的模型标签与回复。工具无法独立验证外部回复来源，需另留宿主记录，未披露的模型快照或费用标注未知。

## 路线二　使用厂商 API

选择有权限的模型 ID，先预览。以下例子使用 [DeepSeek 调用文档](https://api-docs.deepseek.com/zh-cn/)中的模型标识。

```sh
node bin/boardwire.mjs explain --report out/A03 --out out/ai/deepseek/A03 --provider deepseek --model deepseek-flash
```

核对终端显示的脱敏内容、目标地址和模型。**发送可能计费。** 通过本机密钥管理工具把相应密钥注入进程环境，避免将值写在参数、源代码、截图和日志里。参见 [API 密钥保管建议](https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety)。

确实要发出时，在上面同一命令末尾追加 `--send 本次显示的16位确认码`，将中文部分替换为终端显示的值。确认码绑定报告字节、提示、厂商、模型和地址。模型或报告改变后需要重新预览。确认码是内容核对措施，不能代替权限管理。

| 厂商参数 | 进程环境变量 | 固定 HTTPS 目标与官方参考 |
| --- | --- | --- |
| `openai` | `OPENAI_API_KEY` | [OpenAI · api.openai.com/v1/chat/completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create/) |
| `deepseek` | `DEEPSEEK_API_KEY` | [DeepSeek · api.deepseek.com/chat/completions](https://api-docs.deepseek.com/zh-cn/) |
| `qwen` | `DASHSCOPE_API_KEY` | [阿里云百炼 · dashscope.aliyuncs.com/compatible-mode/v1/chat/completions](https://help.aliyun.com/zh/model-studio/compatibility-of-openai-with-dashscope) |
| `glm` | `ZHIPUAI_API_KEY` | [智谱 · open.bigmodel.cn/api/paas/v4/chat/completions](https://docs.bigmodel.cn/cn/guide/start/quick-start) |
| `ernie` | `QIANFAN_API_KEY` | [百度千帆 · qianfan.baidubce.com/v2/chat/completions](https://cloud.baidu.com/doc/qianfan-api/s/wmwbl48n4)，[鉴权](https://cloud.baidu.com/doc/qianfan-api/s/Vmwbk715n) |

五条路线使用 Bearer 鉴权和 Chat Completions 的单轮非流式文本接口。选择能接受这组通用参数的模型。百炼使用北京地域公共兼容域名，密钥需对应北京地域。百度使用千帆 API Key。工具不允许自定义转发地址、自动重试或跟随重定向。单次超时 90 秒，返回体限 1 MiB，解读正文限 64 KiB。超时后服务端仍可能计量，重试前先查用量。

## 怎样复核解读

可对照[宿主记录](ai-real.md)与[三家桌面原答及偏差](ai-desktop.md)，区分线号定位准确、复核建议完整和解读是否增加了新条件。

`explanation.json` 单独保存厂商、模型、来源、时间、报告和提示的 SHA-256。API 成功时还保留可识别的返回模型、正文、耗时及厂商提供的用量数字。接口失败会尽量保留错误类别和简明原因。保留状态 `received` 仅表示收到文字，`failed` 表示未取得可用答复。已有的 `explanation.json` 不会被覆盖，再测请换目录。未经复核的回复只作文本参考，不能作为命令执行或代替纸面判定。

按同一 Git 版本、同一组报告和同一提示对照不同厂商。每个案例的不同厂商预览应有相同的 `promptSha256`。将上述命令中的案例编号换成下表各项，按厂商及案例分别保存结果。建议逐条记录实际命令、模型版本、结果与偏差。

| 案例 | 解读的核对要点 |
| --- | --- |
| A01 | 四线的角色均匹配。已确认同域的电源输出与输入可配对。须说明纸面判定的边界。 |
| A02 | J1.1 至 J2.4 与 J1.4 至 J2.1 两处电源和地错接。应提醒保持断电并核对线序。 |
| A03 | 第 2 线 TX 接 TX、第 3 线 RX 接 RX。应核对子板版本及收发针序。 |
| A06 | 第 2 线右端 J2.2 缺少角色。应先补充实际方向，保留待确认。 |

遗漏冲突、编造异常、把未知当通过或宣称可安全上电，均标为解读未通过。调用失败单列为未完成。运行 `node --test tests/explain.test.mjs tests/explain-multi.test.mjs` 可在离线环境用模拟响应检验五条请求路径和输出隔离。模拟测试仅验证程序行为。依照[活动要求](https://oshwhub.com/activities/ai-hardware-tool-ecosystem)和[官方答疑](https://oshwhub.com/article/article_lmhssouw)，申报兼容性时只列有真实运行记录、可复核的厂商。
