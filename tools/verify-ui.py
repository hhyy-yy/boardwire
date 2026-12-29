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

    def download(kind):
        with page.expect_download() as pending:
            click("save-" + kind)
        return pending.value.path().read_bytes()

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
    check(report("pass")["wires"] == edited["wires"], "Imported report mismatch")
    for root in (ui("html"), frame.locator("html")):
        check(root.evaluate("e => e.scrollWidth <= e.clientWidth + 1"), "Mobile horizontal overflow")


def run(chrome):
    failures = []

    def guard(route):
        if route.request.url == URL:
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
