# 整机线束复检命令行

在仓库根目录使用 Node.js 22.13 或更新版本。多板配置使用 `schema: 2`。路径相对于当前工作目录。每次 `--out` 指向**尚不存在的新目录**，放在全部工程目录之外。省略它时，`init` 将草稿打印到终端，`check` 只显示摘要。

## 先看一组完整结果

```sh
node bin/boardwire.mjs fleet check examples/fleet/common/fleet.json --alternatives examples/fleet/common/alternatives.json --out out/common
```

[六针合成示例](../examples/fleet/common/README.md)的原线序有冲突，预期退出码为 1。打开 `out/common/sheet.html`，当前版最少改 2 个右端，但对照版仍有多驱动风险。再看 `common.html`，两版通用最少改 4 个右端，存在同分方案。两份单的核对编号应与 `audit.json` 的 `reference` 一致。[逐针看懂这道例题](common-explained.md)

## 导入自己的板卡

下面用随仓库提供的两份原生 2.0.0 网表演示，离线即可运行。替换成自己的文件时，先用 `inspect` 查出连接器位号，再把命令中的板号、位号、线束号改成实际值。

```sh
node bin/boardwire.mjs inspect examples/netlists/host.enet
node bin/boardwire.mjs inspect examples/netlists/sensor-a.enet --ref J2
node bin/boardwire.mjs fleet init --board A examples/netlists/host.enet J1 --board B examples/netlists/sensor-a.enet J2 --link H1 A J1 B J2 --out out/draft
```

- 每块板写一次 `--board 板号 文件 位号列表`。同板多座写成 `"J1,J2"`。每条线束可写一次 `--link 线束号 左板号 左位号 右板号 右位号`，只连接两座中针号完全相同的端子。实际线序不同时请按接线表编辑 `harnesses[].wires`。省略 `--link` 会留空线束列表。
- 直接用工程时，将文件换成已保存的 `.eprj3` 清单，保留完整工程目录。需要安装嘉立创 EDA 专业版，可追加 `--cli "专业版可执行文件完整路径"`。程序逐个读取临时副本。只用网表时省略 `--cli`。工程结构与会话要求见[工程读取说明](eda.md)。

```sh
node bin/boardwire.mjs fleet init --board A examples/projects/host/BoardWire-Host/BoardWire-Host.eprj3 J1 --board B examples/projects/sensor-a/BoardWire-Sensor/BoardWire-Sensor.eprj3 J2 --link H1 A J1 B J2 --out out/project-draft
```

## 确认草稿，再对照版本

保留草稿与 `sources.json`，把 `out/draft/fleet.json` 另存为 `out/confirmed.json`。所有针默认必接，角色均为 `unknown`。先核实实际针序，非必接针填 `"required": false`，不能移动的线填 `"locked": true`。按图纸给每针写入 `role`，同板同网的声明须一致。电源和信号需要 `domain`，可选的 `bus` 表示功能组。参见[配置规则](fleet-check.md)和[角色建议](roles.md)。

复现上面的网表示例时，按下表在对应的 `pins` 项填写。示例使用声明值，自己的设计须另行核定。

| 网络 | role | domain | bus |
| --- | --- | --- | --- |
| `+3V3`、`VCC` | 分别为 `power-out`、`power-in` | `3V3` | 省略 |
| `MCU_TX`、`SENSOR_TX` | `tx` | `3V3` | `UART` |
| `MCU_RX`、`SENSOR_RX` | `rx` | `3V3` | `UART` |
| 两板的 `GND` | `ground` | 省略 | 省略 |

```sh
node bin/boardwire.mjs fleet check out/confirmed.json --bind A examples/netlists/host.enet --bind B examples/netlists/sensor-a.enet --alt B examples/netlists/sensor-b.enet --out out/initial
node bin/boardwire.mjs fleet check out/confirmed.json --bind B examples/netlists/sensor-b.enet --alt B examples/netlists/sensor-a.enet --out out/revised
```

