# 库存线束还能用吗？三例离线复现

装配工程师在试产前核对备料清单。主控板不变，通信板和环境板都从 A 版换成 B 版。插座针数没变，仓库里的两条同号直连线束还能照旧领用吗？

## 一条命令核对三例

在 GitHub 仓库点 **Code → Download ZIP** 并完整解压，或克隆仓库。进入含 `package.json`、`bin`、`tools` 和 `evidence` 的源码根目录。网页离线包 `BoardWire-2.0.0.zip` 不含命令行程序。

安装 [Node.js](https://nodejs.org/) 22.13 或更高版本，打开终端运行以下命令。无需安装 npm 依赖、启动 EDA 或填写模型密钥。

```sh
node --version
node tools/verify-judge-cases.mjs
```

[验收脚本](../tools/verify-judge-cases.mjs)分别调用下方三例，读取[嘉立创 EDA 导出的五份网表](../evidence/fleet/eda/)，核对退出码、线号、针脚及改线结果。看到 **3/3 案例符合预期** 且脚本退出 `0` 即通过。若提示「验收失败」，按案例名复查。

## 逐例运行

三条命令相互独立，可重复运行。执行后立即用 PowerShell 的 `$LASTEXITCODE`、命令提示符的 `echo %ERRORLEVEL%` 或 Bash 的 `echo $?` 查看退出码。不要用 `&&` 串联，第二例检出错接会返回 `1`。

### 1 · 核对库存接法

```sh
node bin/boardwire.mjs fleet demo initial
```

主控 [hub.enet](../evidence/fleet/eda/hub.enet) 搭配 A 版[通信板](../evidence/fleet/eda/radio.enet)和[环境板](../evidence/fleet/eda/sensor.enet)。H1 从 J1 接 J3，共 6 线。H2 从 J2 接 J4，共 4 线。

预期退出 `0`，当前线序 **10 条匹配**，当前版显示 `ALREADY_PASS`。末行的 `NO_COMMON_MATCH` 指四种版次组合没有通用线序，A 版的结果仍然有效。

### 2 · 只换外设，复核哪里需要改线

```sh
node bin/boardwire.mjs fleet demo change
```

换成 B 版[通信板](../evidence/fleet/eda/radio-b.enet)和[环境板](../evidence/fleet/eda/sensor-b.enet)，保留主控和直连线束。预期退出 `1`，当前线序 **4 处冲突**，其余 6 线匹配。

| 线束与线号 | 库存接法 | 终端判定 | 固定主控端后的候选右针 |
| --- | --- | --- | --- |
| H1 第 2 线 | J1.2 → J3.2 | `TX_TX` 发送接发送 | J3.3 |
| H1 第 3 线 | J1.3 → J3.3 | `RX_RX` 接收接接收 | J3.2 |
| H2 第 2 线 | J2.2 → J4.2 | `I2C_LINE_MISMATCH` 时钟接数据 | J4.3 |
| H2 第 3 线 | J2.3 → J4.3 | `I2C_LINE_MISMATCH` 数据接时钟 | J4.2 |

`MINIMUM` 给出最少改 4 个右端的方案。用它复检，两块 B 版外设的 10 线都匹配，换回两块 A 版则又错 4 线。**备料时应按版次区分线束。** [沿原理图核对换位](field-guide.md)

### 3 · 角色声明缺失时，会不会误判通过？

```sh
node bin/boardwire.mjs fleet demo unknown
```

本例沿用例 1 的 A 版网表，[示例配置](../src/fleet/examples.mjs)已将三个针脚的角色设为未知。预期退出 `3`，**3 条待确认**，另 7 条匹配。终端应在 H1 第 2 线的 J1.2、H1 第 3 线的 J3.3 和 H2 第 2 线的 J4.2 提示 `ROLE_UNKNOWN`，暂停改线规划。

## 保留原始报告并复检候选

如需逐线查证，分别执行以下两行。第一行写入新目录并退出 `1`，第二行检查改线副本，预期退出 `0` 且当前线序 **10 条匹配**。重跑时请将两行中的 `out/review-change` 一并换成未使用的目录名。

```sh
node bin/boardwire.mjs fleet demo change --out out/review-change
node bin/boardwire.mjs fleet check out/review-change/candidate.json --alternatives out/review-change/alternatives.json
```

打开该目录的 `sheet.html` 看复核单，或在 `audit.json` 查看 `report.summary` 和 `matrix` 中各组合的改线前后结果。若单例退出 `2`，请先排查文件、参数或输出目录，勿沿用旧报告。以上结果只覆盖归档网表、已声明的角色与纸面线序，未做实物测量。
