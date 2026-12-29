# 在同一张图里改版，再恢复

**同一份直连线序，冲突数 0 → 2 → 0。** 演示从初版子板开始，在一个嘉立创 EDA 专业版离线会话中修改临时副本。每次都等写入落盘和画布更新，再读一次原生网表。改版和恢复过程不读取预存的改版工程。

## 看本次实录

本轮运行版本为 [4f605d6](https://github.com/hhyy-yy/boardwire/tree/4f605d6d7241c954435a3bd4d5bf63b972567537)。在 Windows、Node.js v26.13.1 和嘉立创 EDA 专业版 4.1.140.8cc86230 下运行。2026 年 12 月 29 日北京时间 11:02:00 至 11:03:21，程序记录的总时长约 81 秒。

主控板 J1 始终为 `+3V3 · MCU_TX · MCU_RX · GND`。[主板图页](../evidence/revision/host.png) · [主板网表](../evidence/revision/host.enet) · [直连配置](../examples/config/straight.json)

| 子板副本 | J2.2 | J2.3 | 本次实读与检查 |
| --- | --- | --- | --- |
| 初版 | SENSOR_RX | SENSOR_TX | 4 条通过　[图](../evidence/revision/initial.png) · [网表](../evidence/revision/initial.enet) · [报告](../evidence/revision/initial/report.json) |
| 交换两根信号线的网络 | SENSOR_TX | SENSOR_RX | 2 条冲突　[图](../evidence/revision/swapped.png) · [网表](../evidence/revision/swapped.enet) · [报告](../evidence/revision/swapped/report.json) |
| 恢复原网络 | SENSOR_RX | SENSOR_TX | 4 条通过　[图](../evidence/revision/restored.png) · [网表](../evidence/revision/restored.enet) · [报告](../evidence/revision/restored/report.json) |

子板 J22 是参照接口，三次均为 `VCC · SENSOR_RX · SENSOR_TX · GND`。本次换版只有 J2 的 2、3 针网络发生了变化。重建导线会生成新的图元标识，恢复时以实际引脚网络和检查结果为准。

[阶段记录](../evidence/revision/replay.json)保留原件前后校验值、图页摘要、两次写入的图元标识、落盘等待、网表和图像摘要、复检运行编号。[命令输出](../evidence/revision/console.json)按进程输出行记录相对秒数。

## 自己跑一次

先准备[专业版 CLI](eda.md)，在仓库根目录运行以下命令。

```sh
node tools/revision-demo.mjs --live
```

- 只接受内置的主板和初版子板，启动前核对两份工程的完整摘要。脚本不接受外部工程路径。
- [演示脚本](../tools/revision-demo.mjs)在副本中用 [Source API](../tools/revision-actions.mjs) 删除 J2 上两段导线，按相同几何形状重建并交换网名。恢复时删除刚刚创建的导线，再按原网名重建。两次写入均检查落盘状态、活动图页和文档一致性。
- 主板读取一次，子板在同一会话读取三次。确认会话回收、源工程摘要不变后，才把四份网表、四张图、三组报告与阶段记录保存到独立的 `out/revision-随机编号/` 目录。
- 每一阶段的 HTML 与 JSON 使用本次取回的网表重新执行检查，所以这些报告的 `source.mode` 是 `offline`。若要直接检查两份工程并在报告中看到 `live` 和双侧会话信息，运行 `node bin/boardwire.mjs demo A03 --live --out out/live-A03`。该命令只读两个工程副本，发现方向冲突时返回 1。

## 没装 EDA 时怎样核对

```sh
node tools/verify-revision.mjs
node bin/boardwire.mjs check --left evidence/revision/host.enet --right evidence/revision/swapped.enet --config examples/config/straight.json --out out/replay-swapped
```

第一条命令按 `replay.json` 复核工程、网表、图像和报告，再计算三次判定。`console.json` 供查阅进程输出。新实测的结果保存在各自的 `out/` 目录，随仓库提交的归档保持不变。第二条复现改版错接，预期返回 1。还可以在工作台导入同一对网表和配置。归档能核对结果与输入的对应关系。要现场验证换版写入和回收过程，请运行上面的实机演示。
