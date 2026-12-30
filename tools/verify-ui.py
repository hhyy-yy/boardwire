"""可选离线回归。已安装 Python Playwright 后，运行 python tools/verify-ui.py [--chrome]。"""

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

try:
    from playwright.sync_api import expect, sync_playwright
except ImportError:
    sys.exit("Optional UI tests need Python Playwright and a local Chromium or Chrome.")

ROOT = Path(__file__).resolve().parents[1]
URL = (ROOT / "BoardWire.html").as_uri()
REVIEW_URL = (ROOT / "downloads/BoardWire-AI.html").as_uri()
EXPECTED = ("pass", "conflict", "conflict", "pass", "conflict", "review", "error", "pass")


class Failure(Exception):
    """仅传入固定诊断，不输出路径、浏览器原始日志或文件内容。"""


def check(ok, message):
    if not ok:
        raise Failure(message)


def exercise(page):
    ui = page.locator
    frame = page.frame_locator("#viewer")
    close = ui('#foot [data-act="close"]')

    def click(action):
        ui(f'[data-act="{action}"]:visible').click()

    def report(status):
        expect(ui("#export")).to_be_enabled()
        expect(frame.locator("body")).to_have_attribute("data-status", status)
        data = json.loads(frame.locator("#report-data").text_content())
        check(data["status"] == status, "Displayed status differs from report")
        return data

    def download(kind, prefix="save"):
        with page.expect_download() as pending:
            click(prefix + "-" + kind)
        return pending.value.path().read_bytes()

    def compare(current, *, imported=False):
        print("Checking revision comparison", "(mobile, imported)" if imported else "(desktop, A01 to A03)")
        click("compare")
        picker = ui("#compare-select")
        upload = ui("#compare-file")
        result = ui("#compare-result")
        baseline = ROOT / "examples/netlists/sensor-a.enet"

        def no_result():
            expect(result.locator(".cw-result")).to_have_count(0)
            for kind in ("json", "html"):
                expect(ui(f'[data-act="diff-{kind}"]')).to_be_disabled()

        if imported:
            expect(picker).to_have_count(0)
            no_result()
            upload.set_input_files(baseline)
        else:
            expect(picker).to_have_value("A01")
        expect(result.locator(".cw-row:visible")).to_have_count(2)
        check(result.evaluate("e => e.scrollWidth <= e.clientWidth + 1"), "Comparison overflow")
        data = json.loads(download("json", "diff"))
        diff, source = data["diff"], data["source"]
        check(data["runId"] == current["runId"] and diff["current"]["wires"] == current["wires"],
              "Comparison not based on current run")
        check(source["before"]["sha256"] == hashlib.sha256(baseline.read_bytes()).hexdigest()
              and source["current"] == current["source"]["right"]
              and source["configHash"] == current["source"]["configHash"], "Comparison input mismatch")
        # The mobile import reuses the edited crossing harness, reversing which revision passes.
        conflicts = [diff[k]["counts"]["conflict"] for k in ("before", "current")]
        check(conflicts == ([2, 0] if imported else [0, 2]), "Wrong revision direction or harness")
        for flag in ("netChanged", "verdictChanged"):
            check([line["id"] for line in diff["lines"] if line[flag]] == ["2", "3"], "Wrong changed lines")
        html = download("html", "diff").decode("utf-8-sig")
        check("default-src 'none'" in html and not re.search(r"<script\b|\son\w+\s*=", html, re.I),
              "Comparison HTML should be script-free")
        check(all(v in html for v in (current["runId"], source["before"]["sha256"], "SENSOR_TX", "SENSOR_RX")),
              "Missing comparison evidence in HTML")

        if not imported:
            picker.select_option("file")
            no_result()
        # Replace a valid comparison on mobile and verify that stale exports are discarded.
        upload.set_input_files(ROOT / "examples/invalid/unreadable.enet")
        expect(ui("#problem")).to_be_visible()
        no_result()
        close.click()
        check(report(current["status"]) == current, "Comparison changed the main report")

    initial = report("conflict")
    check(initial["sample"] == "A03", "Unexpected opening sample")
    compare(initial)
    for index, status in enumerate(EXPECTED, 1):
        case = f"A{index:02}"
        print("Checking", case)
        ui(f'[data-case="{case}"]').click()
        data = report(status)
        check(data["sample"] == case, "Stale sample")
        if status == "error":
            check(data["error"]["code"] == "REF_NOT_FOUND", "Wrong input error")
            expect(ui("#edit")).to_be_disabled()
            expect(ui("#ai")).to_be_disabled()
            expect(ui('[data-act="compare"]:visible')).to_be_disabled()
            expect(frame.locator("#wire-table")).to_have_count(0)
        else:
            counts = data["counts"]
            expect(frame.locator("#wire-table tr[data-key]")).to_have_count(counts["total"] + counts["missing"])
        if case == "A03":
            check([w["code"] for w in data["wires"][1:3]] == ["TX_TX", "RX_RX"], "UART conflict")
            frame.locator('[data-filter="conflict"]').click()
            expect(frame.locator("#wire-table tr[data-key]:visible")).to_have_count(2)
        if case == "A05":
            check(counts["missing"] == 2, "Missing endpoints")
        click("export")
        check(json.loads(download("json")) == data, "JSON export mismatch")
        close.click()

    print("Checking cancellation, editing, AI preview, downloads and reset")
    ui('[data-case="A03"]').click()
    original = report("conflict")
    click("edit")
    click("use-trial")
    close.click()
    check(report("conflict") == original, "Cancel changed the report")
    click("edit")
    ui('[data-tab="right"]').click()
    field = ui('[data-name="right"]')
    field.fill(" ")
    expect(ui("#problem")).to_be_visible()
    expect(ui('[data-act="apply"]')).to_be_disabled()
    field.fill("QA-PRIVATE")
    click("apply")
    check(report("conflict")["right"]["name"] == "QA-PRIVATE", "Repaired field lost")
    click("edit")
    click("use-trial")
    click("apply")
    edited = report("pass")
    check([w["right"]["pin"] for w in edited["wires"]] == list("1324"), "Wrong trial mapping")
    click("ai")
    prompt = ui("#prompt").input_value()
    check(prompt and not any(s in prompt for s in ("QA-PRIVATE", "MCU_TX", "SENSOR_RX")), "Prompt privacy")
    check(download("prompt").decode("utf-8-sig").strip() == prompt.strip(), "Prompt mismatch")
    close.click()
    click("export")
    config = download("config")
    check(hashlib.sha256(config).hexdigest() == edited["source"]["configHash"], "Config mismatch")
    html = download("html").decode("utf-8-sig")
    match = re.search(r'id="report-data"[^>]*>(.*?)</script>', html, re.S)
    check(match and json.loads(match[1]) == edited, "HTML export mismatch")
    close.click()
    click("reset")
    click("do-reset")
    check(report("conflict")["wires"] == original["wires"], "Reset mismatch")

    print("Checking invalid input, exported config reimport and mobile layout")
    page.set_viewport_size({"width": 360, "height": 740})
    ui("#mobile-case").select_option("A01")
    report("pass")
    click("import")
    ui("#left-file").set_input_files(ROOT / "examples/invalid/unreadable.enet")
    expect(ui("#problem")).to_be_visible()
    for side, name in (("left", "host"), ("right", "sensor-b")):
        ui(f"#{side}-file").set_input_files(ROOT / f"examples/netlists/{name}.enet")
        expect(ui(f"#{side}-ref")).to_be_enabled()
    ui("#config-file").set_input_files({"name": "test.json", "mimeType": "application/json", "buffer": config})
    expect(ui("#right-ref")).to_have_value("J2")
    click("load")
    expect(ui("#panel")).to_be_hidden()
    imported = report("pass")
    check(imported["wires"] == edited["wires"], "Imported report mismatch")
    compare(imported, imported=True)
    for root in (ui("html"), frame.locator("html")):
        check(root.evaluate("e => e.scrollWidth <= e.clientWidth + 1"), "Mobile horizontal overflow")


