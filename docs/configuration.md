# 用自己的网表检查一条线束

手里有主控板和传感器板各一份网表，还有一条旧线束。先在旧板上记录线序和角色，再用相同配置检查新板。这样能看清哪些变化来自板子，哪些来自线束。

下面的命令从仓库根目录执行，使用 Node.js 22.13 或更高版本。示例直接读取保存好的原生 `.enet`，不需要安装 EDA 或配置模型密钥。换成自己的文件时，用实际路径替换 `--left`、`--right` 的值，带空格的路径加双引号。若要直接读工程，两端都用已保存的 `.eprj3` 清单，详见[专业版接入](eda.md)。

## 1. 先找对连接器

```sh
node bin/boardwire.mjs inspect examples/netlists/host.enet
node bin/boardwire.mjs inspect examples/netlists/sensor-a.enet
```

主板会列出 J1 和 J11，子板会列出 J2 和 J22。四个位号都是四针，单看针数无法选对。请在原理图和接口图上确认实际连接器，并核对线束图采用的观察面和第 1 针位置。本例选 J1 和 J2。再查每个针号在网表中接到什么网络。

```sh
node bin/boardwire.mjs inspect examples/netlists/host.enet --ref J1
node bin/boardwire.mjs inspect examples/netlists/sensor-a.enet --ref J2
```

下表左右两列网名来自上述命令。**角色和电源域由使用者根据设计确认。** 本例的供电方向、串口收发方向及供电域已知，作为演示前提。

| 主板针号 | 主板网络 | 主板角色 | 子板针号 | 子板网络 | 子板角色 |
| --- | --- | --- | --- | --- | --- |
| J1.1 | `+3V3` | 输出 `power-out` | J2.1 | `VCC` | 输入 `power-in` |
| J1.2 | `MCU_TX` | 发送 `tx` | J2.2 | `SENSOR_RX` | 接收 `rx` |
| J1.3 | `MCU_RX` | 接收 `rx` | J2.3 | `SENSOR_TX` | 发送 `tx` |
| J1.4 | `GND` | 地 `ground` | J2.4 | `GND` | 地 `ground` |

同一板内遇到“位号重复”要先解决标注歧义。两块板可以各有一个 J1，工具会按左右两份网表分别查找。

## 2. 生成草稿

示例线束已知是同号直连，使用 `--same-pins`。对自己的线束还没确认接法时，**去掉该选项**，从空的 `wires` 开始填写。

```sh
node bin/boardwire.mjs init --left examples/netlists/host.enet --right examples/netlists/sensor-a.enet --left-ref J1 --right-ref J2 --same-pins --config out/learn/harness.json
node bin/boardwire.mjs check --left examples/netlists/host.enet --right examples/netlists/sensor-a.enet --config out/learn/harness.json --out out/learn/draft
```

第一条命令只创建新文件。已有同名文件时请继续编辑它，或另取新名称。第二条会得到 **4 条待确认，退出码 3**。这是草稿的正常状态。即使网络叫 GND 或 TX，初始角色也一律是 `unknown`。

## 3. 按图填写配置

使用 UTF-8 文本编辑器打开 `out/learn/harness.json`。完整的可运行填写结果见 [straight.json](../examples/config/straight.json)，可直接与草稿对照。保持 `schema` 为数字 1。

| 填写位置 | 填写依据 |
| --- | --- |
| `title`、两端的 `name` | 填写检查标题和板名，便于核对报告。左右关系按命令中的文件顺序固定。 |
| 两端的 `ref` | 填写已确认的连接器位号。更换连接器时重新执行 `inspect` 和 `init`，避免套用另一连接器的角色。 |
| 两端的 `required` | 分别列出必须接线的针号，例如 `["1","2","3","4"]`。初始包含所有针。确认可空置时再移除相应针号。 |
| 两端的 `roles` | 以该板实际网名作键。按这块板自己的方向标注，每块板单独填写。同板多针连到同一网络时共用一份标注。 |
| `wires` | 每根实际连线写一条记录。线号 `id` 唯一，`left` 和 `right` 分别填写连接器两侧的实际针号。 |

