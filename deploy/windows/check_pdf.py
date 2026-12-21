"""Run inside the installed Odoo shell with the local patched renderer."""
from io import BytesIO

from lxml import etree
from pypdf import PdfReader


def render(label):
    template = etree.fromstring(b'<html><body><p t-out="label"/></body></html>')
    return str(env["ir.qweb"]._render(template, {"label": label}))


pdf = env["ir.actions.report"]._run_wkhtmltopdf(
    [render("FieldHubBody")],
    header=render("FieldHubHeader"),
    footer=render("FieldHubFooter"),
)
text = "".join(PdfReader(BytesIO(pdf)).pages[0].extract_text().split())
for expected in ("FieldHubHeader", "FieldHubBody", "FieldHubFooter"):
    if expected not in text:
        raise RuntimeError("Missing QWeb content: " + expected)
