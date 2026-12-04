"""Fetch a reference photo for every dish that has none.

Uses the Wikimedia Commons search API, so file names do not have to be guessed.
Each dish lists a few fallback searches; the first image that is large enough and
landscape-ish wins. Images are cropped to the 16:10 card shape used by the
picture view and saved as public/menu-photos/<key>.jpg.

    python fetch-menu-photos.py            fetch what is missing
    python fetch-menu-photos.py --list     show what would be fetched
    python fetch-menu-photos.py cafe-latte only these keys
"""
import json
import sys
import urllib.parse
import urllib.request
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageOps

FOLDER = Path(__file__).parent / "public" / "menu-photos"
UA = {"User-Agent": "FoodleCourseworkDemo/1.0 (IMS552 student project)"}

# key -> ordered list of Commons search phrases, most specific first
DISHES = {
    "barley-ais": ["barley water drink", "barley drink glass", "limau barley"],
    "cafe-latte": ["caffe latte", "latte art cup", "latte coffee"],
    "cafe-mocha": ["cafe mocha", "mocha coffee cup", "mocha latte"],
    "kopi-susu": ["kopi susu", "coffee condensed milk", "kopi tubruk"],
    "kuih-ketayap": ["kuih ketayap", "dadar gulung", "kuih dadar"],
    "limau-ais": ["lime juice glass", "iced lime drink", "limau ais"],
    "long-black": ["long black coffee", "americano coffee cup", "black coffee cup"],
    "mee-goreng": ["mee goreng", "fried noodles malaysia", "mie goreng"],
    "onde-onde": ["onde-onde", "klepon", "glutinous rice balls palm sugar"],
    "pandan-cake": ["pandan cake", "chiffon cake slice", "pandan chiffon"],
    "roti-bakar": ["roti bakar", "kaya toast", "toast kaya"],
    "roti-bawang": ["roti bawang", "onion paratha", "parotta onion"],
    "roti-pisang": ["roti pisang", "banana roti", "banana paratha"],
    "roti-telur": ["roti telur", "egg paratha", "roti canai egg"],
    "air-suam": ["glass of water", "drinking water glass", "warm water glass"],
    "milo-ais": ["milo drink", "iced chocolate drink", "milo dinosaur"],
}

MIN_WIDTH = 500
MIN_HEIGHT = 320


def search(term, limit=8):
    """Return candidate image info dicts for a Commons search phrase."""
    query = "filetype:bitmap " + term
    url = (
        "https://commons.wikimedia.org/w/api.php?action=query&format=json"
        "&generator=search&gsrnamespace=6&gsrlimit=%d"
        "&gsrsearch=%s&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=900"
        % (limit, urllib.parse.quote(query))
    )
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=20) as r:
            data = json.load(r)
    except Exception as e:
        print("   search failed:", e)
        return []
    pages = data.get("query", {}).get("pages", {})
    out = []
    for page in pages.values():
        info = page.get("imageinfo", [{}])[0]
        if info.get("mime") not in ("image/jpeg", "image/png"):
            continue
        out.append({
            "title": page.get("title", ""),
            "width": info.get("width", 0),
            "height": info.get("height", 0),
            "thumb": info.get("thumburl") or info.get("url"),
        })
    # biggest first: more pixels means a better chance of a clean crop
    out.sort(key=lambda c: c["width"] * c["height"], reverse=True)
    return out


def download(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
        return r.read()


def save(raw, key):
    im = ImageOps.exif_transpose(Image.open(BytesIO(raw))).convert("RGB")
    # a 16:10 card is the shape the picture view uses, so crop to that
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
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    only_list = "--list" in sys.argv
    wanted = args or None

    for key, terms in DISHES.items():
        if wanted and key not in wanted:
            continue
        out = FOLDER / f"{key}.jpg"
        if out.exists():
            print(f"skip   {key} (already have it)")
            continue
        if only_list:
            print(f"would fetch {key}: {' | '.join(terms)}")
            continue

        picked = None
        for term in terms:
            for cand in search(term):
                if cand["width"] < MIN_WIDTH or cand["height"] < MIN_HEIGHT:
                    continue
                ratio = cand["width"] / cand["height"]
                if ratio < 0.6:            # very tall, awkward for a card
                    continue
                picked = cand
                break
            if picked:
                break

        if not picked:
            print(f"MISS   {key}: nothing found for {terms}")
            continue

        try:
            size = save(download(picked["thumb"]), key)
        except Exception as e:
            print(f"FAIL   {key}: {e}")
            continue
        print(f"ok     {key} ({size // 1024} KB) <- {picked['title'][5:]}")


if __name__ == "__main__":
    main()