def exercise_reviews(page):
    """Check the 32 published combinations. Never write to the system clipboard."""
    print("Checking both rounds, 32 answers, exact prompts, comparison and narrow layout")
    page.add_init_script("""Object.defineProperty(navigator, 'clipboard', {
        value: {writeText: async text => { window.lastTestPrompt = text; }}
    });""")
    page.goto(REVIEW_URL)
    ui = page.locator
    reviews = json.loads((ROOT / "docs/ai-reviews.json").read_bytes())
    evidence = ROOT / "evidence"
    for mode in ("desktop", "guided"):
        ui(f'#rounds [data-value="{mode}"]').click()
        for case in ("A01", "A02", "A03", "A06"):
            ui(f'#cases [data-value="{case}"]').click()
            prompt_file = (evidence / "ai" / case / "prompt.txt" if mode == "desktop"
                           else evidence / "guided/prompts" / (case + ".txt"))
            prompt = prompt_file.read_text(encoding="utf8")
            check(ui("#prompt").text_content() == prompt, "Wrong prompt displayed")
            ui("#copy").click()
            check(page.evaluate("window.lastTestPrompt") == prompt, "Copied prompt mismatch")
            for provider in ("deepseek", "qwen", "glm", "openai"):
                ui(f'#providers [data-value="{provider}"]').click()
                first = "ai" if provider == "openai" else "desktop/" + provider
                pair = [(evidence / part / case / "reply.txt").read_text(encoding="utf8")
                        for part in (first, "guided/" + provider)]
                response = pair[1 if mode == "guided" else 0]
                check(ui("#output .answer").text_content() == response, "Wrong response displayed")
                check(reviews[mode][provider][case] in ui("#output .judgment").text_content(),
                      "Review does not match current response")
                ui("#compareButton").click()
                expect(ui("#compare")).to_be_visible()
                check(ui("#pair .answer").all_text_contents() == pair, "Comparison order or text mismatch")
                page.keyboard.press("Escape")
    page.set_viewport_size({"width": 320, "height": 760})
    for case in ("A01", "A02", "A03", "A06"):
        ui(f'#cases [data-value="{case}"]').click()
        check(ui("html").evaluate("e => e.scrollWidth <= e.clientWidth + 1"), "Review page overflows")
    ui("#how").click()
    expect(ui("#method")).to_be_visible()
    check("12.78" in ui("#method").inner_text(), "Missing desktop quota total")
    page.keyboard.press("Escape")


