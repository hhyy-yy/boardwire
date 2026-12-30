# 多板线束检查

同一块转接板的两座连接器可能接在同一个网络上。分别看两根线时，两路 TX 都接了 RX。把线束放在一起核对，才会发现两个发送网通过转接板相连。多板检查会把这两条线一起列为待确认。

## 跑一次三板示例

在仓库根目录运行 `node` 进入交互环境，粘贴以下代码。也可将这段代码保存在仓库根目录的 `.mjs` 文件中运行。

```js
const { checkFleet } = await import('./src/fleet/engine.mjs');
const pin = (net, role) => ({ pin: '1', net, role, domain: '3V3', bus: 'debug' });
const fleet = {
  schema: 2, title: '三板串口核对',
  boards: [
    { id: 'A', name: '主板', connectors: [
      { ref: 'J1', pins: [pin('TX', 'tx')] }
    ] },
    { id: 'B', name: '转接板', connectors: [
      { ref: 'J1', pins: [pin('RX', 'rx')] },
      { ref: 'J2', pins: [pin('RX', 'rx')] }
    ] },
    { id: 'C', name: '调试板', connectors: [
      { ref: 'J1', pins: [pin('TX', 'tx')] }
    ] }
  ],
  harnesses: [
    { id: 'AB', name: '主板线', left: { board: 'A', ref: 'J1' }, right: { board: 'B', ref: 'J1' },
      wires: [{ id: '1', left: '1', right: '1', locked: true }] },
    { id: 'CB', name: '调试线', left: { board: 'C', ref: 'J1' }, right: { board: 'B', ref: 'J2' },
      wires: [{ id: '1', left: '1', right: '1' }] }
  ]
};
const result = checkFleet(fleet);
console.table(result.wires.map(({ harness, id, status, code, pairCode }) =>
  ({ harness, id, status, code, pairCode })));
```

两条线的 `pairCode` 都是 `UART_MATCH`。整组有 A 和 C 两个独立发送网络，所以两行最终都是 `review`、`UART_MULTI_DRIVER`。线号只需在线束内唯一，AB 和 CB 可各有一条线 1。

## 怎样填写

- `schema` 为数字 2。每块板有唯一的 `id`、显示名 `name`、非空的 `connectors`。每座连接器的 `ref` 在本板内唯一，`pins` 不可为空。板名允许相同。网名只在本板内生效。
- 每针必填 `pin`、`net`、`role`。同座针号唯一，`"01"` 和 `"1"` 分开处理。未接网时 `net` 填 `null`，多个空网针不会合并。已连线的空网针即使填写角色，仍优先报 `NO_NET`。不清楚角色时用 `unknown`。
- 同板同名非空网络在所有座上的 `role`、`domain`、`bus` 必须完全一致，包括是否省略。每个物理针的 `required` 独立，省略视为 `true`。不要求接线的针请显式标记 `false`。同一网络的另一针已接线，不能替代这个必接针。
- 线束有唯一的 `id`、显示名 `name` 和两个连接器，支持单板跨座。两端都要写明 `board` 和 `ref`。每根线给出 `id`、左右针号，可用 `locked: true` 固定当前线序，省略视为 `false`。锁定不会豁免检查。不同线束可以共用一座，各条线不能重复占用同一物理针。
- 标识均为区分大小写的非空字符串，不能带首尾空格、控制字符或不可见格式符。单个标识或名称最长 256 个 UTF-16 码元。每板最多 64 座，每座最多 512 针，全组最多 8192 针。每条线束最多 128 条线，全组最多 1024 条线。用 `src/enet.mjs` 的 `parseJsonStrict` 读取配置文本可在解析时拒绝重复键。

## 如何判断

