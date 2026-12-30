"""Build the offline BoardWire AI review page, or compare it byte for byte.

Uses Python 3.10+ standard library only. To recompute the underlying electrical
checks and prompts, run tools/verify-ai.mjs and tools/verify-desktop.mjs
with Node.js (the latter both with and without --guided).
"""

import argparse
import base64
import hashlib
import json
import re
import sys
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from io import BytesIO
from pathlib import Path
from zipfile import ZIP_STORED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parents[1]
EVIDENCE = ROOT / "evidence"
REVIEWS = ROOT / "docs" / "ai-reviews.json"
OUTPUT = ROOT / "downloads" / "BoardWire-AI.html"
CASES = {
    "A01": ("初版同号直连", "四条线均匹配。只有线 1 的电源输入和输出声明了相同供电域。"),
    "A02": ("电源与地互换", "线 1 和线 4 都把电源与地相连。应保持断电，核对观察面、针序与线序。"),
    "A03": ("子板收发脚换位", "线 2 两端都发送，线 3 两端都接收。应核对子板版本和收发针序。"),
    "A06": ("子板针脚角色未知", "线 2 的 J2.2 未声明角色，应先查原图。信号线不填供电域。"),
}
MODELS = {
    "deepseek": "DeepSeek V4.1 Flash",
    "qwen": "Qwen 3.8 Flash",
    "glm": "GLM 5.3 Flash",
    "openai": "Codex GPT-6",
}
ROUNDS = ("desktop", "guided")
ROLES = {"power-out": "电源输出", "power-in": "电源输入", "tx": "TX 发送",
         "rx": "RX 接收", "ground": "地", "unknown": "角色未知"}
BEIJING = timezone(timedelta(hours=8))


class ArchiveError(ValueError):
    """An error with a known, repository-relative location."""


def ensure(test, context):
    if not test:
        if isinstance(context, Path):
            context = context.relative_to(ROOT).as_posix()
        raise ArchiveError(f"Invalid or missing release data in {context}")


def read(path):
    # Use only fixed public paths. Do not follow links into another directory.
    ensure(path.resolve() == path and path.is_file(), path)
    return path.read_bytes()


