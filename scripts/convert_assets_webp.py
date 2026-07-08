# -*- coding: utf-8 -*-
"""assets/ 의 PNG를 WebP로 일괄 변환한다.

사용법:  python scripts/convert_assets_webp.py [--delete-png]
  --delete-png : 변환 성공한 원본 PNG를 삭제한다 (git rm은 별도로 수행할 것)

icons/ 는 알파 포함 UI 아트라 quality 90, race_thumb/ 는 quality 85로 인코딩한다.
이미 같은 이름의 .webp가 있으면 건너뛴다.
"""
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
TARGETS = [
    (ROOT / "assets" / "icons", 90),
    (ROOT / "assets" / "race_thumb", 85),
]


def main():
    delete_png = "--delete-png" in sys.argv
    total_before = total_after = converted = skipped = failed = 0

    for folder, quality in TARGETS:
        for png in sorted(folder.glob("*.png")):
            webp = png.with_suffix(".webp")
            if webp.exists():
                skipped += 1
                continue
            try:
                with Image.open(png) as im:
                    im.save(webp, "WEBP", quality=quality, method=6)
            except Exception as e:  # noqa: BLE001
                print(f"FAIL {png.name}: {e}")
                failed += 1
                continue
            total_before += png.stat().st_size
            total_after += webp.stat().st_size
            converted += 1
            if delete_png:
                png.unlink()

    print(f"converted={converted} skipped={skipped} failed={failed}")
    if converted:
        mb = 1024 * 1024
        print(f"size: {total_before / mb:.1f}MB -> {total_after / mb:.1f}MB "
              f"({100 - total_after * 100 // max(total_before, 1)}% 절감)")


if __name__ == "__main__":
    main()
