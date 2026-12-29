# 从两份嘉立创 EDA 工程检查线束

先保存原理图。程序读取的是磁盘上的工程文件，编辑器里还没保存的改动不会进入这次检查。每块板使用一个独立的文件夹化工程，包含唯一的 `.eprj3` 清单、一个板、一个原理图和一张图页。指向清单文件，保留旁边的 `sch`、`pcb`、`panel` 文档目录。若板或图页不唯一，程序会停止并标明失败侧。

## 首次运行

实测环境为 Windows、国内版嘉立创 EDA 专业版 4.1.140.8cc86230 与 Node.js 26。运行脚本需 Node.js 22.13 或以上。使用桌面版 CLI 的 `open --mode offline`、`mode query --session` 和文档一致性接口。无需安装扩展，无需登录模型平台。

在仓库根目录执行下列命令。若 `lceda-pro` 不在 PATH，在 `check` 命令后加 `--cli "专业版可执行文件的完整路径"`。Windows 终端若没有显示专业版的输出，可在专业版命令后加 `| Out-String`。

```sh
lceda-pro --help
lceda-pro open --help
lceda-pro doctor
lceda-pro mode query
node bin/boardwire.mjs demo A01 --live --out out/live-A01
node bin/boardwire.mjs demo A03 --live --out out/live-A03
node bin/boardwire.mjs demo A08 --live --out out/live-A08
```

A01 应为四线通过。A03 的两处串口方向冲突会使命令返回退出码 1。保持改版工程、只换线束，再运行 A08 应恢复四线通过。若仅复核随仓库保存的网表，去掉 `--live`。请在报告中核对 `source.mode` 分别为 `live` 和 `offline`。其中 `live` 表示本次实际调用了专业版，专业版的临时编辑会话本身仍处于全离线模式。

替换成自己的工程时，先按 [接口约定](interface.md) 描述连接器、必接项、角色和线序。将结果放在两个工程目录外。

```sh
node bin/boardwire.mjs check --config "线束.json" --left "主板/主板.eprj3" --right "子板/子板.eprj3" --out "out/本次检查"
```

## 本次数据从哪里来

1. [副本模块](../src/eda/snapshot.mjs) 对清单和三个文档目录内的常规文件计算摘要。排除同级的其他文件，如版本库和历史报告。遇到文档目录中的链接或非普通文件会停止。系统临时目录不能设在原工程内。
2. 在系统临时目录中创建唯一的 `boardwire-` 文件夹。按原有文档层级复制到独立工程，核对副本与源文件摘要。对副本的 `.esch2` 运行 `format validate`，找到唯一的有效 `SCH_PAGE`。打开后再次比对图页 UUID，避免误用编辑器补建的默认图页。全程不对原工程执行保存或改写。
3. [会话模块](../src/eda/session.mjs) 记录启动前的会话。启动 `open --headless --mode offline` 后核对会话 ID、来源、路径、后台标志、版本与该会话的模式。首次启动时 `doctor` 可能显示尚未连接，打开副本后必须连接成功且版本匹配。程序不会切换用户的全局模式。
4. [只读编辑器调用](../src/eda/schematic.mjs) 等待 `waitForReady`，核对板、原理图和图页的归属关系。若刚启动的编辑器暂时还没有加载项目，会在限时内重查就绪状态，明确加载失败时立即停止。调用 `openDocument`、`activateDocument`、`waitForDocumentReady`，再等待 `waitForAllDocsConsistent`。读取前后核对活动标签页、图页和工程，调用 `sch_ManufactureData.getNetlistFile('BoardWire', 'JLCEDA')` 取得原生网表。没有向源文档写入的步骤。
5. 检查网表版本、工程标识与器件集合后，交给[网表解析器](netlist.md)核对位号和针脚。清理时复查会话身份，仅对本次专属后台会话调用 `session close --session … --destroy`，随后核实会话已结束。清除副本，复算源工程摘要。错误、空导出、会话异常或原件变化都会令本次结果无效。

## 如何复核

打开输出目录的 `report.json`。查看 `source.left.eda` 与 `source.right.eda` 中的专业版版本、板名、原理图、页名、文档文件数和 `closed`。两端各自的 `projectHashBefore` 与 `projectHashAfter` 应相等。

摘要规则为 SHA-256。以工程文件夹为根，使用正斜线表示相对文件名，按 JavaScript 默认字符串顺序排序。每个文件计算原始字节的十六进制小写 SHA-256，再将 `JSON.stringify([相对文件名, 文件摘要])` 和一个 LF 顺序送入整体 SHA-256，按 UTF-8 编码。空目录和时间戳不参与。临时工程可能分配新的 `projectId`，跨次比较应核对原工程摘要、线序以及导出的实际位号和逐针网络。

## 遇到问题

| 提示 | 处理 |
| --- | --- |
| 找不到客户端、版本不一致 | 核对专业版安装位置和运行中的版本。保存编辑后重启相同版本的专业版，再执行命令。 |
| 工程没有唯一图页、板与原理图不对应 | 检查清单旁的文档目录，确认原理图已归属到目标板。当前版本不会替用户猜测应选哪个板。 |
| 图页格式验证失败 | 对原图页执行 `lceda-pro format validate --file "图页路径.esch2"`，核对 `summary` 中的错误和具体字段。 |
| 说明文字缺少删除线样式 | 4.1.140 生成的说明文字偶有此问题。仅当所有错误均为 `SCH_PAGE` 下 `TEXT` 缺少 `strikeout`，且错误条目完整可核对时才允许继续，并在 `eda.warnings` 记录提示。 |
| 文档未稳定、导出为空、网表版本不符 | 先用专业版检查单页原理图能否正常导出原生 2.0.0 网表，再重新执行检查。 |
| 会话未结束、临时副本未清理 | 用 `lceda-pro session list` 核对路径与状态。`closed` 记录可能仍在列表。未核对来源的会话请勿关闭。 |
| 原件变化 | 检查期间暂停保存或同步该工程，等待修改写完后重试。 |

按 Ctrl+C 会在当前客户端命令结束后停止继续读取，回收已识别的临时会话并放弃结果。直接结束进程、系统断电或专业版崩溃时无法保证完成清理。单次 CLI 返回数据上限为 64 MiB。详细的原生网表、位号和网络名可能含有设计信息，公开前请先核对内容。

仅测试副本和会话分支，可执行 `node --test "tests/eda*.test.mjs"`。这组测试用模拟会话覆盖失败和中断场景。验证与真实客户端的联动请运行上面的 `--live` 示例。
