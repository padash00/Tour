"""Логотип для стен карты (addon/f16_ui/materials/f16): цвет и маска из фирменного PNG.
Наклейка env_decal показывает картинку повёрнутой, поэтому сохраняем её на 90° против часовой.
Запуск из корня репозитория: python addon/logo.py"""
import random
from PIL import Image, ImageChops, ImageFilter

N = 1024
OUT = "addon/f16_ui/materials/f16/"
src = Image.open("public/brand/png/f16-arena-stacked-2048.png").convert("RGBA")
src = src.crop(src.getchannel("A").getbbox())
w = int(N * 0.94)
src = src.resize((w, round(w * src.height / src.width)), Image.LANCZOS)
mask = Image.new("L", (N, N), 0)
at = ((N - src.width) // 2, (N - src.height) // 2)
mask.paste(src.getchannel("A"), at)

# F16 — почти чёрный, строка ARENA — оранжевая
color = Image.new("RGB", (N, N), (20, 21, 24))
color.paste((255, 92, 8), (0, at[1] + int(src.height * 0.78), N, N))

# потёртость краски: крупные пятна и мелкое зерно, всегда одинаковые
rnd = random.Random(16)
def noise(size, lo, hi):
    im = Image.new("L", (size, size))
    im.putdata([rnd.randint(lo, hi) for _ in range(size * size)])
    return im.resize((N, N), Image.BICUBIC)
wear = ImageChops.multiply(noise(48, 205, 255), noise(512, 190, 255)).filter(ImageFilter.GaussianBlur(0.8))
mask = ImageChops.multiply(mask, wear)

color.rotate(90).save(OUT + "logo.png")
mask.rotate(90).save(OUT + "logo_trans.png")
