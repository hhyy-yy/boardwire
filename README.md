# 板间对线 · BoardWire 2.0

#嘉立创EDA AI生态热身赛

**设备试产前，硬件工程师要决定能否继续领用库存线束。** 主控不动，通信板和环境板从 A 版换成 B 版。两个插座的针数都没变，沿用旧线序却会接错四根线。板间对线读取嘉立创 EDA 的网表，按已确认的线序、网络角色和电压域定位冲突，算出需要移动的最少端子数，再把改法放回旧板验证。

[哔哩哔哩参赛视频 · 2 分 35 秒](https://www.bilibili.com/video/BV1VKm3zRE9N/)　·　[在线试用](https://boardwire-lab.sizedspark32.chatgpt.site/#change)　·　[八项立项目标](docs/goals.md)　·　[三例复跑与 276 项测试记录](docs/review-video.md)　·　[离线网页版](https://raw.githubusercontent.com/hhyy-yy/boardwire/main/downloads/BoardWire-2.0.0.zip)

视频从试产备料开始。00:33 对比换版前后，00:57 复检改线副本，01:31 查看角色缺失时的处理，02:10 从公开仓库复跑下面三个案例。

## 三个可独立运行的测试案例

**安装。** 安装 [Node.js](https://nodejs.org/) 22.13 或更高版本。[下载完整源码](https://github.com/hhyy-yy/boardwire/archive/refs/heads/main.zip)并解压，进入含 `package.json` 和 `bin` 的目录。三例直接读取仓库里的[五份原生网表](evidence/fleet/eda/)，无须安装 npm 依赖、启动 EDA 或提供模型密钥。只下载网页离线包无法运行以下命令。

**一键核对。** 在源码根目录运行以下命令。看到 `3/3 案例符合预期` 且验收脚本退出 `0` 即通过。[查看本次公开仓库复跑输出和演示时间点](docs/review-video.md)

~~~sh
node tools/verify-judge-cases.mjs
~~~

| 场景 | 单独运行的命令 | 当前线序的预期结果 | 退出码 |
| --- | --- | --- | --- |
| ① 两块 A 版外设，库存线束直连 | `node bin/boardwire.mjs fleet demo initial` | 10 条匹配，当前版无需改线 | `0` |
| ② 两块外设同时换成 B 版，线束不变 | `node bin/boardwire.mjs fleet demo change` | 4 处冲突，H1 串口收发同向，H2 时钟和数据接反 | `1` |
| ③ 回到 A 版，去掉三项角色声明 | `node bin/boardwire.mjs fleet demo unknown` | 3 条待确认，定位到 J1.2、J3.3 和 J4.2，暂停改线规划 | `3` |

逐例执行时请分开运行。第二例和第三例故意保留了错接和信息缺失，分别返回 `1` 和 `3`。[验收脚本](tools/verify-judge-cases.mjs)会核对这些退出码以及每根线的针号、网名和判定，并重新打开第二例的改线副本，验证十根线全部匹配。[查看输入文件、逐针预期和复检方法](docs/review-cases.md)

## 在工作台复查四处错接

打开[三板换版示例](https://boardwire-lab.sizedspark32.chatgpt.site/#change)，点 H1 和 H2 查看四条冲突。点「预览改线」→「应用到副本并复检」，十根线重新匹配。撤销后点「版本复检」，观察同一套候选为什么在两块旧板上又错了四根。

[![实际工作台显示 3 块板、2 条线束、4 处冲突，右侧列出四个需要移动的端子](docs/images/fleet-change.png)](https://boardwire-lab.sizedspark32.chatgpt.site/#change)

## 一条线为什么会接错

通信板内部模块座 J103.2 在 A、B 两版始终是接收端。但它通向的外部插座从 J3.2 移到了 J3.3。旧线束把主控板的发送信号送到 J3.2，恰好变成发送接发送。环境板也把时钟和数据换了位置。[沿原理图追线](docs/field-guide.md) · [五份嘉立创 EDA 工程](docs/fleet-eda.md) · [实机复检报告](evidence/fleet/live-change.json)

| 通信板 / 环境板 | 旧线束 | 按 B / B 的方案改线 |
| --- | --- | --- |
| A / A | 10 条匹配 | 4 处冲突 |
| B / A 或 A / B | 各 2 处冲突 | 各 2 处冲突 |
| B / B | 4 处冲突 | 10 条匹配 |

H1、H2 各交换外设端的第 2 和第 3 针，当前版总共改四个右端。要同时满足四种板卡组合，主控发送线既要去 J3.2 又要去 J3.3。这批接法没有通用解。

[六针合成案例](https://boardwire-lab.sizedspark32.chatgpt.site/#common)则有通用解。只管当前版，改两针就够。对照版把两个输入接在同一网上，原方案会把两路输出连在一起。兼容两版最少改四针，有并列解，需要核对后再选择。[看六种排法的逐项对照](docs/common-explained.md)

<details>
<summary>查看版本矩阵和其他可操作的案例</summary>

![六针案例中当前版候选在改版后有三条待确认，通用方案在两版都匹配](docs/images/fleet-common.png)

| 打开案例 | 可以尝试的操作 |
| --- | --- |
| [初版整机](https://boardwire-lab.sizedspark32.chatgpt.site/#initial) / [只换通信板](https://boardwire-lab.sizedspark32.chatgpt.site/#mixed) | 对比同号直连的线序，找出受换版影响的两条串口线 |
| [端子锁定](https://boardwire-lab.sizedspark32.chatgpt.site/#locked) | 锁住必须改接的 H1 第 2 线时，当前约束下无解。解除锁定后再看方案 |
| [电压域不一致](https://boardwire-lab.sizedspark32.chatgpt.site/#voltage) | 区分已声明的域冲突与仍需复核的关联线 |
| [角色待核对](https://boardwire-lab.sizedspark32.chatgpt.site/#unknown) | 回放一次匿名角色建议，逐项确认前仍保留三项待核对 |
| [缺少一根线](https://boardwire-lab.sizedspark32.chatgpt.site/#missing) | 抽掉一根必接线后，分别找到两端的漏接针 |
| [跨线束共网](https://boardwire-lab.sizedspark32.chatgpt.site/#shared) | 沿另一条线束找到接到同一网的两路电源输出 |

除六针合成案例外，另外八例使用五份工程的归档网表。锁定、电压域、缺线、角色和多源条件通过更改示例声明或装配关系来演示。没有对应的实物测量。

</details>

## AI 在哪里参与

- **核对角色。** 在[角色待核对](https://boardwire-lab.sizedspark32.chatgpt.site/#unknown)中点「AI 辅助」→「载入原答」→「校验并列出建议」。这份 [Codex 开发宿主原答](docs/studio-reply.md)只供回放。先保留三项待确认，逐条对照本板原图后，匹配数从 7 变为 8、9、10。也能使用本地建议，或自己预览匿名提示并导入新答复。
- **解释检查结果。** 双板版保留[四个来源的两轮原答](docs/ai-guided.md)，包括出错的供电域解释。新版另有[三组匿名角色题](docs/roles-evidence.md)。这些小样本有开发上下文，不能替代独立盲测或厂商 API 联调。
- **判定和求解在本地完成。** [五家 API 接口](docs/roles.md)有离线模拟测试。工作台不自动发网表或模型请求。CLI 联网调用由操作者另行配置。模型不能代填电压域、批准线序或写回 EDA 工程。

## 使用自己的工程

解压[离线包](downloads/BoardWire-2.0.0.zip)后双击 `BoardWire-2.html`，无须安装依赖或提供密钥。点「导入」选择原生 `.enet` 网表，逐板挑选连接器，再添加线束。按本板设计确认角色、名义电压域和功能组。关闭前请导出工作区 JSON，通断记录另存。网页支持当前版和通用版的打印复核单。

运行核心 CLI 与 Node 测试需要 Node.js 22.13 或更高版本。下列命令在仓库根目录分别执行。

~~~sh
node bin/boardwire.mjs fleet demo initial
node bin/boardwire.mjs fleet demo change --out out/changed
node bin/boardwire.mjs fleet check out/changed/candidate.json --alternatives out/changed/alternatives.json
~~~

预期退出码依次是 `0、1、0`。第二步检出了原线序冲突，因此退出 1。最后一步检查改线副本，当前版匹配，对照版仍有失配。`--out` 只接受尚不存在的新目录。已安装专业版并启用 CLI 时，可用 `node bin/boardwire.mjs fleet demo change --live` 从五份工程副本重新导出。

[命令行接入](docs/fleet-cli.md) · [整机判定](docs/fleet-check.md) · [最少改针的限制](docs/planner.md) · [通断表填写方法](docs/continuity.md) · [千线基准](docs/fleet-bench.md) · [参赛视频与字幕](docs/review-video.md)

2.0 首发资料包括[原版分章演示 · 2 分 06 秒](https://boardwire-lab.sizedspark32.chatgpt.site/demo.html)、[原版字幕](docs/video-v2.md)和[首发时的 273 项测试](docs/verification-v2.md)。

**复核范围。** 仅在同一线束已占用的右端位置内重排，左端与锁定线保持不变。遇到缺失声明、找不到可行解或搜索超限时，先查看具体原因。实际连接器观察面、额定值、通断和上电条件需要另行验证。这里的实机验证指 EDA 客户端和软件操作，视频里的断路是模拟记录。

---

## 原始立项与双板工作台 1.0

下面保留双板验收方法、历史模型记录和旧版入口。双板使用 `schema: 1`，多板使用 `schema: 2`，两种工作区请分别打开。

**看演示**　[打开或下载视频 · 2 分钟](https://raw.githubusercontent.com/hhyy-yy/boardwire/main/docs/BoardWire-demo.mp4) · [分段操作和视频简介](docs/video.md) · [同一子板改版实录 · 0 → 2 → 0](docs/revision.md)

**直接试用**　[工作台与示例网表 · ZIP，274 KiB](https://raw.githubusercontent.com/hhyy-yy/boardwire/main/downloads/BoardWire-1.0.0.zip) · [完整项目 v1.0.0](https://github.com/hhyy-yy/boardwire/releases/tag/v1.0.0) · [图文操作说明](docs/workbench.md) · [实机验收记录](docs/acceptance.md)

**模型解读复测**　[离线对照页 · ZIP](https://raw.githubusercontent.com/hhyy-yy/boardwire/main/downloads/BoardWire-AI.zip) · [四份报告与两轮结果](docs/ai-guided.md)。解压后打开 `BoardWire-AI.html`，点「两轮对照」可查看同一案例的提示、原答与复核意见。

先解压工作台 ZIP，再双击 `BoardWire.html`。默认案例 A03 会标出两条方向冲突。点「子板换版对照」查看初版和改版之间的变化。再回到「编辑线束」，将 J1.2 的右端选成 J2.3，再点「应用并复检」。两条交叉线重新匹配。网页全程离线，可导入自己的网表，导出报告与配置。

![板间对线工作台中，第 2 线两端都是发送，第 3 线两端都是接收](docs/images/workbench.png)

### 先看一次真实改版

主控板 J1 不变。传感器板改版后，J2 的 2、3 脚网络换位。两块板仍用四针接口，原直连线的两条信号却已不匹配。

| 同一条直连线 | 主控板 | 子板初版 A01 | 子板改版 A03 | 复核结果 |
| --- | --- | --- | --- | --- |
| 1 | `J1.1 +3V3` | `J2.1 VCC` | `J2.1 VCC` | 已声明同一电源域，输出配输入 |
| 2 | `J1.2 MCU_TX` | `J2.2 SENSOR_RX` | `J2.2 SENSOR_TX` | 改版后 TX 接 TX |
| 3 | `J1.3 MCU_RX` | `J2.3 SENSOR_TX` | `J2.3 SENSOR_RX` | 改版后 RX 接 RX |
| 4 | `J1.4 GND` | `J2.4 GND` | `J2.4 GND` | 地配地 |

查看原理图导出图页　[主控板](docs/images/host.png) · [子板初版](docs/images/sensor-a.png) · [子板改版](docs/images/sensor-b.png) · [子板恢复](docs/images/sensor-restored.png) · [两版并排复核](docs/workbench.md#把两版子板放在一起看)

### 安装与复现

下载仓库 ZIP 并解压，或用 Git 克隆。命令行需要 [Node.js](https://nodejs.org/) 22.13 或更高版本，无第三方运行依赖，无需 npm 安装或模型密钥。下列命令在解压后的仓库根目录执行。

```sh
git clone https://github.com/hhyy-yy/boardwire.git
cd boardwire
node --version
```

先用随仓库提供的专业版原生网表。请分别执行下面三条命令。第二条在检测到错接时会按设计返回 1，可继续执行第三条。

```sh
node bin/boardwire.mjs demo A01 --out out/A01
node bin/boardwire.mjs demo A03 --out out/A03
node bin/boardwire.mjs demo A08 --out out/A08
```

打开各自目录的 `report.html`，点击线条、判定数量或表格行查看依据。A01 四线通过，A03 两线冲突。A08 保留改版子板，改用另一份线序声明后四条通过。三份 `report.json` 可供脚本复核。试换候选会完整重算，仅供比较，不会改动纸面配置、工程或实物。

#### 在同一张原理图里验证换版

运行 `node tools/revision-demo.mjs --live`，程序在**同一个初版子板临时副本**中交换 J2 的两个网络，再恢复原接法。主板和线序保持不变。实机三次读回的冲突数为 **0 → 2 → 0**。已保存四份原生网表、图页和三次逐线结果。没有 EDA 时可用 `node tools/verify-revision.mjs` 核对存档。[实录与复现步骤](docs/revision.md)

#### 从工程实时读取

安装并打开嘉立创 EDA 专业版，先保存原理图。已在 Windows 的专业版 4.1.140.8cc86230 上实测。使用 `--live` 时，每次都通过 CLI 打开独立的离线副本，检查图页和会话，取得原生网表，再核对源文件摘要。不会切换客户端的全局模式。首次运行和路径设置见[工程接入](docs/eda.md)。

```sh
lceda-pro doctor
node bin/boardwire.mjs demo A03 --live --out out/live-A03
node tools/verify.mjs --live
```

#### 检查自己的线束

先用 `inspect` 确认位号与针脚，再用 `init` 生成配置。默认不假定同号直连，未声明的角色保持未知。以下示例可用仓库文件直接运行。更换工程时按[配置教程](docs/configuration.md)核实角色、供电域和观察面。

```sh
node bin/boardwire.mjs inspect examples/netlists/host.enet --ref J1
node bin/boardwire.mjs check --left examples/netlists/host.enet --right examples/netlists/sensor-b.enet --config examples/config/straight.json --out out/my-check
```

### 八项验收

| 编号 | 改变的输入 | 应见结果 | 退出码 |
| --- | --- | --- | --- |
| A01 | 初版子板，同号直连 | 4 条通过 | 0 |
| A02 | 只交换线束 1、4 的右端 | 2 处电源与地错接 | 1 |
| A03 | 只对调子板收发网络 | TX 接 TX、RX 接 RX | 1 |
| A04 | 重新保存恢复后的子板 | 重新读取，4 条通过 | 0 |
| A05 | 只去掉第 3 线 | 3 条实际连线，2 个必接端点漏接 | 1 |
| A06 | 只去掉 SENSOR_RX 角色 | 第 2 线待确认 | 3 |
| A07 | 指定位号 J9，另测损坏输入 | 检查失败，旧结论不复用 | 2 |
| A08 | 保持改版子板，仅交叉 2、3 | 4 条通过 | 0 |

```sh
node tools/verify.mjs
node tools/verify-evidence.mjs
node tools/verify-revision.mjs
node tools/verify-ai.mjs
node tools/build-workbench.mjs --check
node --test "tests/*.test.mjs"
```

[立项目标](docs/goals.md) · [两轮实测与耗时](docs/acceptance.md) · [右板导出失败与恢复](docs/acceptance.md#右板导出失败与恢复) · [原生网表与规则](docs/netlist.md) · [数据接口](docs/interface.md) · [独立核查](docs/qa-review.md)

### 可选的模型解读

[OpenAI 宿主原答](docs/ai-real.md) · [三家桌面模型首轮偏差](docs/ai-desktop.md) · [同题引导复测与命令](docs/ai-guided.md)。桌面豆包共 24 条，Codex 开发宿主另有 8 条。可运行 `node tools/verify-desktop.mjs` 和 `node tools/verify-desktop.mjs --guided` 离线复核两轮归档。

```sh
node bin/boardwire.mjs explain --report out/A03 --out out/ai/A03
```

这条命令只生成本地脱敏提示和预览记录。可选 `--prompt guided` 追加复核要求，请另选输出目录。可以交给 Agent 宿主，或经用户明确选择后使用 API。OpenAI、DeepSeek、通义千问、智谱、文心各有可选适配器。对五条请求路径使用了模拟响应测试，实际模型验证另行记录。模型文字与判定分开保存。[操作与隐私说明](docs/ai.md)

### 能检查到哪里

- 适用于两个独立工程、每端一个连接器、一对一线束。工程模式当前要求每份工程一块板、一个原理图、一张图页。离线模式读取 JLCEDA 原生 2.0.0 网表。
- 角色覆盖供电输出、供电输入、地、TX、RX 和未知。角色和线序由使用者依据设计声明。工具不会根据网名猜出电压、方向或实物导通关系。
- 同一连通组内出现几个不同的发送网络或供电输出网络时，已配对的相关连线会转为待确认。只覆盖已声明的端口和线束，不推断板内驱动电路。
- 多路 UART 只按声明检查收发方向与多路驱动。请另行核实串口通道是否对应、逻辑电平是否兼容、回流路径是否合理。
- 示例是专为接口复核绘制的原理图。结果不能替代电气设计验证、额定值核查、实物测量或上电前检查。
- 完整报告、配置和网表可能包含设计信息。请在公开前检查文件内容。首次 16 个提交使用项目署名 BoardWire，随后用仓库所有者的 GitHub 公开用户名及隐私邮箱提交，保留原始开发顺序。

## 许可

BoardWire 原创代码和配套说明按 [MIT](LICENSE) 发布。示例工程保留专业版生成的元件库标识与原有器件资料。第三方器件数据、产品名称和商标的权利归各自权利人所有。
