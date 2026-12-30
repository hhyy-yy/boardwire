"""Build or verify the fixed BoardWire offline download with Python 3."""

import argparse
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import sys
from zipfile import BadZipFile, ZIP_STORED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parents[1]
VERSION = "1.0.0"

# Raw file digests from v1.0.0. Check these before packaging so an edited
# workbench or a user's replacement netlist cannot enter the release.
SOURCES = {
    "BoardWire.html": "2543d2737ae2bedffc188f783d77eeb3366efbdeebb474661058cd24e65e0b89",
    "LICENSE": "2bbcc14bac2e98fd420880c08794d862deeec16250f1f2a924879c3123e98509",
    "examples/netlists/host.enet": "ab862f1b33695ba938390e9450fa24ee0643c5a67927aadb5b3816c46c71a837",
    "examples/netlists/sensor-a.enet": "8eacf259b0a1c82b785fb1577b73658aeb0b93ca81c13c7ca30787db50936031",
    "examples/netlists/sensor-b.enet": "ebfadd0668d2cb0b43fd18419fea40904665ccc7bf3ba327ec413516448218e0",
    "examples/config/straight.json": "1d071c5b9e1a98a4b5ccac61108cee33f205d5d30ef14ef1471e900aea890a45",
}

README = f"""板间对线 BoardWire v{VERSION} · 离线工作台

请先解压整个 ZIP，再双击 BoardWire.html，用新版 Edge 或 Chrome 打开。
无需安装 EDA、Node.js 或模型。页面在本地运行，不会自动上传网表。

一分钟复核换版
1. 打开 A03，点「子板换版对照」（小屏点「对照」）。同一条直连线束在初版
   四线通过，在改版有两处方向冲突。第 2 线两端都是 TX，第 3 线两端都是 RX。
2. 关闭对照窗口，点「编辑线束」。把 J1.2 的右端选为 J2.3，已接的两根线
   会交换右端。确认 J1.3 对应 J2.2，点「应用并复检」，四条线均应通过。
3. 再打开「子板换版对照」。同一条交叉线束换回初版会有两处冲突。
   可用「重置」恢复 A03，或直接选择 A08 查看交叉线示例。

手动导入示例
点「导入本地网表」，从 examples 文件夹选择左板 host.enet、当前右板
sensor-b.enet 和配置 straight.json。载入后在「子板换版对照」中选择
sensor-a.enet 作为初版右板。对照时共用左板、线序、角色和必接针。

适用范围
每侧一个连接器，按一对一线序复核嘉立创 EDA 专业版原生 2.0.0 网表。
工作台每个文件最多 16 MiB，每侧最多 128 针。请按图纸和实物确认针号、
插接方向、线序、角色及供电域。UART 通道对应、电平、载流能力和地隔离
需另行核实。试换只影响本次纸面复核。即使全部通过，也要独立检查实际
线束通断及上电条件。导出的报告可能含设计信息，分享前请核对。

源码和使用说明
https://github.com/hhyy-yy/boardwire/tree/v{VERSION}
原创代码和说明采用 MIT 许可，见 LICENSE。示例网表中的原生器件元数据、
第三方资料及商标归原权利人所有。
"""


def source_bytes(name):
    path = ROOT / name
    if path.resolve() != path or not path.is_file():
        raise ValueError(f"Expected a regular checkout file: {name}")
    return path.read_bytes()


def release_files():
    package = json.loads(source_bytes("package.json"))
    if package.get("name") != "boardwire" or package.get("legacyWorkbench") != VERSION:
        raise ValueError(f"Expected boardwire legacyWorkbench {VERSION} in package.json")
    files = {}
    for source, digest in SOURCES.items():
        data = source_bytes(source)
        if sha256(data).hexdigest() != digest:
            raise ValueError(f"File differs from v{VERSION}: {source}")
        name = "examples/" + Path(source).name if source.startswith("examples/") else source
        files[name] = data
    files["readme.txt"] = README.encode("utf-8")
    return files


def build(files):
    output = BytesIO()
    # Stored entries make the exact bytes reproducible across zlib versions.
    with ZipFile(output, "w") as archive:
        for name, data in files.items():
            entry = ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            entry.compress_type = ZIP_STORED
            archive.writestr(entry, data)
    return output.getvalue()


def verify(path, files, expected):
    if not path.is_file() or path.stat().st_size != len(expected):
        raise ValueError(f"Missing or unexpected archive size: {path.name}")
    actual = path.read_bytes()
    with ZipFile(BytesIO(actual)) as archive:
        if archive.namelist() != list(files):
            raise ValueError("Unexpected ZIP entries or order")
        for entry in archive.infolist():
            source = files[entry.filename]
            if (entry.compress_type != ZIP_STORED or entry.file_size != len(source)
                    or archive.read(entry) != source):
                raise ValueError(f"ZIP content mismatch: {entry.filename}")
    if actual != expected:
        raise ValueError("ZIP metadata or structure differs from the reproducible build")


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--check", action="store_true", help="Verify the existing ZIP without writing")
    args = parser.parse_args()
    files = release_files()
    data = build(files)
    path = ROOT / "downloads" / f"BoardWire-{VERSION}.zip"
    if path.resolve() != path:
        raise ValueError("Refusing a redirected download path")
    if not args.check and not path.exists():
        path.parent.mkdir(exist_ok=True)
        with path.open("xb") as output:
            output.write(data)
    verify(path, files, data)
    print(f"Verified downloads/{path.name} ({len(files)} files, {len(data)} bytes)")
    print(f"SHA256 {sha256(data).hexdigest()}")


if __name__ == "__main__":
    try:
        main()
    except (BadZipFile, OSError, ValueError) as error:
        sys.exit(f"BoardWire package error: {error}")
