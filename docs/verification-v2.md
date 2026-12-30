# BoardWire 2.0.0 · 可复跑的验收记录

2026 年 12 月 30 日，Windows 11 x64。核心程序使用 Node.js 26.13.1，客户端为嘉立创 EDA 专业版 4.1.140.8cc86230。以下按证据来源分列。浏览器、命令行、独立枚举和工程复核覆盖不同问题，数字不累加为一个通过率。

[直接操作](judge-walkthrough.md) · [原立项目标](goals.md) · [多板扩展范围](fleet-plan.md) · [接线实例](field-guide.md) · [视频分段说明](video-v2.md)

## 从工程到线束

| 检查 | 本次结果 | 复核入口 |
| --- | --- | --- |
| 五份专业版工程 | 主控板 1 份，通信与环境板各有 A、B 两份。34 个元件、114 个引脚含未用脚、221 段导线 | [工程及导出步骤](fleet-eda.md) · [采集清单](../evidence/fleet/eda/runs.json) |
| 三板换版 | 两束十线。A/A 初版 10 条匹配，单块换版 2 处冲突，B/B 同时换版 4 处冲突 | [实机 JSON](../evidence/fleet/live-change.json) · [查图步骤](fleet-design-notes.md) |
| 改线与复检 | 固定左端，H1、H2 各交换外设端 2、3 针。B/B 全部匹配，A/A 变为 4 处冲突，四组合无通用候选 | [实机报告复算](../tools/verify-fleet-run.mjs) |
| 跨版反例 | 另一组六针合成输入，单版最少 2 针，两版通用最少 4 针，有两种并列解 | [手算与枚举](common-explained.md) |
| 端子约束 | 固定必改的 H1 第 2 线后无法重排。只锁已匹配的第 1 线仍能移动其他四针 | [工作台复现](judge-walkthrough.md) |
| 图纸与通断 | 模拟一根线断路和另九根线匹配。打印单保留断路，同时纸面仍为十条匹配。空表十条未确认，旧版错表被拒绝 | [通断记录格式](continuity.md) |

两轮五份工程副本均已关闭。每次导出前后工程摘要一致。实机报告的核对编号为 `b583b952df816087`，按当前配置和对照版的内容生成。它用于关联同一份设计的报告和打印单，不能证明来源、页数、实际线序或实物通断。

实机临时网表保留了摘要。重新打开工程时，客户端分配的内部标识可能变化。同源工程另行保存了[五份原生网表和图像](../evidence/fleet/eda/)。复算以位号、针号和网络对应关系为准。需要查看实际安装环境的运行情况，可在已配置好专业版 CLI 的机器上另行执行带 `--live` 的两条命令。

这批工程用于验证接线。主控与无线模块本体以板内端子表示，图中含 SHT20 环境传感器。原理图格式检查通过，自动创建的空 PCB 及拼板有缺画布提示。没有 PCB 布线、打样或台架测量。电气角色、域和线束关系仍需设计者确认。

## 本地程序与独立对照

- `node --test "tests/*.test.mjs"` 本轮 **273 通过，0 失败，0 跳过**，覆盖多板和历史双板。两份工作台均通过源码重建检查。
- [单版独立对照](../tools/verify-fleet-oracle.mjs) 14 组单线束样本，944 种初始线序。计入锁位后共 4,208 次，118 次无需改动、975 次可重排、3,115 次无候选。二针与四针穷举锁位组合，六针只测未锁定线序。
- [跨版独立对照](../tools/verify-across-oracle.mjs) 12 组四针场景，每组 24 种线序、16 种锁定，共 4,608 次。按四个版本组合分别取可行线序交集，128 次无需改动、240 次可重排、4,240 次无通用候选。
- [千线基准](fleet-bench.md) 32 束 × 32 根和 8 束 × 128 根两种合成输入，各查 16 组版次。独立 CLI 含启动与文件输出，中位耗时约 1.41 秒和 1.95 秒。超限搜索返回 `SEARCH_LIMIT`，不把未完成搜索说成无解。
- [离线浏览器检查](../tools/verify-studio.py) 使用隔离浏览器，禁止外联。覆盖 9 个案例、7 种宽度、4 个功能页、真实网表导入、编辑与撤销、同分确认、错误回复、记录重载和打印单。另从发布 ZIP 解压试用。3,421 个引脚、8,020,821 字节的中文配置可以在网页和 CLI 中保存后重开。
- 打印抽检采用 Chrome 的 A4 版式。三板换版单 4 页，六针当前版和通用版各 3 页。另含空表、模拟断路、漏接和 21 针长束样张，共 7 份、29 页，检查了分图完整性、编号与签字位置。更改纸张或页边距会影响页数。

