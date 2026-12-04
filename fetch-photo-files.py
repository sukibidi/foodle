"""Download specific Wikimedia Commons files by exact title.

Slower and more deliberate than a search: every file is named, so each photo can
be checked against the dish it is meant to show. Titles are the ones confirmed by
looking at the contact sheet.

    python fetch-photo-files.py                 fetch all missing
    python fetch-photo-files.py barley-ais      fetch one
"""
import json
import sys
import time
import urllib.parse
import urllib.request
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageOps

FOLDER = Path(__file__).parent / "public" / "menu-photos"
UA = {"User-Agent": "FoodleCourseworkDemo/1.0 (IMS552 student project)"}

# key -> exact Commons file title, chosen by eye from search results
FILES = {
    # an iced barley drink is hard to find on Commons; a glass of iced barley
    # water from a Malaysian source is the honest closest thing
    "barley-ais": "Boricha (barley tea).jpg",
    "limau-ais": "Koh Mak, Thailand, Lime juice with ice, Lemonade, Limeade.jpg",
    "onde-onde": "Onde-onde.jpg",
    "roti-pisang": "Pisang Goreng.jpg",
    "kopi-susu": "Segelas kopi susu di Pangkalpinang Oktober 2022.jpg",
    "kuih-lapis": "Kue Lapis.jpg",
    "roti-telur": "Roti Canai Celaru.jpg",
    "air-suam": "Glass of cold mineral water.jpg",
    "milo-ais": "Iced Milo.jpg",
}


def info_for(title):
    """Resolve a file title to a thumbnail URL and its size."""
    url = (
        "https://commons.wikimedia.org/w/api.php?action=query&format=json"
        "&titles=File:%s&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=900"
        % urllib.parse.quote(title)
    )
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=20) as r:
        data = json.load(r)
    for page in data.get("query", {}).get("pages", {}).values():
        if "imageinfo" not in page:
            return None
        info = page["imageinfo"][0]
        return {
            "title": page["title"],
            "width": info.get("width", 0),
            "height": info.get("height", 0),
            "thumb": info.get("thumburl") or info.get("url"),
            "mime": info.get("mime"),
        }
    return None


def search_first(term, min_w=500, min_h=320):
    """Fallback: take the largest usable hit for a phrase."""
    url = (
        "https://commons.wikimedia.org/w/api.php?action=query&format=json"
        "&generator=search&gsrnamespace=6&gsrlimit=8"
        "&gsrsearch=%s&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=900"
        % urllib.parse.quote("filetype:bitmap " + term)
    )
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=20) as r:
        data = json.load(r)
    cands = []
    for page in data.get("query", {}).get("pages", {}).values():
        info = page.get("imageinfo", [{}])[0]
        if info.get("mime") not in ("image/jpeg", "image/png"):
            continue
        if info.get("width", 0) < min_w or info.get("height", 0) < min_h:
            continue
        cands.append({
            "title": page["title"],
            "width": info["width"],
            "height": info["height"],
            "thumb": info.get("thumburl") or info.get("url"),
        })
    cands.sort(key=lambda c: c["width"] * c["height"], reverse=True)
    return cands[0] if cands else None


def save(raw, key):
    im = ImageOps.exif_transpose(Image.open(BytesIO(raw))).convert("RGB")
    target = 16 / 10
    w, h = im.size
    if w / h > target:
        new_w = int(h * target)
        im = im.crop(((w - new_w) // 2, 0, (w + new_w) // 2, h))
    else:
        new_h = int(w / target)
        top = max(0, (h - new_h) // 3)
        im = im.crop((0, top, w, top + new_h))
    im = im.resize((820, 512), Image.LANCZOS)
    out = FOLDER / f"{key}.jpg"
    im.save(out, quality=84, optimize=True)
    return out.stat().st_size


def main():
    FOLDER.mkdir(parents=True, exist_ok=True)
    wanted = [a for a in sys.argv[1:] if not a.startswith("--")] or list(FILES)

    for key in wanted:
        title = FILES.get(key)
        if not title:
            print(f"skip   {key} (no file listed)")
            continue
        out = FOLDER / f"{key}.jpg"
        if out.exists() and "--force" not in sys.argv:
            print(f"keep   {key} (rename it first to replace)")
            continue

        print(f"get    {key} <- {title}")
        try:
            info = info_for(title)
        except Exception as e:
            print(f"FAIL   {key}: lookup {e}")
            time.sleep(3)
            continue

        if not info:
            print(f"MISS   {key}: no such file on Commons")
            time.sleep(2)
            continue

        try:
            with urllib.request.urlopen(urllib.request.Request(info["thumb"], headers=UA), timeout=30) as r:
                raw = r.read()
            size = save(raw, key)
            print(f"ok     {key} ({size // 1024} KB, {info['width']}x{info['height']} source)")
        except Exception as e:
            print(f"FAIL   {key}: {e}")

        # be a polite client: one request per second at most
        time.sleep(2)


if __name__ == "__main__":
    main()
