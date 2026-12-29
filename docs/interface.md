# BoardWire 1.0 · 本地接口

Node.js 22.13+，ESM，内置模块。程序、配置和报告均采用 UTF-8。配置文件夹是相对路径基准，工程文件和网表独立于线束规则。示例里 pin 与线号用非空字符串，大小写敏感。

```json
{
  "schema": 1,
  "title": "主控板与传感器板",
  "left": {"name":"主控板","ref":"J1","required":["1","2","3","4"],"roles":{"+3V3":{"role":"power-out","domain":"V33"},"GND":{"role":"ground"},"MCU_TX":{"role":"tx"},"MCU_RX":{"role":"rx"}}},
  "right": {"name":"传感器板","ref":"J2","required":["1","2","3","4"],"roles":{"VCC":{"role":"power-in","domain":"V33"},"GND":{"role":"ground"},"SENSOR_TX":{"role":"tx"},"SENSOR_RX":{"role":"rx"}}},
  "wires":[{"id":"1","left":"1","right":"1"},{"id":"2","left":"2","right":"2"},{"id":"3","left":"3","right":"3"},{"id":"4","left":"4","right":"4"}]
}
```

- src/enet.mjs 导出 parseJsonStrict(text) 拒绝重复键，另导出 parseEnet(text, ref) 返回 {version, ref, pins: [{pin,net}]}，net 为空或空串表示未连接。
- src/engine.mjs 导出 validateConfig(config) 成功返回 config，出错抛异常。check(config, leftText, rightText) 直接接受配置对象和两份原生 .enet UTF-8 字符串，内部校验。异常是 Error 携带 code（稳定字符串）、message（中文），可选 side（left、right 或 config）。 
- check 成功返回如下报告。除列出的字段，可增加细节。未配置角色为 unknown，domain 未知用 null。端点 pin、ref、net、board、role、domain 含义固定。pins 含该连接器所有引脚。missing 是未接必接端点数组，每项包含 side 及完整端点字段。未接必接必须使整体 conflict，不能合并或臆造线。count 仅统计实际线，缺失按端点另列。总体优先级 conflict > review > pass。无任何有效线不可通过。

```js
{
  status:"pass", // pass | conflict | review
  title:"主控板与传感器板",
  counts:{pass:4,conflict:0,review:0,missing:0,total:4},
  left:{name:"主控板",ref:"J1",pins:[{board:"主控板",ref:"J1",pin:"1",net:"+3V3",role:"power-out",domain:"V33",required:true}]},
  right:{name:"传感器板",ref:"J2",pins:[/* 相同结构 */]},
  wires:[{id:"1",left:{/* 完整端点字段 */},right:{/* 完整端点字段 */},status:"pass",code:"POWER_MATCH",reason:"中文事实和依据",suggestion:"中文建议"}],
  missing:[/* {side:"left",board,...} */]
}
```

- 主程序追加 schema:1, version:"1.0.0", runId, createdAt（ISO）, source:{mode:"live"|"offline",configHash:"sha256",left:{file:"basename",sha256:"网表哈希",version:"2.0.0",eda:{...}},right:{...}}。eda 仅 live 时可选，见下方。失败报告为 {schema,version,runId,createdAt,title,status:"error",error:{code,message,side?},source}，source 及其成员可能缺失。失败绝不带旧数据。
- src/report.mjs 导出 renderReport(report) 返回自包含 HTML 字符串。检查报告只读，模型解读独立留存。 
- src/eda.mjs 导出 async exportProject(projectPath,{cliPath?,side?}={})，projectPath 为 .eprj3 清单文件绝对路径。返回 {text: "原始 .enet 字符串", meta:{clientVersion,mode,projectHashBefore,projectHashAfter,board,schematic,page,closed:true,...}}，不用在元数据包含个人信息与本机绝对路径。错误同上。生成临时副本，双工程串行处理。 
- src/explain.mjs 导出 buildPreview(report) 返回脱敏提示字符串，另外 runExplain(argv) 支持 explain 命令之后的参数数组，异步返回数字退出码。支持从目录或明确报告 JSON 文件读取，绝不写入或覆盖核心结论，导出提示、单独记录手工解读和可选厂商 API。 
- node bin/boardwire.mjs check --config FILE --left FILE --right FILE --out DIR [--cli FILE]，左右同为 .enet 或同为 .eprj3。node bin/boardwire.mjs demo A01 --out DIR [--live]。结果 DIR/report.json 与 DIR/report.html。正常通过退出 0，冲突或漏接 1，输入或导出失败 2，仅待确认 3。
- node --test tests/*.test.mjs。正式代码目录 src/，默认输出 out/。
