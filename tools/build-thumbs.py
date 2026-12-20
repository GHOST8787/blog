"""列表頁卡片封面的縮圖。

articles.html／projects.html（中英四頁）的卡片封面顯示寬度最多約 400px，
直接載文章內的原圖一頁要多下載好幾 MB。這支把四份清單（data/*.json、en/data/*.json）
用到的點陣封面縮成寬 720px 的 webp，放在 PNG/thumb/<原檔名>.webp；列表頁照這個檔名規則取用，
第一張精選卡與 SVG 封面仍用原圖。

  python tools/build-thumbs.py          產生缺的或來源較新的縮圖（換了封面圖之後跑）
  python tools/build-thumbs.py --check  只檢查，有缺就 exit 1（pnpm lint 會跑）
"""
import json
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "PNG" / "thumb"
WIDTH = 720
RASTER = {".webp", ".png", ".jpg", ".jpeg"}


def covers():
    found = set()
    for rel in ("data/articles.json", "data/projects.json", "en/data/articles.json", "en/data/projects.json"):
        for entry in json.loads((ROOT / rel).read_text(encoding="utf-8")):
            for src in (entry.get("cover"), (entry.get("card") or {}).get("img")):
                if not src:
                    continue
                src = src[3:] if src.startswith("../") else src
                path = ROOT / src
                if path.suffix.lower() in RASTER and path.parent == ROOT / "PNG":
                    found.add(path)
    return sorted(found)


def main():
    check = "--check" in sys.argv
    missing, made, before, after = [], 0, 0, 0
    for src in covers():
        if not src.exists():
            print(f"封面圖不存在：{src.relative_to(ROOT)}")
            missing.append(src)
            continue
        dst = OUT / (src.stem + ".webp")
        # --check 只看縮圖在不在（git checkout 會改檔案時間，不能拿時間判斷）；實際產生時來源較新就重做
        fresh = dst.exists() and (check or dst.stat().st_mtime >= src.stat().st_mtime)
        if not fresh:
            if check:
                missing.append(src)
                continue
            OUT.mkdir(exist_ok=True)
            im = Image.open(src)
            im = im.convert("RGBA" if im.mode in ("RGBA", "LA", "P") else "RGB")
            if im.width > WIDTH:
                im = im.resize((WIDTH, round(im.height * WIDTH / im.width)), Image.LANCZOS)
            im.save(dst, "WEBP", quality=80, method=6)
            made += 1
        before += src.stat().st_size
        after += dst.stat().st_size
    total = len(covers())
    if check and missing:
        print(f"縮圖缺 {len(missing)} 張（共 {total} 張封面）：" + "、".join(p.name for p in missing[:10]))
        print("跑 pnpm run build:thumbs 補上")
        sys.exit(1)
    print(f"封面 {total} 張，本次產生 {made} 張；原圖合計 {before // 1024} KB → 縮圖合計 {after // 1024} KB")
    if missing:
        sys.exit(1)


if __name__ == "__main__":
    main()