def parsed(path):
    def unique(pairs):
        fields = dict(pairs)
        ensure(len(fields) == len(pairs), path)
        return fields

    return json.loads(read(path).decode("utf-8"), object_pairs_hook=unique)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def clock(value):
    ensure(re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z", value), "UTC timestamp")
    parsed_time = datetime.fromisoformat(value.replace("Z", "+00:00"))
    return parsed_time.astimezone(BEIJING).strftime("%Y-%m-%d %H:%M:%S")


def facts(case, report):
    ensure(report["sample"] == case and report["source"]["mode"] == "offline" and
           report["generator"] == "boardwire" and report["schema"] == 1, case)
    wires = []
    for wire in report["wires"]:
        def endpoint(side):
            pin = wire[side]
            return {"pin": pin["pin"], "role": ROLES[pin["role"]]}

        wires.append(dict(id=wire["id"], left=endpoint("left"), right=endpoint("right"),
                          status=wire["status"], reason=wire["reason"]))
    pins = list("1234")
    ensure(len(wires) == 4 and not report["missing"] and
           [w["id"] for w in wires] == pins and [w["left"]["pin"] for w in wires] == pins and
           sorted(w["right"]["pin"] for w in wires) == pins, case)
    counts = {status: sum(w["status"] == status for w in wires)
              for status in ("pass", "conflict", "review")}
    ensure(sum(counts.values()) == len(wires), case)
    counts.update(total=len(wires), missing=0)
    status = "conflict" if counts["conflict"] else "review" if counts["review"] else "pass"
    ensure(counts == report["counts"] and status == report["status"], case)
    return dict(name=CASES[case][0], note=CASES[case][1], wires=wires,
                counts=counts, status=status)


def load_manifest(mode):
    path = EVIDENCE / mode / "runs.json"
    manifest = parsed(path)
    ensure(manifest["schema"] == 1 and isinstance(manifest["runs"], list), path)
    expected = {(p, c) for p in MODELS if p != "openai" for c in CASES}
    result = {}
    for row in manifest["runs"]:
        key = (row["provider"], row["caseId"])
        ensure(key in expected and key not in result, path)
        result[key] = row
    ensure(result.keys() == expected, path)
    return result


def load_reviews():
    reviews = parsed(REVIEWS)
    ensure(set(reviews) == set(ROUNDS), REVIEWS)
    for sources in reviews.values():
        ensure(sources.keys() == MODELS.keys(), REVIEWS)
        for comments in sources.values():
            ensure(comments.keys() == CASES.keys(), REVIEWS)
            ensure(all(isinstance(c, str) and c.strip() for c in comments.values()), REVIEWS)
    return reviews


def answer(mode, case, provider, preview, created_at, runs, review):
    host = provider == "openai"
    folder = EVIDENCE / ("ai" if host and mode == "desktop" else f"{mode}/{provider}") / case
    text_path, meta_path = folder / "reply.txt", folder / "explanation.json"
    source = read(text_path)
    reply, reply_sha = source.decode("utf-8"), digest(source)
    meta = parsed(meta_path)
    recorded_at = meta["recordedAt"]
    ensure(reply.strip() and len(source) <= 65536 and created_at <= recorded_at and
           meta == {**preview, "provider": provider, "model": MODELS[provider],
                    "via": "host" if host else "desktop", "recordedAt": recorded_at,
                    "elapsedMs": None, "state": "received", "text": reply,
                    "usage": None, "returnedModel": None}, meta_path)
    result = dict(text=reply, sha=reply_sha, at=clock(recorded_at), review=review,
                  file=text_path.relative_to(ROOT).as_posix())
    if not host:
        run = runs[provider, case]
        ensure(run["replySha256"] == reply_sha and run["model"] == meta["model"] and
               run["reasoning"] == "高" and
               created_at <= run["sentAt"] <= run["capturedAt"] <= recorded_at, text_path)
        usage = run["usageLabel"]
        ensure(re.fullmatch(r"免费|消耗 (?:0|[1-9][0-9]*)(?:\.[0-9]{1,2})?", usage), text_path)
        result.update(usage=usage, reasoning=run["reasoning"],
                      sent=clock(run["sentAt"]), captured=clock(run["capturedAt"]))
    return result


def usage_summary(records):
    labels = [r["usage"] for r in records if "usage" in r]
    numbers = [Decimal(v[3:]) for v in labels if v.startswith("消耗 ")]
    return dict(count=len(labels), total=f"{sum(numbers):.2f}" if numbers else "免费")


def archive():
    reviews = load_reviews()
    manifests = {mode: load_manifest(mode) for mode in ROUNDS}
    rounds = {mode: {"entries": {}} for mode in ROUNDS}
    cases = {}
    for case in CASES:
        base = EVIDENCE / "ai" / case
        report_path = base / "report.json"
        report = parsed(report_path)
        cases[case] = facts(case, report)
        clock(report["createdAt"])
        report_sha = digest(read(report_path))
        standard = read(base / "prompt.txt")
        ensure(standard.strip(), base / "prompt.txt")
        for mode in ROUNDS:
            path = base / "prompt.txt"
            raw = standard
            preview = dict(schema=1, version=report["version"], reportSha256=report_sha)
            if mode == "guided":
                path = EVIDENCE / mode / "prompts" / f"{case}.txt"
                raw = read(path)
                ensure(raw.startswith(standard + b"\n") and raw[len(standard):].strip(), path)
                preview["promptMode"] = "guided"
            preview["promptSha256"] = digest(raw)
            if mode == "desktop":
                ensure(parsed(base / "preview.json") == preview, base / "preview.json")
            replies = {p: answer(mode, case, p, preview, report["createdAt"], manifests[mode],
                                 reviews[mode][p][case]) for p in MODELS}
            rounds[mode]["entries"][case] = dict(
                prompt=raw.decode("utf-8"), sha=preview["promptSha256"], reportSha=report_sha,
                file=path.relative_to(ROOT).as_posix(), replies=replies)

    all_records = []
    for group in rounds.values():
        entries = group["entries"].values()
        rows = [r for e in entries for r in e["replies"].values()]
        all_records.extend(rows)
        group["usage"] = {p: usage_summary([e["replies"][p] for e in entries])
                          for p in MODELS if p != "openai"}
        group["desktop"] = usage_summary(rows)
        group["hosts"] = sum("usage" not in r for r in rows)
    ensure(len(all_records) == 32 and usage_summary(all_records)["count"] == 24, EVIDENCE)
    return dict(cases=cases, rounds=rounds, models=MODELS, total=usage_summary(all_records)["total"])


CSS = r"""
:root {
  color-scheme:light;
  --ink:#112941; --sub:#52687d; --muted:#607286; --line:#d8e2e8;
  --tint:#e6f6f2; --green:#076e60; --paper:#fff; --wash:#f2f6f8;
  font:15px/1.65 "Segoe UI","Microsoft YaHei UI","Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif;
  background:var(--wash);color:var(--ink);font-variant-numeric:tabular-nums;
}
*{box-sizing:border-box}
body,p,h1,h2,h3,pre{margin:0}
body{min-width:290px}
button,summary{color:inherit;font:inherit;cursor:pointer;touch-action:manipulation}
button{background:none;border:1px solid transparent;border-radius:8px;min-height:38px;font-weight:600;padding:6px 13px}
button:disabled{cursor:default;opacity:.55}
button:focus-visible,summary:focus-visible,[tabindex]:focus-visible{outline:3px solid #148673;outline-offset:3px}
button:hover:not(:disabled),summary:hover{color:var(--green)}
.wrap{width:min(1220px,93%);margin-inline:auto}
.row,.intro,.site,.brand,.tools,.action,.tools button,.tally,.rounds,.switch,.cases button>span,#providers,.sources,.dialog-title{display:flex;align-items:center}
.row,.intro,.site,.cases button>span,.dialog-title{justify-content:space-between;gap:12px}
header{background:var(--ink);color:#fff}
.site{min-height:62px}
.brand{gap:12px;font-size:19px;font-weight:700;white-space:nowrap}
.brand svg{color:#5de2c2}
.brand span{font-weight:400;font-size:14px;border-left:1px solid #738698;color:#d8e4ec;padding-left:13px}
.tools{gap:18px;font-size:13px;color:#cbdae4}
.tools button{gap:7px;border-color:#547184;color:#fff}
.tools button:hover:not(:disabled){background:#22455e;color:#94ffe5}
.tools button:focus-visible{outline-color:#5de2c2}
.icon{height:16px;width:16px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.intro{margin:28px 0 23px}
h1{font-size:clamp(25px,2.4vw,32px);line-height:1.35;letter-spacing:.01em}
.intro p{color:var(--sub);margin-top:6px}
.tally div{padding-left:24px;border-left:1px solid #cad6df;min-width:115px}
.tally div+div{margin-left:15px}
.tally span{display:block;font-size:13px;color:var(--sub)}
.tally strong{font-size:26px;line-height:1.12}
.tally small{color:var(--sub);font-size:15px}
.rounds{gap:18px;font-size:14px;color:var(--sub)}
.switch{gap:3px;background:#dfe8ec;border-radius:10px;padding:4px;color:var(--ink);white-space:nowrap}
.switch button{padding-inline:18px}
.switch button[aria-pressed=true]{background:var(--ink);color:white}
.cases{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:13px;margin:15px 0 19px}
.cases button{background:var(--paper);padding:12px 16px;text-align:left;border-radius:11px;border-color:var(--line)}
.cases button:hover:not(:disabled){border-color:#89b9b0}
.cases button[aria-pressed=true]{background:#f5fffc;border-color:var(--green);box-shadow:inset 0 0 0 1px var(--green)}
.cases button>span{margin-bottom:4px}
.cases button>b{font-size:16px;font-weight:650}
.mono,code{font:600 .93em/1.5 Consolas,"SFMono-Regular",monospace}
.cases .mono,h2 .mono{color:var(--sub);font-size:14px}
.cases button[aria-pressed=true] .mono{color:var(--green)}
.pass{--fg:#106850;--bg:#e2f5ea;--wire:#30927f}
.conflict{--fg:#aa362b;--bg:#fff0ea;--wire:#db583c}
.review{--fg:#82540b;--bg:#fff1cb;--wire:#c68a22}
.badge{display:inline-block;border-radius:6px;background:var(--bg);color:var(--fg);font-size:13px;font-weight:600;padding:1px 8px}
.columns{display:grid;grid-template-columns:minmax(360px,36%) minmax(0,1fr);align-items:start;gap:18px}
.reference{display:grid;min-width:0;gap:15px}
.card{background:var(--paper);border:1px solid var(--line);border-radius:15px;padding:20px 22px;min-width:0;box-shadow:0 4px 12px #2a496405}
h2{font-size:18px;line-height:1.5}
h2 .mono{margin-left:5px}
h3{font-size:16px}
#note{margin-top:10px;font-size:14px;color:#324b60}
.diagram{border-block:1px solid var(--line);padding:10px 0 5px;margin:14px 0 11px}
.diagram-head,.diagram-body{display:grid;grid-template-columns:20% 26% 28% 26%;text-align:center}
.diagram-head{font-size:12px;color:var(--sub);margin-bottom:3px}
.diagram-head span:first-child{text-align:left}
.diagram-body>div>div{height:44px;display:flex;justify-content:center;align-items:center;flex-direction:column;line-height:1.25}
.diagram-body>div>div small{font-size:12px;color:var(--sub)}
.diagram-body #lines>div{flex-direction:row;justify-content:flex-start;gap:6px;font-size:13px;color:var(--fg)}
.diagram-body #lines b{font:600 14px/1.5 Consolas,monospace}
#wires{width:100%;height:176px}
#wires path{fill:none;stroke:var(--wire);stroke-width:2.5;vector-effect:non-scaling-stroke}
#wires path.halo{stroke:white;stroke-width:7}
#wires .review path:not(.halo){stroke-dasharray:5 4}
#wires circle{fill:white;stroke:var(--wire);stroke-width:2.5}
#counts{font-size:13px;color:var(--sub);display:flex;justify-content:space-between;flex-wrap:wrap;gap:4px 8px}
details{margin-top:12px}
summary{width:fit-content;color:var(--green);font-size:14px;font-weight:600}
details[open] summary{margin-bottom:9px}
#reasons p{font-size:14px;margin-top:7px}
.action{gap:6px;white-space:nowrap;color:var(--green);border-color:#b7d5cf;font-size:14px}
.action:hover:not(:disabled){background:var(--tint)}
.minor,.overline{font-size:13px;color:var(--sub)}
.prompt .minor:not(:empty){margin-top:8px}
.prompt pre,.comparePrompt{background:var(--wash);padding:12px;border-radius:8px;font-size:14px}
#providers{gap:18px;padding-bottom:18px;border-bottom:1px solid var(--line)}
.client{flex:3;min-width:0}
.host{flex:1;min-width:0;padding-left:18px;border-left:1px solid var(--line)}
.sources{gap:8px}
#providers button{flex:1;width:100%;padding-inline:2px;color:var(--sub);background:var(--wash);white-space:nowrap;font-size:14px}
#providers button:hover:not(:disabled){border-color:#a3c5be}
#providers button[aria-pressed=true]{color:var(--green);border-color:#b5ddd3;background:var(--tint)}
#providers .host button[aria-pressed=true]{color:#3d528d;background:#edf1fa;border-color:#c6d0ee}
.overline{margin-bottom:7px;font-weight:600}
.reader{padding:19px 25px 22px}
.reply-head{margin:19px 0 15px}
.reply-head .minor{margin-top:4px}
.judgment{padding:12px 15px;font-size:14px;color:#264953;line-height:1.75;background:#edf7f5;border-left:3px solid #399f8b;border-radius:2px 9px 9px 2px;margin-bottom:16px;overflow-wrap:anywhere;white-space:pre-wrap}
.judgment b{color:var(--green);margin-right:12px}
.judgment.warning{color:#713414;background:#fff2e6;border-color:#d95820}
.judgment.warning b{color:#a13d12}
.answer-label{font-size:13px;color:var(--sub);margin:12px 0 6px;font-weight:600}
pre{font:inherit;line-height:1.85;white-space:pre-wrap;overflow-wrap:anywhere;unicode-bidi:plaintext;tab-size:2}
.metadata{border-top:1px solid var(--line);padding-top:14px;margin-top:18px;overflow-wrap:anywhere}
.metadata p{font-size:13px;color:var(--sub);margin-block:5px}
.metadata code{font-weight:400}
footer{font-size:13px;margin:22px 0 28px;padding:16px 0;border-top:1px solid var(--line);color:var(--sub)}
.sr{position:absolute;padding:0;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
dialog{background:var(--paper);border:0;color:var(--ink);padding:0;width:min(1160px,94vw);max-height:90dvh;border-radius:15px;overscroll-behavior:contain}
dialog::backdrop{background:#091f36a8}
.dialog-title{position:sticky;top:0;background:var(--paper);border-bottom:1px solid var(--line);padding:14px 24px;z-index:1}
.close{font:26px/1.1 "Segoe UI",sans-serif;background:var(--wash);padding:4px 11px}
#pair{display:grid;grid-template-columns:1fr 1fr}
#pair>section{min-width:0;padding:21px 24px 28px}
#pair>section+section{border-left:1px solid var(--line)}
#pair .minor{margin-top:4px}
#pair details{margin-bottom:14px}
#method{width:min(740px,94vw)}
.methods{padding:18px 24px 24px}
.methods p{margin:7px 0}
.methods h3{margin-top:17px}
.methods .usage-total{margin:16px 0 8px;padding:10px 13px;background:var(--tint);border-radius:8px;color:var(--green);font-weight:600}
table{width:100%;border-collapse:collapse;font-size:14px;text-align:right}
caption{text-align:left;color:var(--green);font-weight:650;padding:10px 0 5px}
th,td{padding:6px;border-bottom:1px solid var(--line)}
th:first-child{text-align:left}
thead,tr:last-child{background:var(--wash)}
@media(max-width:1050px){
  .columns{grid-template-columns:350px minmax(0,1fr);gap:14px}
  .card{padding:17px}
  #providers{gap:11px}
  .host{padding-left:11px}
  .sources{gap:5px}
  .cases button{padding-inline:12px}
  .cases button>b{font-size:15px}
}
@media(max-width:890px){
  .columns{grid-template-columns:1fr}
  .reference{display:contents}
  .baseline,.prompt,.reader{grid-column:1}
  .intro{margin:20px 0}
  .tally div{padding-left:13px;min-width:84px}
  .tally div+div{margin-left:7px}
  .cases{gap:8px;margin:11px 0 14px}
  .rounds{align-items:start;flex-direction:column;gap:7px}
  .diagram{padding-block:5px;margin-block:8px}
  .diagram-body>div>div{flex-direction:row;gap:6px}
  #note{margin-top:6px}
  .prompt{padding-block:12px}
  .prompt details{margin-top:6px}
  #pair{grid-template-columns:1fr}
  #pair>section+section{border-left:0;border-top:2px solid var(--line)}
  .tools>span{display:none}
}
@media(max-width:660px){
  .wrap{width:calc(100% - 28px)}
  .site{min-height:55px}
  .brand{font-size:16px;gap:8px}
  .brand svg{width:26px}
  .brand span{padding-left:8px;font-size:13px}
  .tools button{padding:4px 9px;gap:5px;font-size:13px}
  .intro{align-items:start;flex-direction:column;margin:18px 0 14px;gap:8px}
  .intro p{font-size:14px}
  .tally div,.tally div+div{padding:0;min-width:0;border:0;margin-left:0}
  .tally div+div{margin-left:18px}
  .tally span{display:inline;margin-right:6px}
  .tally strong,.tally small{font-size:14px}
  .switch{width:100%;font-size:14px}
  .switch button{padding-inline:2px;flex:1;min-height:40px}
  #roundInfo{font-size:13px}
  .cases{grid-template-columns:repeat(2,minmax(0,1fr))}
  .cases button{padding:8px 11px}
  .cases button>span{margin-bottom:1px}
  .cases button>b{font-size:14px}
  .cases .badge{font-size:12px}
  .card{padding:15px}
  .diagram-body>div>div{flex-direction:column;gap:0}
  .diagram-body #lines>div{gap:4px}
  .diagram-body .mono{font-size:13px}
  #providers{gap:8px;padding-bottom:13px}
  #providers button{font-size:13px;min-height:42px}
  .host{padding-left:8px}
  .sources{gap:4px}
  .row{gap:7px}
  h1{font-size:23px}
  h2{font-size:16px}
  .reply-head{align-items:start;margin-block:15px}
  .action{font-size:13px;padding-inline:9px;min-height:40px}
  .judgment{padding:10px}
  .dialog-title,.methods,#pair>section{padding:13px 14px}
  table{font-size:12px}
  th,td{padding:6px 2px}
  .methods p{font-size:14px}
}
@media(max-width:370px){
  .wrap{width:calc(100% - 18px)}
  .card{padding:11px}
  .icon{display:none}
  #providers button{font-size:12px}
  .cases button{padding:6px 8px}
  .switch,.cases button>b{font-size:13px}
  .diagram-head b,.diagram-body>div>div small,.diagram-body #lines>div{font-size:11px}
}
@media print{
  body{background:white}
  .wrap{width:100%}
  .tools,.action,.cases button[aria-pressed=false],button[aria-pressed=false],footer{display:none}
  .cases,.columns{display:block}
  .card{margin:10px 0}
}
"""

LAYOUT = r"""
<header>
  <div class="wrap site">
    <div class="brand">
      <svg width="34" height="34" viewBox="0 0 36 36" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
        <rect x="1" y="4" width="8" height="28" rx="2"/><rect x="27" y="4" width="8" height="28" rx="2"/>
        <path d="M5 9h26M5 15h6c6 0 8 6 14 6h6M5 21h6c6 0 8-6 14-6h6M5 27h26"/>
      </svg>
      板间对线<span>模型复测</span>
    </div>
    <div class="tools"><span>离线查看 · 本页不发送请求</span>
      <button type="button" id="how">
        <svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M3 17V9M10 17V3M17 17V6"/></svg>采集与用量
      </button>
    </div>
  </div>
</header>
<noscript>请在允许本地脚本的浏览器中打开，以切换案例及查看原文。</noscript>
<main class="wrap">
  <section class="intro">
    <div>
      <h1>四份报告，两轮模型解读</h1>
      <p>核对模型是否保留逐线判定、说明缺项，并给出有依据的复核建议。</p>
    </div>
    <div class="tally">
      <div><span>桌面原答</span><strong id="deskTotal"></strong> <small>/ 24</small></div>
      <div><span>宿主原答</span><strong id="hostTotal"></strong> <small>/ 8</small></div>
    </div>
  </section>
  <section aria-label="选择轮次与案例">
    <div class="rounds">
      <div role="group" class="switch" aria-label="选择轮次" id="rounds">
        <button type="button" data-value="desktop">第一轮 · 标准提示</button>
        <button type="button" data-value="guided">第二轮 · 引导提示</button>
      </div>
      <span id="roundInfo"></span>
    </div>
    <div class="cases" id="cases" role="group" aria-label="选择案例"></div>
  </section>
  <div class="columns">
    <div class="reference">
      <section class="card baseline" aria-labelledby="factsTitle">
        <div class="row">
          <h2 id="factsTitle">本地判定 <span id="caseId" class="mono"></span></h2>
          <span id="verdict"></span>
        </div>
        <p id="note"></p>
        <div class="diagram" aria-label="两端针脚与实际线序">
          <div class="diagram-head"><span>线号</span><b>主控板 J1</b><span>线序</span><b>子板 J2</b></div>
          <div class="diagram-body">
            <div id="lines"></div>
            <div id="leftPins"></div>
            <svg id="wires" viewBox="0 0 108 176" preserveAspectRatio="none" aria-hidden="true"></svg>
            <div id="rightPins"></div>
          </div>
        </div>
        <div id="counts"></div>
        <details id="factsDetails">
          <summary>逐线判定依据</summary>
          <div id="reasons"></div>
        </details>
      </section>
      <section class="card prompt" aria-label="输入内容">
        <div class="row">
          <h2>提示原文</h2>
          <button type="button" class="action" id="copy">
            <svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="1.5"/><path d="M13 5V3H3v10h2"/></svg>
            <span id="copyText">复制提示</span>
          </button>
        </div>
        <div class="minor" id="promptNote"></div>
        <details id="promptDetails"><summary id="promptLabel">展开本轮提示</summary>
          <pre id="prompt" tabindex="-1"></pre>
        </details>
        <div class="minor" role="status" id="copyStatus"></div>
      </section>
    </div>
    <section class="card reader" aria-labelledby="originalTitle">
      <div id="providers" role="group" aria-label="选择解读来源">
        <div class="client">
          <div class="overline">豆包桌面客户端</div>
          <div class="sources">
            <button type="button" data-value="deepseek">DeepSeek</button>
            <button type="button" data-value="qwen">通义千问</button>
            <button type="button" data-value="glm">智谱 GLM</button>
          </div>
        </div>
        <div class="host">
          <div class="overline">开发宿主</div>
          <button type="button" data-value="openai">OpenAI</button>
        </div>
      </div>
      <div class="reply-head row">
        <div>
          <h2 id="originalTitle"></h2>
          <p class="minor" id="replyInfo"></p>
        </div>
        <button type="button" class="action" id="compareButton">
          <svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><rect x="2" y="3" width="16" height="14" rx="2"/><path d="M10 3v14"/></svg>
          两轮对照
        </button>
      </div>
      <div id="output"></div>
    </section>
  </div>
  <footer>四份本地报告均已提供判定，本次复测不属于盲测，也未通过厂商 API 调用模型。所有解读只供纸面复核，不能据此判断实物可上电。</footer>
  <p class="sr" role="status" id="announce"></p>
</main>
<dialog id="compare" aria-labelledby="compareTitle">
  <div class="dialog-title row">
    <h2 id="compareTitle">两轮对照</h2>
    <button class="close" type="button" aria-label="关闭两轮对照">×</button>
  </div>
  <div id="pair"></div>
</dialog>
<dialog id="method" aria-labelledby="methodTitle">
  <div class="dialog-title row">
    <h2 id="methodTitle">采集方式与客户端用量</h2>
    <button class="close" type="button" aria-label="关闭采集与用量">×</button>
  </div>
  <div class="methods">
    <p>本地引擎先检查四份离线样例，模型收到的提示已包含逐线判定。第二轮使用 <code>--prompt guided</code>，在第一轮提示之后追加相同的四条复核要求。两轮都不是盲测。</p>
    <h3>豆包桌面客户端</h3>
    <p>通过 Windows 客户端工作模式选择模型，每个问题单独建对话。第一轮使用 <code>fb75d05</code> 的标准提示。第二轮沿用同一份原始报告。本页按客户端标签列出模型和消耗，未直接调用厂商 API。</p>
    <div id="usage"></div>
    <p class="usage-total">两轮桌面消耗合计 @@TOTAL@@</p>
    <p class="minor">表内为客户端显示的额度数值，不能换算为人民币、Token 或 API 价格。发送至复制的间隔包含操作时间。</p>
    <h3>OpenAI Codex 开发宿主</h3>
    <p>首轮为 2026 年 12 月 29 日另一开发会话的历史原答，使用 <code>bc3a092</code> 的离线报告。第二轮在本次开发会话中使用引导提示。两次会话都有项目上下文，版本与采集环境不同，宿主记录不计入桌面消耗。</p>
    <p class="minor">模型名称取自客户端或宿主声明。文件摘要可核对原文对应关系，无法独立证明后台模型身份或回答正确性。</p>
  </div>
</dialog>
"""

JS = r"""
const $ = id => document.getElementById(id);
const state = {mode:'desktop', caseId:'A06', provider:'deepseek'};
const modes = {desktop:'第一轮 · 标准提示', guided:'第二轮 · 引导提示'};
const statusNames = {pass:'通过',conflict:'冲突',review:'待确认'};
const brands = {deepseek:'DeepSeek',qwen:'千问',glm:'智谱'};
const entry = (mode = state.mode) => archive.rounds[mode].entries[state.caseId];
const active = mode => entry(mode).replies[state.provider];
function node(tag, content, cls) {
  const e=document.createElement(tag);
  if (content !== undefined) e.textContent=content;
  if (cls) e.className=cls;
  return e;
}
function badge(status) {
  return node('span', statusNames[status], 'badge ' + status);
}
function drawCases() {
  for(const [key, sample] of Object.entries(archive.cases)) {
    const b=node('button'), top=node('span');
    b.type='button';
    b.dataset.value=key;
    top.append(node('span',key,'mono'), badge(sample.status));
    b.append(top,node('b',sample.name));
    $('cases').append(b);
  }
}
function svg(tag, attrs) {
  const e=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [key,value] of Object.entries(attrs)) e.setAttribute(key,value);
  return e;
}
function drawWires(sample) {
  for (const k of ['lines','leftPins','rightPins','wires','reasons','counts']) $(k).replaceChildren();
  const pins=[];
  function label(ref, end) {
    const box=node('div');
    box.append(node('span',ref+'.'+end.pin,'mono'),node('small',end.role));
    return box;
  }
  for(const [index,w] of sample.wires.entries()) {
    const line=node('div',undefined,w.status);
    line.append(node('b',w.id),node('span',statusNames[w.status]));
    $('lines').append(line);
    $('leftPins').append(label('J1',w.left));
    pins[Number(w.right.pin)-1]=label('J2',w.right);
    const y=22+index*44, right=22+(Number(w.right.pin)-1)*44;
    const d='M6 '+y+' H18 C50 '+y+' 58 '+right+' 90 '+right+' H102';
    const g=svg('g',{class:w.status});
    g.append(svg('path',{d,class:'halo'}),svg('path',{d}),svg('circle',{cx:6,cy:y,r:4}),
             svg('circle',{cx:102,cy:right,r:4}));
    $('wires').append(g);
    const p=node('p');
    p.append(node('b','线 '+w.id+'　J1.'+w.left.pin+' → J2.'+w.right.pin+'　'),
             badge(w.status),node('br'),node('span',w.reason));
    $('reasons').append(p);
  }
  $('rightPins').append(...pins);
  const counts=sample.counts;
  for(const [key,name] of Object.entries({...statusNames,missing:'未接必接端点'})) {
    const bit=node('span',name+' ');
    bit.append(node('b',counts[key]));
    $('counts').append(bit);
  }
}
function provenance(mode,record) {
  if(state.provider==='openai') {
    return (mode==='desktop' ? '历史开发会话 · bc3a092' : '本次开发会话 · 引导提示')+
           ' · 宿主未提供用量';
  }
  return '工作模式 · 推理强度'+record.reasoning+' · '+record.usage;
}
function metadata(mode,r) {
  const input=entry(mode), d=node('details',undefined,'metadata');
  d.append(node('summary','采集时间与文件摘要'));
  function add(label, value) {
    const p=node('p',label+'　');
    p.append(node('code',value));d.append(p);
  }
  if (r.sent) {add('发送（北京时间）',r.sent);add('复制（北京时间）',r.captured);}
  add('归档（北京时间）',r.at);
  add('提示文件',input.file);
  add('原答文件',r.file);
  add('报告 SHA-256',input.reportSha);
  add('提示 SHA-256',input.sha);
  add('原答 SHA-256',r.sha);
  return d;
}
function reply(parent,mode,full) {
  const r=active(mode);
  const warning=/未通过|误把/u.test(r.review);
  const note=node('div',undefined,warning?'judgment warning':'judgment');
  note.append(node('b','复核意见'),node('span',r.review));
  parent.append(note);
  parent.append(node('div','回复原文','answer-label'),node('pre',r.text,'answer'));
  if(full) parent.append(metadata(mode,r));
}
function compare() {
  $('compareTitle').textContent=state.caseId+' · '+archive.models[state.provider]+' · 两轮对照';
  $('pair').replaceChildren();
  for(const [mode,title] of Object.entries(modes)) {
    const col=node('section');
    col.append(node('h3',title),node('p',provenance(mode,active(mode)),'minor'));
    const prompt=node('details');
    prompt.append(node('summary','提示原文'),node('pre',entry(mode).prompt,'comparePrompt'));
    col.append(prompt);
    reply(col,mode,false);
    $('pair').append(col);
  }
  $('compare').showModal();
}
function usageTable() {
  let desktop=0, hosts=0;
  for(const [mode,title] of Object.entries(modes)) {
    const round=archive.rounds[mode], stats=round.desktop;
    desktop+=stats.count;hosts+=round.hosts;
    const table=node('table'),head=node('thead'),body=node('tbody'),first=node('tr');
    const caption=node('caption',title+'　'+stats.count+' / 12 条桌面原答');
    const ids=Object.keys(archive.cases);
    for(const cell of ['客户端',...ids,'合计']) first.append(node('th',cell));
    head.append(first);
    table.append(caption,head,body);
    for(const [provider,brand] of Object.entries(brands)) {
      const tr=node('tr');
      tr.append(node('th',brand));
      for(const id of ids) {
        const r=round.entries[id].replies[provider];
        tr.append(node('td',r.usage.replace(/^消耗 /,'')));
      }
      const u=round.usage[provider];
      tr.append(node('td',u.total));
      body.append(tr);
    }
    const last=node('tr'), label=node('th','本轮数值合计');
    label.colSpan=5;
    last.append(label,node('td',stats.total));
    body.append(last);
    $('usage').append(table);
  }
  $('deskTotal').textContent=desktop;
  $('hostTotal').textContent=hosts;
}
let copiedTimer;
function render() {
  const {mode,caseId,provider}=state;
  const sample=archive.cases[caseId], input=entry(), round=archive.rounds[mode], record=active(mode);
  for (const [id,key] of [['rounds','mode'],['cases','caseId'],['providers','provider']]) {
    for(const button of $(id).querySelectorAll('button')) {
      button.setAttribute('aria-pressed',String(button.dataset.value===state[key]));
    }
  }
  const usage=round.desktop;
  $('roundInfo').textContent='本轮桌面 '+usage.count+' / 12 条　·　宿主 '+round.hosts+
    ' / 4 条　·　界面消耗 '+usage.total;
  $('caseId').textContent=caseId;
  $('verdict').replaceChildren(badge(sample.status));
  $('note').textContent=sample.note;
  drawWires(sample);
  $('promptNote').textContent=mode==='guided'?
    '第二轮在原提示末尾追加四条统一复核要求。':'第一轮只提供标准提示，已含逐线判定。';
  $('promptLabel').textContent=mode==='guided'?'第二轮引导提示':'第一轮标准提示';
  $('prompt').textContent=input.prompt;
  clearTimeout(copiedTimer);
  $('copyStatus').textContent='';
  $('copyText').textContent='复制提示';
  $('originalTitle').textContent=archive.models[provider];
  $('replyInfo').textContent=provenance(mode,record);
  $('output').replaceChildren();
  reply($('output'),mode,true);
  $('announce').textContent=[modes[mode],caseId,sample.name,archive.models[provider],'已载入原答'].join('，');
}
async function copyPrompt() {
  const source=entry().prompt;
  if(!source)return;
  let ok=false;
  try {await navigator.clipboard.writeText(source);ok=true;}catch{}
  if(entry().prompt!==source)return;
  if(!ok) {
    const wasOpen=$('promptDetails').open;
    $('promptDetails').open=true;
    const range=document.createRange(), selection=window.getSelection();
    range.selectNodeContents($('prompt'));
    selection.removeAllRanges();selection.addRange(range);
    try{ok=document.execCommand('copy');}catch{}
    if(ok){selection.removeAllRanges();$('promptDetails').open=wasOpen;}
  }
  $('copyText').textContent=ok?'已复制':'复制提示';
  $('copyStatus').textContent=ok?'':'已选中提示原文，请手动复制。';
  clearTimeout(copiedTimer);
  copiedTimer=setTimeout(()=>{$('copyText').textContent='复制提示';},2400);
}
drawCases();
usageTable();
for(const [id,key] of [['rounds','mode'],['cases','caseId'],['providers','provider']]) {
  for(const button of $(id).querySelectorAll('button')) button.addEventListener('click',()=>{
    if(state[key]===button.dataset.value)return;
    state[key]=button.dataset.value;
    render();
  });
}
$('how').addEventListener('click',()=>$('method').showModal());
$('copy').addEventListener('click',copyPrompt);
$('compareButton').addEventListener('click',compare);
for(const dialog of document.querySelectorAll('dialog')) {
  dialog.querySelector('.close').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('close',()=>{dialog.scrollTop=0;});
  dialog.addEventListener('click',e=>{
    const b=dialog.getBoundingClientRect();
    if(e.target===dialog&&(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom))dialog.close();
  });
}
render();
"""


def make_page(data):
    # Escape the HTML script end delimiter even if a reply contains a malicious example.
    literal = json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    for char in "<>&\u2028\u2029":
        literal = literal.replace(char, "\\u%04x" % ord(char))
    script = '"use strict";\nconst archive=' + literal + ";\n" + JS

    def integrity(content):
        value = base64.b64encode(hashlib.sha256(content.encode()).digest()).decode()
        return f"'sha256-{value}'"

    policy = ("default-src 'none'; base-uri 'none'; form-action 'none'; connect-src 'none'; "
              f"script-src {integrity(script)}; style-src {integrity(CSS)}")
    layout = LAYOUT.replace("@@TOTAL@@", data["total"])
    return f"""<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="{policy}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>四份报告，两轮模型解读 · 板间对线</title>
<style>{CSS}</style></head>
<body>{layout}<script>{script}</script></body></html>
"""


def portable_copy(page):
    """Distribute HTML as a ZIP so browsers do not display it as plain text."""
    buf = BytesIO()
    with ZipFile(buf, "w") as z:
        for name, data in [(OUTPUT.name, page), ("LICENSE", read(ROOT / "LICENSE"))]:
            entry = ZipInfo("BoardWire-AI/" + name, (1980, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            entry.compress_type = ZIP_STORED
            z.writestr(entry, data)
    return buf.getvalue()


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--check", action="store_true",
                        help="Regenerate in memory and compare with the existing page, without writing")
    args = parser.parse_args()
    page = make_page(archive()).encode("utf-8")
    artifacts = {OUTPUT: page, OUTPUT.with_suffix(".zip"): portable_copy(page)}
    for path in artifacts:
        ensure(path.resolve() == path, path)
        ensure(not path.exists() or (path.is_file() and path.stat().st_nlink == 1), path)
    for path, data in artifacts.items():
        if not args.check:
            path.write_bytes(data)
        if read(path) != data:
            raise ArchiveError(f"{path.name} differs from the reproducible build")
        print(f"Verified downloads/{path.name} (32 replies and reviews, {len(data)} bytes)")
        print(f"SHA256 {digest(data)}")


if __name__ == "__main__":
    try:
        main()
    except ArchiveError as error:
        sys.exit(f"BoardWire AI review: {error}")
    except (OSError, AttributeError, KeyError, TypeError, ValueError, ArithmeticError):
        # Do not echo arbitrary archive contents or machine-specific paths.
        sys.exit("BoardWire AI review: check the input files, archive format and output location")