## 分开看 AI 和规则

| 记录 | 输入与结果 | 边界 |
| --- | --- | --- |
| [原双板解读](ai-guided.md) | 四份报告、四个来源、两轮，共 32 条原答。开发宿主 OpenAI Codex GPT-6 与桌面豆包内的 DeepSeek、通义千问、智谱各 8 条 | 可见本地判定。保留了供电域解释偏差。百度文心未做真实作答 |
| [三组匿名角色题](roles-evidence.md) | 开发宿主对 14 条明确线索给出预期建议，4 条弱线索保留未知。15 项过滤在本地。另有 20 个拒绝用例 | 手工小样本，开发宿主了解项目。本地规则对 14 条明确线索也给出了相同结果 |
| [工作台回放](studio-reply.md) | 额外一份宿主原答，解析前后均有 3 项待核对。逐项确认后匹配数 7 → 8 → 9 → 10 | 仅未编辑的内置题面可载入。没有在线推断，也没有自动批准 |

这些记录没有独立盲测条件。五家直连 API 做了离线模拟，未用真实付费请求验证服务可用性、成本或延迟。核验文件摘要只能说明答复内容与归档一致。使用自己的模型前，请先查阅[匿名提示与授权流程](roles.md)。

## 在干净副本中重跑

在仓库根目录分别运行。核心 CLI 与 Node 测试使用 Node.js 22.13 或更高版本，无第三方运行依赖。下列命令无须模型密钥或 EDA 客户端。

~~~sh
node --test "tests/*.test.mjs"
node tools/build-workbench.mjs --check
node tools/build-fleet.mjs --check
node tools/verify-fleet-oracle.mjs
node tools/verify-across-oracle.mjs
node tools/fleet-eda.mjs
node tools/verify-fleet-run.mjs
node tools/verify-roles-evidence.mjs
node tools/verify-studio-reply.mjs
node tools/verify-evidence.mjs
node tools/verify-ai.mjs
node tools/verify-desktop.mjs
node tools/verify-desktop.mjs --guided
node tools/verify-revision.mjs
node tools/check-links.mjs
~~~

下面五条命令的前三条使用 Python 3 标准库。后两条需要 Python Playwright 和本机可用的 Chrome 或 Chromium，实际使用隔离会话，不读取日常浏览器资料。

~~~sh
python tools/pack-fleet.py --check
python tools/pack-workbench.py --check
python tools/pack-ai-review.py --check
python tools/verify-ui.py
python tools/verify-studio.py
~~~

[新版离线包](../downloads/BoardWire-2.0.0.zip) 共 11 个文件，319,472 字节，SHA-256 为 `672e32c9b1830ea6bab328b7828653a2a3b85a0256a4dac8809ad3a306122f63`。旧版入口保留，原始八项目标与坏网表分支可分别查看[双板验收](acceptance.md)和[同一子板的 0 → 2 → 0 复检](revision.md)。

### 可选的实机复跑

请先按[工程操作说明](eda.md)准备客户端。第二条检查的原线序有冲突，预期退出码 **1**。重新运行时，输出路径要换成新目录。

~~~sh
node tools/fleet-eda.mjs --live
node bin/boardwire.mjs fleet demo change --live --out out/live-comparison
~~~
