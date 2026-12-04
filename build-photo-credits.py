"""Build public/menu-photos/credits.html from the real Wikimedia metadata.

Each menu photo is a Commons file, and Commons records who made it and under what
licence. Guessing those would be wrong, so this reads them from the API:

    python build-photo-credits.py

It writes the credits page the customer menu links to. Run it after changing any
photo in fetch-photo-files.py.
"""
import json
import re
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).parent
TARGET = ROOT / "public" / "menu-photos" / "credits.html"
UA = {"User-Agent": "FoodleCourseworkDemo/1.0 (IMS552 student project)"}

# photo key -> Commons file title, matching fetch-photo-files.py plus the five
# originals that shipped with the project
PHOTOS = {
    "barley-ais": "Boricha (barley tea).jpg",
    "cafe-latte": "Caffe_Latte_cup.jpg",
    "cafe-mocha": "Mocha coffee.jpg",
    "kopi-susu": "Segelas kopi susu di Pangkalpinang Oktober 2022.jpg",
    "kuih-ketayap": "Indonesian Food, Dadar Gulung Cake.jpg",
    "kuih-lapis": "Kue Lapis.jpg",
    "seri-muka": "Seri_Muka_in_Malaysia.jpg",
    "limau-ais": "Koh Mak, Thailand, Lime juice with ice, Lemonade, Limeade.jpg",
    "long-black": "Long black - Cafe Coho 2025-10-30.jpg",
    "mee-goreng": "Mee Goreng Tuaran bj.jpg",
    "nasi-lemak": "Nasi_lemak.jpg",
    "onde-onde": "Onde-onde.jpg",
    "pandan-cake": "A Pandan Cake.jpg",
    "roti-bakar": "Roti bakar rasa strawberry lan coklat.jpg",
    "roti-bawang": "Roti telur bawang planta.jpg",
    "roti-canai": "Malaysian_Roti_Canai.jpg",
    "roti-pisang": "Pisang Goreng.jpg",
    "roti-telur": "Roti Canai Celaru.jpg",
    "teh-tarik": "Teh_tarik.jpg",
    "milo-ais": "Iced Milo.jpg",
    "air-suam": "Glass of cold mineral water.jpg",
}

# what the picture actually shows, so the credit line is readable
LABELS = {
    "barley-ais": "Barley Ais",
    "cafe-latte": "Cafe Latte",
    "cafe-mocha": "Cafe Mocha",
    "kopi-susu": "Kopi Susu",
    "kuih-ketayap": "Kuih Ketayap",
    "kuih-lapis": "Kuih Lapis",
    "seri-muka": "Kuih Seri Muka",
    "limau-ais": "Limau Ais",
    "long-black": "Long Black",
    "mee-goreng": "Mee Goreng",
    "nasi-lemak": "Nasi Lemak Ayam",
    "onde-onde": "Onde-Onde",
    "pandan-cake": "Pandan Cake Slice",
    "roti-bakar": "Roti Bakar",
    "roti-bawang": "Roti Bawang",
    "roti-canai": "Roti Canai",
    "roti-pisang": "Roti Pisang",
    "roti-telur": "Roti Telur",
    "teh-tarik": "Teh Tarik",
    "milo-ais": "Milo Ais",
    "air-suam": "Air Suam",
}

LICENCE_URL = {
    "CC0": "https://creativecommons.org/publicdomain/zero/1.0/",
    "Public domain": "https://en.wikipedia.org/wiki/Public_domain",
    "CC BY 1.0": "https://creativecommons.org/licenses/by/1.0/",
    "CC BY 2.0": "https://creativecommons.org/licenses/by/2.0/",
    "CC BY 2.5": "https://creativecommons.org/licenses/by/2.5/",
    "CC BY 3.0": "https://creativecommons.org/licenses/by/3.0/",
    "CC BY 4.0": "https://creativecommons.org/licenses/by/4.0/",
    "CC BY-SA 1.0": "https://creativecommons.org/licenses/by-sa/1.0/",
    "CC BY-SA 2.0": "https://creativecommons.org/licenses/by-sa/2.0/",
    "CC BY-SA 2.5": "https://creativecommons.org/licenses/by-sa/2.5/",
    "CC BY-SA 3.0": "https://creativecommons.org/licenses/by-sa/3.0/",
    "CC BY-SA 4.0": "https://creativecommons.org/licenses/by-sa/4.0/",
}


