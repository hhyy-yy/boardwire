# 板间对线｜子板换版后，旧线束还能用吗？

[![板间对线视频封面，四条直连线中，两条信号方向冲突](images/video-cover.png)](https://raw.githubusercontent.com/hhyy-yy/boardwire/main/docs/BoardWire-demo.mp4)

**[打开或下载演示视频](https://raw.githubusercontent.com/hhyy-yy/boardwire/main/docs/BoardWire-demo.mp4)**　[中文字幕原文](BoardWire.zh-CN.srt)　[下载工作台](https://github.com/hhyy-yy/boardwire/raw/refs/heads/main/BoardWire.html)

时长 1 分 54.88 秒，1920 × 1080，H.264 MP4，9.27 MiB。中文字幕已嵌入画面，视频无音轨。若浏览器开始下载，请用本地播放器打开 MP4。另附的 SRT 文件可供检索字幕。

## 视频简介

#嘉立创EDA AI生态热身赛

主控板没变，子板的收发脚换了位置。原来的四芯直连线还能用吗？板间对线通过嘉立创 EDA 专业版 CLI 读取两份工程，沿每一根线核对实际网络、针号和已声明的角色。在同一份子板副本里换版再恢复，冲突数从 0 变成 2，随后回到 0。保留改版子板，还能在离线工作台试算交叉线序。视频也演示了电源与地错接、漏线、角色不明、位号不存在和 AI 辅助解读。纸面检查仍需配合实物核对。

项目地址　[github.com/hhyy-yy/boardwire](https://github.com/hhyy-yy/boardwire)

## 逐段复现

| 起点 | 画面 | 自己操作 |
| --- | --- | --- |
| 00:00 | 四芯直连线与两张原理图 | [查看 J1、J2 的端点](revision.md) |
| 00:08 | 同一份临时子板连续改版、恢复，再直接读取两份已保存工程 | `node tools/revision-demo.mjs --live` 和 `node bin/boardwire.mjs demo A03 --live --out out/inspect-A03` |
| 00:29 | 逐针查明 TX 接 TX、RX 接 RX，查看原件校验值 | 打开 `out/inspect-A03/report.html`，点击 2、3 号线及「输入与版本」 |
| 00:40 | 从初版切到改版，试算、交换、重置与复检 | [工作台图文步骤](workbench.md) |
| 01:07 | 电源错接、漏接、角色未知和位号错误 | 在工作台依次选择 A02、A05、A06、A07 |
| 01:24 | 导入本次导出的网表，保存检查结果，对照脱敏提示和宿主答复 | 导入 [host.enet](../evidence/revision/host.enet)、[swapped.enet](../evidence/revision/swapped.enet) 和 [straight.json](../examples/config/straight.json)，再回到 A03 查看[历史解读](ai-real.md) |
| 01:46 | 八项验收的结果和使用边界 | [验收表及原始结果](acceptance.md) |

## 画面与证据

视频使用 [4f605d6](https://github.com/hhyy-yy/boardwire/tree/4f605d6d7241c954435a3bd4d5bf63b972567537) 运行。命令行部分按本机进程输出的先后顺序排版，缩短等待时间。换版图页和网表均由专业版实机导出。[逐行输出时间](../evidence/revision/console.json)与[阶段记录](../evidence/revision/replay.json)可供对照。第二个命令发现两条错接，预期退出码为 1。

后半段在本机浏览器中自动操作此次生成的 HTML 报告及工作台，采集画面后加入鼠标提示和字幕。导入时使用换版实录的网表，导出后核对了判定和右板网表摘要。AI 一节展示本地生成的提示和此前归档的 OpenAI 宿主答复，录制时没有调用模型。
