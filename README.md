# 板间对线 · BoardWire

**子板改了两个针脚，仓库里的旧线束还能用吗？**

BoardWire 用嘉立创 EDA 专业版 CLI 从两份已保存的工程读取连接器的实际网络，按你提供的线序、必接针和信号角色逐线检查。每条结论都能追溯到位号、针号、网络和规则。可离线复跑，也可单独请模型解释报告。

#嘉立创EDA AI生态热身赛

**看演示**　[打开或下载视频 · 2 分钟](https://raw.githubusercontent.com/hhyy-yy/boardwire/main/docs/BoardWire-demo.mp4) · [分段操作和视频简介](docs/video.md) · [同一子板改版实录 · 0 → 2 → 0](docs/revision.md)

**直接试用**　[工作台与示例网表 · ZIP，274 KiB](https://raw.githubusercontent.com/hhyy-yy/boardwire/main/downloads/BoardWire-1.0.0.zip) · [完整项目 v1.0.0](https://github.com/hhyy-yy/boardwire/releases/tag/v1.0.0) · [图文操作说明](docs/workbench.md) · [实机验收记录](docs/acceptance.md)

**模型解读复测**　[离线对照页 · ZIP](https://raw.githubusercontent.com/hhyy-yy/boardwire/main/downloads/BoardWire-AI.zip) · [四份报告与两轮结果](docs/ai-guided.md)。解压后打开 `BoardWire-AI.html`，点「两轮对照」可查看同一案例的提示、原答与复核意见。

先解压工作台 ZIP，再双击 `BoardWire.html`。默认案例 A03 会标出两条方向冲突。点「子板换版对照」查看初版和改版之间的变化。再回到「编辑线束」，将 J1.2 的右端选成 J2.3，再点「应用并复检」。两条交叉线重新匹配。网页全程离线，可导入自己的网表，导出报告与配置。

![板间对线工作台中，第 2 线两端都是发送，第 3 线两端都是接收](docs/images/workbench.png)

## 先看一次真实改版

主控板 J1 不变。传感器板改版后，J2 的 2、3 脚网络换位。两块板仍用四针接口，原直连线的两条信号却已不匹配。

| 同一条直连线 | 主控板 | 子板初版 A01 | 子板改版 A03 | 复核结果 |
| --- | --- | --- | --- | --- |
| 1 | `J1.1 +3V3` | `J2.1 VCC` | `J2.1 VCC` | 已声明同一电源域，输出配输入 |
| 2 | `J1.2 MCU_TX` | `J2.2 SENSOR_RX` | `J2.2 SENSOR_TX` | 改版后 TX 接 TX |
| 3 | `J1.3 MCU_RX` | `J2.3 SENSOR_TX` | `J2.3 SENSOR_RX` | 改版后 RX 接 RX |
| 4 | `J1.4 GND` | `J2.4 GND` | `J2.4 GND` | 地配地 |

查看原理图导出图页　[主控板](docs/images/host.png) · [子板初版](docs/images/sensor-a.png) · [子板改版](docs/images/sensor-b.png) · [子板恢复](docs/images/sensor-restored.png) · [两版并排复核](docs/workbench.md#把两版子板放在一起看)

## 安装与复现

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

### 在同一张原理图里验证换版

运行 `node tools/revision-demo.mjs --live`，程序在**同一个初版子板临时副本**中交换 J2 的两个网络，再恢复原接法。主板和线序保持不变。实机三次读回的冲突数为 **0 → 2 → 0**。已保存四份原生网表、图页和三次逐线结果。没有 EDA 时可用 `node tools/verify-revision.mjs` 核对存档。[实录与复现步骤](docs/revision.md)

### 从工程实时读取

安装并打开嘉立创 EDA 专业版，先保存原理图。已在 Windows 的专业版 4.1.140.8cc86230 上实测。使用 `--live` 时，每次都通过 CLI 打开独立的离线副本，检查图页和会话，取得原生网表，再核对源文件摘要。不会切换客户端的全局模式。首次运行和路径设置见[工程接入](docs/eda.md)。

```sh
lceda-pro doctor
node bin/boardwire.mjs demo A03 --live --out out/live-A03
node tools/verify.mjs --live
```

### 检查自己的线束

先用 `inspect` 确认位号与针脚，再用 `init` 生成配置。默认不假定同号直连，未声明的角色保持未知。以下示例可用仓库文件直接运行。更换工程时按[配置教程](docs/configuration.md)核实角色、供电域和观察面。

```sh
node bin/boardwire.mjs inspect examples/netlists/host.enet --ref J1
node bin/boardwire.mjs check --left examples/netlists/host.enet --right examples/netlists/sensor-b.enet --config examples/config/straight.json --out out/my-check
```

## 八项验收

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

## 可选的模型解读

[OpenAI 宿主原答](docs/ai-real.md) · [三家桌面模型首轮偏差](docs/ai-desktop.md) · [同题引导复测与命令](docs/ai-guided.md)。桌面豆包共 24 条，Codex 开发宿主另有 8 条。可运行 `node tools/verify-desktop.mjs` 和 `node tools/verify-desktop.mjs --guided` 离线复核两轮归档。

```sh
node bin/boardwire.mjs explain --report out/A03 --out out/ai/A03
```

这条命令只生成本地脱敏提示和预览记录。可选 `--prompt guided` 追加复核要求，请另选输出目录。可以交给 Agent 宿主，或经用户明确选择后使用 API。OpenAI、DeepSeek、通义千问、智谱、文心各有可选适配器。对五条请求路径使用了模拟响应测试，实际模型验证另行记录。模型文字与判定分开保存。[操作与隐私说明](docs/ai.md)

## 能检查到哪里

- 适用于两个独立工程、每端一个连接器、一对一线束。工程模式当前要求每份工程一块板、一个原理图、一张图页。离线模式读取 JLCEDA 原生 2.0.0 网表。
- 角色覆盖供电输出、供电输入、地、TX、RX 和未知。角色和线序由使用者依据设计声明。工具不会根据网名猜出电压、方向或实物导通关系。
- 同一连通组内出现几个不同的发送网络或供电输出网络时，已配对的相关连线会转为待确认。只覆盖已声明的端口和线束，不推断板内驱动电路。
- 多路 UART 只按声明检查收发方向与多路驱动。请另行核实串口通道是否对应、逻辑电平是否兼容、回流路径是否合理。
- 示例是专为接口复核绘制的原理图。结果不能替代电气设计验证、额定值核查、实物测量或上电前检查。
- 完整报告、配置和网表可能包含设计信息。请在公开前检查文件内容。首次 16 个提交使用项目署名 BoardWire，随后用仓库所有者的 GitHub 公开用户名及隐私邮箱提交，保留原始开发顺序。

## 许可

BoardWire 原创代码和配套说明按 [MIT](LICENSE) 发布。示例工程保留专业版生成的元件库标识与原有器件资料。第三方器件数据、产品名称和商标的权利归各自权利人所有。