**方向怎么填？** 从本板送出的 UART 信号填 `tx`，本板接收的信号填 `rx`。供电一端填 `power-out`，受电一端填 `power-in`。例如左板 `+3V3` 的条目为 `{"role":"power-out","domain":"V33"}`，右板 `VCC` 为 `{"role":"power-in","domain":"V33"}`。`V33` 是本例中双方已确认允许配对的供电域标识，工具不会从标识推算电压。缺少任意一侧的域时，方向互补的电源线仍待确认。两个域明确不同则冲突。

**未知怎么办？** 保留 `{"role":"unknown"}` 或暂时省略该网名。查清电路图和接口定义后再补。可对照 [unknown.json](../examples/config/unknown.json)，其中只缺子板的 `SENSOR_RX`。在 `right.roles` 中补上 `"SENSOR_RX": {"role":"rx"}` 即可复检。不要凭名称猜测，也不要为了得到通过结果给不同电源随意填写同一个域。

**线序怎么写？** 例如 `{"id":"2","left":"2","right":"3"}` 表示第 2 线连接 J1.2 和 J2.3。针号和线号用字符串，`"02"` 与 `"2"` 不同。左针、右针各只能分配一次。若线束图缺少第 3 线，从 `wires` 移除这一行，保留设计要求的必接针。报告会按两个未接端点列出 J1.3 和 J2.3，实际连线数为 3。

## 4. 先复核初版，再只换一项输入

下面直接采用仓库里填好的配置。验证自己的草稿时，把配置路径改为刚才编辑的 `out/learn/harness.json`。

```sh
node bin/boardwire.mjs check --left examples/netlists/host.enet --right examples/netlists/sensor-a.enet --config examples/config/straight.json --out out/learn/original
node bin/boardwire.mjs check --left examples/netlists/host.enet --right examples/netlists/sensor-b.enet --config examples/config/straight.json --out out/learn/revised
node bin/boardwire.mjs check --left examples/netlists/host.enet --right examples/netlists/sensor-b.enet --config examples/config/cross.json --out out/learn/cross
```

| 结果目录 | 这次改变了什么 | 应看到的结果 |
| --- | --- | --- |
| `original` | 初版与直连线束 | 4 条通过，退出码 0。 |
| `revised` | 只更换右侧子板网表 | 2 条通过，J1.2 → J2.2 为 TX 接 TX，J1.3 → J2.3 为 RX 接 RX。退出码 1。 |
| `cross` | 两份网表不动，只换成 [cross.json](../examples/config/cross.json) | 右端第 2、3 针互换，4 条通过，退出码 0。 |

分别打开输出目录中的 `report.html` 查看每根线的依据。核对 `report.json` 的 `runId`、`source` 和 `status`。前两次的配置摘要应一致，后两次的左右网表摘要应分别一致。目录分开可保留对照证据。

**试算能说明什么？** 恰有两处冲突且没有待确认线或未接必接端点时，工具尝试在内存中互换这两条线的右端针号，重新读取同一批输入并核对全部线。只有全部通过才展示候选。第二次报告中的原冲突和退出码仍保留。若把同一条交叉线束用回初版，反而会产生两处串口冲突。采用任何候选前，都要核对实际板版本、端子方向和实物线序。

## 5. 遇到异常时

- **退出码 1**　检查已接线的冲突和单列的未接必接端点。若提示 `NO_NET`，线序用到了原理图中未接网的针。
- **退出码 2**　这次没有有效的配对结论。先看终端指出的故障侧和错误码。查不到位号或针号时重跑 `inspect`，重复用针时核对每一行 `wires`。改用新目录复检，避免把以前的通过报告当成本次结果。
- **退出码 3**　没有已知冲突或缺线，仍有待确认项。按报告补查角色或供电域。若冲突和待确认同时出现，退出码取 1。

详细错误表与规则见[网表与判定说明](netlist.md)。当前范围为两板、每侧一个目标连接器和点对点线束。分叉连接、接口容差、地隔离和信号完整性需要另外分析。即使退出码为 0，也仍需独立检查实物通断和上电条件。