1. 先检查空网与未知角色，再检查角色搭配。明确错接为冲突。角色未知保留待确认，不从针号、网名猜功能。
2. 核对 `domain` 和 `bus`。两端均已声明但不同，分别报 `DOMAIN_MISMATCH`、`BUS_MISMATCH`。已知的冲突优先于另一字段缺失。可选字段未知时省略，不填空串或 `null`。
3. 电源和信号都要求名义电压域相同，缺少任一端为 `DOMAIN_UNKNOWN`。地线不强制声明域，两端都声明时按隔离域比较。`bus` 标识预期配对的功能组，如 `debug` 或 `fan`。两端都未填时不限制用途，只有一端填写时为 `BUS_UNKNOWN`。不同板的本地端口编号可以不同，请依据设计填写共同认可的功能组。
4. 多板配置的 `domain` 覆盖信号电压域。旧版双板配置的同名字段只针对电源，不能将旧版的信号判定直接搬到多板报告。

| 配对 | 逐线匹配码 | 复核重点 |
| --- | --- | --- |
| `power-out` 与 `power-in` | `POWER_MATCH` | 电源与地错接报 `POWER_GROUND`，同向电源报 `POWER_OUT_OUT` 或 `POWER_IN_IN` |
| `tx` 与 `rx` | `UART_MATCH` | 同向发送、接收报 `TX_TX`、`RX_RX` |
| `output` 与 `input` | `IO_MATCH` | 同向信号报 `OUTPUT_OUTPUT`、`INPUT_INPUT` |
| `sda` 与 `sda` 或 `scl` 与 `scl` | `I2C_MATCH` | 数据线与时钟线混接报 `I2C_LINE_MISMATCH` |
| `ground` 与 `ground` | `GROUND_MATCH` | 还需核对整组隔离域 |

### 跨线束复核

只把逐线可配的连线作为共网连接路径。节点用板 ID 和实际网名共同标识。单个输出网引出多针只算一个输出。不同的供电输出、UART 发送或通用输出接入同一组时，整组分别转为 `POWER_MULTI_SOURCE`、`UART_MULTI_DRIVER` 或 `IO_MULTI_DRIVER` 待确认。I²C 同类线不会仅因多端而报多源。地线通过未标注隔离域的中间网连接了两个不同的已声明隔离域时，整组报 `GROUP_DOMAIN_MISMATCH` 冲突。

直接冲突的线和待确认的线保留原判定，不作为推导其他连接的通路。若一条这样的线接到了已配对组，该组其余本可通过的线会提示 `SHARED_NET_CONFLICT` 或 `SHARED_NET_REVIEW` 待确认，`related` 给出一条关联线的线束、线号与原始代码。已能识别的多源或隔离域冲突优先。因全局检查改变的行在 `pairCode` 保留原逐线匹配码。

## 接口和结果

`src/fleet/engine.mjs` 提供同步纯函数，浏览器与 Node.js 使用相同规则。输入配置不会被改写。

| 接口 | 结果 |
| --- | --- |
| `ROLES` | 十个受支持角色的只读数组 |
| `validateFleet(fleet)` | 验证成功返回原配置，可验证空线序草稿。错误抛出含 `code` 和中文消息的 `Error` |
| `judgePair(left, right)` | 对两个已校验的针脚返回 `status`、`code`、`reason`、`suggestion`，只判断这一对 |
| `checkFleet(fleet)` | 重新验证全部端点并返回 `status`、`summary`、`wires`、`missing`，线束及线号按输入顺序展开 |

`summary.total` 等于 `pass`、`review`、`conflict` 三项之和。`summary.missing` 另计未接必接针数量。报告中的 `missing` 按板、座、针顺序列出这些端点，不猜测应补哪条线。出现已知冲突或未接必接针，总体为 `conflict`。其余只要有待确认，总体为 `review`。既无线又无必接针则拒绝检查，报 `EMPTY_CHECK`。

执行 `node --test "tests/fleet-engine*.test.mjs"` 可复核 100 种有向角色组合、512 种共网连接子集、输入错误和规模边界。

通过仅表示所列连接关系符合声明的配对规则。工具不测量电压、导通或绝缘，不推算驱动能力、时序、回流、总线上拉或器件地址，也无法证明可安全上电。