def fold(title):
    """A comparable form of a Commons file title."""
    return title.replace("_", " ").strip().casefold()


def meta_batch(titles):
    """Ask Commons for author and licence of up to 50 files in one request."""
    query = "|".join("File:" + t for t in titles)
    url = (
        "https://commons.wikimedia.org/w/api.php?action=query&format=json"
        "&titles=%s&prop=imageinfo&iiprop=extmetadata|url"
        % urllib.parse.quote(query)
    )
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=40) as r:
        data = json.load(r)

    found = {}
    for page in data.get("query", {}).get("pages", {}).values():
        # Commons normalises underscores to spaces and may change the first letter,
        # so match on a folded form rather than the exact string we sent
        title = page.get("title", "")[5:]  # strip the "File:" prefix
        if "imageinfo" not in page:
            found[fold(title)] = None
            continue
        info = page["imageinfo"][0]
        md = info.get("extmetadata", {})

        def field(name):
            value = md.get(name, {}).get("value", "")
            if "<" in value:
                value = re.sub(r"<[^>]+>", "", value)
            return value.strip()

        found[fold(title)] = {
            "author": field("Artist") or "Unknown",
            "licence": field("LicenseShortName") or "See the file page",
            "page": info.get("descriptionurl")
                or "https://commons.wikimedia.org/wiki/File:" + urllib.parse.quote(title),
        }
    return found


def main():
    rows = []
    titles = list(PHOTOS.values())
    found = {}
    # one request covers all 21 files; retry with a pause if Commons says slow down
    for attempt in range(4):
        try:
            found = meta_batch(titles)
            break
        except Exception as e:
            wait = 15 * (attempt + 1)
            print(f"batch failed ({e}); waiting {wait}s")
            time.sleep(wait)

    for key, title in PHOTOS.items():
        m = found.get(fold(title))
        if not m:
            print(f"MISS {key}: {title}")
            rows.append((LABELS[key], key, None))
            continue
        print(f"ok   {key}: {m['licence']} — {m['author'][:40]}")
        rows.append((LABELS[key], key, m))

    items = []
    for label, key, m in sorted(rows, key=lambda r: r[0]):
        if not m:
            continue
        lic = m["licence"]
        lic_url = next((u for k, u in LICENCE_URL.items() if lic.startswith(k)), None)
        lic_html = f'<a href="{lic_url}">{lic}</a>' if lic_url else lic
        items.append(
            f'<li><b>{label}</b> — <a href="{m["page"]}">{m["author"]}</a>, {lic_html}.</li>'
        )

    html = f"""<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Foodle photo credits</title>
<style>
body{{max-width:720px;margin:2rem auto;padding:0 1rem;background:#f2f4f7;color:#15181d;
     font:1rem/1.7 -apple-system,"Segoe UI",system-ui,sans-serif}}
h1{{font-size:1.4rem}} a{{color:#b8432f}}
li{{margin:0 0 .5rem}} .note{{color:#667085;font-size:.92rem}}
</style>
<main>
<h1>Menu photo credits</h1>
<p class="note">Reference photographs, not exact servings. Images are cropped and
recompressed for display. Every photo comes from Wikimedia Commons and keeps the
licence recorded there.</p>
<ul>
{chr(10).join(items)}
</ul>
<p class="note">{len(items)} photographs. Built from the Commons API by
<code>build-photo-credits.py</code>.</p>
<a href="/order">Back to Foodle</a>
</main></html>
"""
    TARGET.write_text(html, encoding="utf-8")
    print(f"\nwrote {TARGET} with {len(items)} credits")


if __name__ == "__main__":
    main()