第一条以初版为当前版，四条线通过，退出 0。第二条以改版为当前版，两条方向冲突，退出 1。改版候选在初版会失配。两次都应提示 `NO_COMMON_MATCH`，不能共用同一套接法。

**换版后请按来源核对板卡。** 使用 `--bind`、`--alt` 或 `--alternatives` 时，终端把原有名称标为“原配置标题”。例如标题仍可写着“初版整机”，实际绑定的通信板已经换版。当前绑定和对照版会分行列出板号、文件名及 SHA-256 摘要前 12 位。对照板数组列出所含板号及 JSON 文件的摘要，工程列出导出网表的摘要。来源只显示文件名，控制字符会转义。同名文件可在 `audit.json` 的 `sources` 中核对完整摘要。终端标注不会改写配置标题、复核单或通断模板。

- `--bind 板号 文件` 从指定网表或工程更新当前板。未指定的板沿用配置快照。程序按同板网名继承角色、域及功能组，按连接器和针号保留必接标记。新网名需要重新确认，原针号消失时停止导入。
- `--alt 板号 文件` 提供对照版，或用 `--alternatives 文件.json` 读取完整对照板对象数组，两种方式只能选一种。每板一个对照，最多四板、16 种组合。

## 看懂退出码和留证文件

| 退出码 | `fleet check` 的含义 |
| --- | --- |
| 0 | 当前线序匹配。仍需单独核对其他版本 |
| 1 | 当前线序有冲突或漏接必接端点 |
| 2 | 输入、导出或写出失败，不能采用旧报告 |
| 3 | 没有已知冲突，仍有待确认项 |

`init` 返回 0 表示已生成草稿。带 `--measure` 时，退出码综合当前设计和通断记录，冲突优先于待确认。候选通过不会消除原线序的冲突。

| 文件或字段 | 核对方法 |
| --- | --- |
| `fleet.json`、`alternatives.json` | 对应本次实际使用的当前配置和对照板。没有对照时仅写当前配置 |
| `audit.json` | `version` 是软件版本，`sources` 记录来源文件与摘要，`report` 是当前原线序。请连同运行命令、原文件和板卡版本号保存 |
| `plan`、`matrix` | 当前版规划及它在各组合的复算结果。每行 `replaced` 列出使用对照版的板号，空数组表示全用当前版。比较 `before` 和 `after`，后者为空时没有候选 |
| `across`、`universal` | 通用规划及通用候选的逐组合复算。看各行 `after.status`，全部为 `pass` 才通过。无通用候选时读 `across.reason`。详见[最少改针规则](planner.md) |
| `candidate.json`、`common.json` | 分别对应已复核的当前版和通用候选。仅在相应规划为 `ready` 时生成，通用候选另有 `common.html` |
| `continuity.csv`、`candidate-continuity.csv`、`common-continuity.csv` | 对应原线序、当前版候选、通用候选。使用与所查 JSON 匹配的模板，只填写最后一列。传入已填写的 CSV 后另存 `measurement.json` |

**查板卡来源**时，初始化看 `sources.json`，复检看 `audit.json` 的 `sources`。网表或工程记录的 `bindings` 用 `board` 标明板号，`kind` 区分导入 `board`、当前版 `bind`、对照版 `alt`。导入记录还列出位号 `refs`。内置演示的 `example` 记录带 `design`，结合 `revisions` 可查本次使用的版次。同名文件按 `sha256` 和绑定关系区分，工程另查 `eda` 中的原件摘要与会话关闭记录。

例如核对已完成断电测量的改版候选，先把 `out/revised/candidate-continuity.csv` 另存为 `out/measured.csv`，按[通断记录说明](continuity.md)填写，再运行下方命令。空白实测值会保留待确认。纸面复核无法证明实物可安全上电。

```sh
node bin/boardwire.mjs fleet check out/revised/candidate.json --measure out/measured.csv --out out/verified
```
