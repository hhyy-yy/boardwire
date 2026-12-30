"""Prepare a static BoardWire site in a new directory, including small seekable video fragments.

python tools/build-site.py path/to/new-output [--ffmpeg path/to/ffmpeg]
Requires FFmpeg with libx264. The downloadable master stays unchanged.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
MASTER = ROOT / 'docs' / 'BoardWire-2-demo.mp4'
ASSETS = {
    'BoardWire-2.html':'index.html',
    'docs/demo.html':'demo.html',
    'docs/BoardWire-2-demo.mp4':'BoardWire-2-demo.mp4',
    'docs/BoardWire-2.zh-CN.srt':'BoardWire-2.zh-CN.srt',
    'docs/images/boardwire-2-cover.png':'images/boardwire-2-cover.png',
    'downloads/BoardWire-2.0.0.zip':'BoardWire-2.0.0.zip',
}


def uint(raw):
    return int.from_bytes(raw, 'big')


def boxes(data):
    offset = 0
    while offset < len(data):
        size = uint(data[offset:offset+4])
        if size < 8 or offset+size > len(data):
            raise ValueError('Invalid fragment size')
        yield data[offset+4:offset+8], data[offset:offset+size]
        offset += size


def child(data, key):
    return next(part[8:] for k,part in boxes(data) if k == key)


def segment(data, target, seconds):
    target.mkdir()
    meta = []
    init = bytearray()
    start = part = codec = None
    for kind, raw in boxes(data):
        if kind in (b'ftyp',b'moov'):
            init.extend(raw)
            if kind == b'moov':
                avcc = raw.index(b'avcC')
                codec = 'avc1.'+raw[avcc+5:avcc+8].hex().upper()
                if avcc < 8 or raw[avcc+4] != 1:
                    raise ValueError('H.264 config expected')
        elif kind == b'moof':
            if part is not None:
                raise ValueError('Missing mdat')
            tfdt = child(child(raw[8:], b'traf'), b'tfdt')
            start = uint(tfdt[4:12] if tfdt[0] else tfdt[4:8])/25000
            part = raw
        elif kind == b'mdat':
            if part is None or start is None or not 0 <= start < seconds:
                raise ValueError('Unexpected media data')
            block = part+raw
            name = f'clip-{len(meta):02}-{hashlib.sha256(block).hexdigest()[:10]}.mp4'
            (target/name).write_bytes(block)
            meta.append([start, name])
            start = part = None
        elif kind != b'mfra':
            raise ValueError('Unexpected box ' + str(kind))
    if not meta or meta[0][0] != 0 or part or not codec:
        raise ValueError('Incomplete stream')
    ends = [row[0] for row in meta[1:]]+[seconds]
    if any(not 0 < b-a[0] <= 3.001 for a,b in zip(meta,ends)):
        raise ValueError('Unexpected segment duration')
    init_name = 'init-'+hashlib.sha256(init).hexdigest()[:10]+'.mp4'
    (target/init_name).write_bytes(init)
    manifest = dict(codec=codec,duration=seconds,init=init_name,parts=meta)
    (target/'index.json').write_bytes((json.dumps(manifest,separators=(',',':'))+'\n').encode())
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('out', type=Path)
    parser.add_argument('--ffmpeg', default='ffmpeg')
    args = parser.parse_args()
    out = args.out.resolve()
    if out.exists():
        parser.error('Please use a new output directory')
    page = (ROOT/'docs/demo.html').read_text(encoding='utf-8')
    breaks = re.findall(r'data-at="([0-9.]+)"',page)
    if len(breaks)!=8 or float(breaks[0])!=0:
        raise ValueError('Expected the eight demo chapters')
    with tempfile.TemporaryDirectory(prefix='boardwire-film-') as scratch:
        local = Path(scratch)/'stream.mp4'
        subprocess.run([
            args.ffmpeg,'-hide_banner','-loglevel','error','-nostdin','-i',str(MASTER),
            '-map','0:v:0','-an','-vf','scale=1280:720:flags=lanczos,format=yuv420p',
            '-c:v','libx264','-preset','slow','-crf','24','-threads','4',
            '-bf','0','-g','75','-sc_threshold','0','-force_key_frames',','.join(breaks[1:]),
            '-video_track_timescale','25000','-movflags','+frag_keyframe+empty_moov+default_base_moof',
            '-map_metadata','-1',str(local)],check=True)
        # Decode the entire generated track and get its exact length in 25 fps frames.
        probe = subprocess.run([args.ffmpeg,'-v','error','-xerror','-nostdin','-progress','pipe:1',
                                '-i',str(local),'-f','null','-'],check=True,stdout=subprocess.PIPE)
        count = int(re.findall(rb'(?m)^frame=(\d+)',probe.stdout)[-1])
        if count!=3144:
            raise ValueError('Unexpected master length')
        out.mkdir(parents=True)
        for original, dest in ASSETS.items():
            file = out/dest
            file.parent.mkdir(exist_ok=True)
            data = (ROOT/original).read_bytes()
            if file.suffix in ('.html','.srt'):
                data = data.replace(b'\r\n',b'\n')
            file.write_bytes(data)
        manifest=segment(local.read_bytes(),out/'stream',count/25)
        if not set(map(float,breaks)).issubset({v[0] for v in manifest['parts']}):
            raise ValueError('A chapter lacks an exact seek point')
        print('Static site ready.',len(manifest['parts']),'fragments,',manifest['codec'],
              local.stat().st_size,'stream bytes. Master preserved.')


if __name__ == '__main__':
    main()
