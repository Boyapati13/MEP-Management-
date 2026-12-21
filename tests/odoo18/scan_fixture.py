"""Generate the image-only document used by the local OCR browser regression."""
from PIL import Image, ImageDraw, ImageFont

image = Image.new("RGB", (1800, 2300), "white")
font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 48)
draw = ImageDraw.Draw(image)
lines = [
    "Project name: Harbour Works",
    "Client: Example Company",
    "Location: North Site",
    "Start date: 2031-02-13",
    "End date: 2031-04-15",
    "Contract value: EUR 45000",
]
for index, line in enumerate(lines):
    draw.text((120, 120 + 110 * index), line, fill="black", font=font)
image.save("/tmp/ocr-test.pdf", resolution=200)
