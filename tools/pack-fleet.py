"""Build the BoardWire 2 offline ZIP, or verify it in memory with --check."""

import argparse
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import re
import sys
from tempfile import NamedTemporaryFile
from zipfile import ZIP_STORED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = "downloads/BoardWire-2.0.0.zip"
GUIDE = "快速上手.txt"
# Keep the exact public names, order and relative paths. In particular, do not
# walk evidence directories, which can also hold unrelated development logs.
MEMBERS = (
    "BoardWire-2.html",
    GUIDE,
    "LICENSE",
    "examples/fleet/common/fleet.json",
    "examples/fleet/common/alternatives.json",
    "evidence/fleet/eda/hub.enet",
    "evidence/fleet/eda/radio.enet",
    "evidence/fleet/eda/radio-b.enet",
    "evidence/fleet/eda/sensor.enet",
    "evidence/fleet/eda/sensor-b.enet",
    "docs/continuity.md",
)
QUICK_START = """板间对线 BoardWire 2.0.0 · 多板线束复核

先解压整个 ZIP，再双击 BoardWire-2.html，用新版 Edge 或 Chrome 打开。
内置案例可以离线运行，无需安装 EDA、Node.js 或模型，也无需填写密钥。

先看换版
1. 在顶部选择「初版整机」。主控、通信和环境三块板通过两条线束连接，
   10 条线均匹配。切到「两块外设同时换版」，串口与 I²C 各有 2 条错接。
2. 点「预览改线」对照候选。只试算已接线的右端，固定左端和锁定线。
   「版本复检」会列出其他版次组合的结果。程序不会改写原始 EDA 工程。
3. 选「通用线序挑战」查看六针合成案例。「当前版」最少改两条线，
   「各版通用」最少改四条线，存在同分解，需要人工核对用途。

导入示例
点「导入」→「打开工作区或配置」，选择 examples/fleet/common/fleet.json。
再点「导入」→「设置对照版」→「导入对照板数组」，选同目录的 alternatives.json。
若要从嘉立创 EDA 专业版原生网表开始，点「导入」→「从 .enet 新建」。
在 evidence/fleet/eda/ 选择 hub.enet 中的 J1 和 J2，再用「追加板卡」
载入 radio.enet 的 J3 和 sensor.enet 的 J4。文件名含 -b 的是对应改版。
在「板卡与线束」点「添加线束」，示例接法为 J1 对 J3、J2 对 J4 同号预填。
按图核对板号、位号、针序和必接针，在「网络角色」确认角色、电压域和功能组。
关闭页面前如需保留修改，点「导出」→「工作区 JSON」。

断电记录
保持断电。核对实际版本和连接器观察面，在「通断记录」点「下载当前线序模板」。
只填最后一列，再点「导入通断表」。空白表示未测，断路填“断路”，多端可填 2|3。
填写方法见 docs/continuity.md。记录一致只说明所填内容与期望针号相符。
禁止仅凭纸面报告、候选或通断记录上电。

可选的角色建议
选「角色待核对」示例，点「网络角色」→「AI 辅助」。保持示例未编辑，
点「载入原答」可离线回放 Codex GPT-6 开发宿主的原答。
点「校验并列出建议」后，仍须对照本板原图逐项核对，确认后才会应用。
匿名提示保留部分网名线索。复制到外部模型前，请逐项检查内容和授权范围。
完整网表和报告可能含设计信息。

源码、说明与许可
https://github.com/hhyy-yy/boardwire
原创代码和说明按 MIT 许可发布，见 LICENSE。第三方器件资料及商标归原权利人所有。
"""

# Check for accidental machine paths without printing any private match.
LOCAL_PATH = re.compile(
    r"(?<![\w])(?:[A-Za-z]:[\\/]|file://|/(?:Users|home|tmp|mnt|private/var)/)",
    re.IGNORECASE,
)


def checked_path(name, *, allow_missing=False):
    path = ROOT / name
    if path.resolve() != path or path.is_symlink():
        raise ValueError(f"Redirected path: {name}")
    if not (allow_missing and not path.exists()):
        if not path.is_file() or path.stat().st_nlink != 1:
            raise ValueError(f"Missing or non-regular file: {name}")
    return path


def content(name):
    if name == GUIDE:
        return QUICK_START.replace("\n", "\r\n").encode("utf-8-sig")
    data = checked_path(name).read_bytes()
    if not data or LOCAL_PATH.search(data.decode("utf-8-sig")):
        raise ValueError(f"Empty input or local path in {name}")
    return data


def build():
    stream = BytesIO()
    with ZipFile(stream, "w") as archive:
        for name in MEMBERS:
            # Stored entries avoid changes between zlib versions. ZipInfo keeps
            # checkout times, OS-specific attributes and local paths out.
            info = ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            info.compress_type = ZIP_STORED
            archive.writestr(info, content(name))
    return stream.getvalue()


def save(path, data):
    path.parent.mkdir(exist_ok=True)
    if path.exists() and path.stat().st_size == len(data) and path.read_bytes() == data:
        return
    handle = NamedTemporaryFile(dir=path.parent, prefix=".fleet-", delete=False)
    temp = Path(handle.name)
    try:
        with handle:
            handle.write(data)
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--check", action="store_true", help="Compare the entire ZIP without writing")
    args = parser.parse_args()
    path = checked_path(OUTPUT, allow_missing=not args.check)
    data = build()
    if not args.check:
        save(path, data)
    if path.stat().st_size != len(data) or path.read_bytes() != data:
        raise ValueError(f"{OUTPUT} differs from the reproducible build")
    print(f"Verified {OUTPUT} ({len(MEMBERS)} files, {len(data)} bytes)")
    print(f"SHA256 {sha256(data).hexdigest()}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, UnicodeError):
        sys.exit("BoardWire package error: verify file availability, UTF-8 encoding and output location")
    except ValueError as error:
        sys.exit(f"BoardWire package error: {error}")