def run(chrome):
    failures = []
    allowed = URL

    def guard(route):
        if route.request.url == allowed:
            return route.continue_()
        failures.append("Unexpected resource request")
        route.abort()

    with sync_playwright() as pw:
        if not Path(pw.chromium.executable_path).is_file():
            chrome = True
        with pw.chromium.launch(headless=True, channel="chrome" if chrome else None,
                                args=["--disable-background-networking", "--disable-sync"]) as browser:
            with browser.new_context(offline=True, service_workers="block", accept_downloads=True,
                                     viewport={"width": 1366, "height": 850}) as context:
                context.route("**/*", guard)
                page = context.new_page()
                page.set_default_timeout(8000)
                page.on("pageerror", lambda _: failures.append("Page script error"))
                page.on("popup", lambda _: failures.append("Unexpected popup"))
                page.on("console", lambda msg: failures.append("Browser console error") if msg.type == "error" else None)
                page.goto(URL)
                exercise(page)
                allowed = REVIEW_URL
                page.set_viewport_size({"width": 1366, "height": 850})
                exercise_reviews(page)
    if failures:
        raise Failure(failures[0])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Offline BoardWire UI smoke test")
    parser.add_argument("--chrome", action="store_true", help="Use locally installed Chrome in headless mode")
    try:
        run(parser.parse_args().chrome)
    except Failure as exc:
        sys.exit(f"UI check failed: {exc}")
    except Exception as exc:
        sys.exit(f"UI check failed ({type(exc).__name__}). Check the last step, local browser and BoardWire.html.")
    print("BoardWire UI checks passed offline.")
