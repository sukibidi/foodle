from pathlib import Path
from urllib.parse import quote
from urllib.request import Request, urlopen
from hashlib import md5
from io import BytesIO
from PIL import Image, ImageOps

photos = {'roti-canai':'Malaysian_Roti_Canai.jpg','teh-tarik':'Teh_tarik.jpg','cafe-latte':'Caffe_Latte_cup.jpg','kuih-lapis':'Kuih_Lapis_(_Malaysia_dessert_).jpg','seri-muka':'Seri_Muka_in_Malaysia.jpg','nasi-lemak':'Nasi_lemak.jpg'}
folder=Path(__file__).parent/'public'/'menu-photos'
folder.mkdir(exist_ok=True)
for key,name in photos.items():
 h=md5(name.encode()).hexdigest()
 if (folder/f'{key}.jpg').exists(): continue
 for size in (960,330,500):
  url=f'https://upload.wikimedia.org/wikipedia/commons/thumb/{h[0]}/{h[:2]}/{quote(name)}/{size}px-{quote(name)}'
  try:
   with urlopen(Request(url,headers={'User-Agent':'Mozilla/5.0'}),timeout=5) as r:
    im=ImageOps.exif_transpose(Image.open(BytesIO(r.read()))).convert('RGB')
   im.thumbnail((840,840)); im.save(folder/f'{key}.jpg',quality=83,optimize=True)
   print(key,im.size); break
  except Exception as e: print(key,size,e)
