"""Mise en page PDF des notes (français, anglais et arabe), générée en local."""
from __future__ import annotations

import re
from datetime import datetime
from pathlib import Path

from fpdf import FPDF
from fpdf.enums import XPos, YPos

FONTS_DIR = Path(__file__).resolve().parent.parent / "fonts"

BRAND = (37, 99, 235)
INK = (15, 23, 42)
MUTED = (100, 116, 139)
LINE = (229, 232, 238)

MONTHS = [
    "janvier", "février", "mars", "avril", "mai", "juin",
    "juillet", "août", "septembre", "octobre", "novembre", "décembre",
]

_ARABIC = re.compile(r"[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]")
_LETTER = re.compile(r"[^\W\d_]", re.UNICODE)
_BULLET = re.compile(r"^\s*[-•*–]\s+")


def _is_rtl(text: str) -> bool:
    letters = _LETTER.findall(text)
    return bool(letters) and len(_ARABIC.findall(text)) > len(letters) / 2


def _is_heading(line: str, following: str) -> bool:
    """Un titre de section : ligne courte, sans puce, suivie d'une puce ou sans point final."""
    if _BULLET.match(line) or len(line) > 70:
        return False
    return bool(_BULLET.match(following)) or not line.rstrip().endswith((".", "!", "?", "؟", "…"))


class _Doc(FPDF):
    def footer(self) -> None:
        self.set_y(-14)
        self.set_text_shaping(True, direction="ltr")
        self.set_font("Noto", size=8)
        self.set_text_color(*MUTED)
        self.cell(0, 6, f"ClearVoice  ·  {self.page_no()}", align="C")


def notes_pdf(title: str, heading: str, text: str) -> bytes:
    pdf = _Doc(format="A4")
    pdf.set_margins(20, 20, 20)
    pdf.set_auto_page_break(True, margin=20)
    pdf.add_font("Noto", "", FONTS_DIR / "NotoSans-Regular.ttf")
    pdf.add_font("Noto", "B", FONTS_DIR / "NotoSans-Bold.ttf")
    pdf.add_font("NotoArabic", "", FONTS_DIR / "NotoSansArabic-Regular.ttf")
    pdf.add_font("NotoArabic", "B", FONTS_DIR / "NotoSansArabic-Bold.ttf")
    pdf.set_fallback_fonts(["NotoArabic"], exact_match=False)
    pdf.set_title(title)
    pdf.set_creator("ClearVoice")
    pdf.add_page()

    def write(content: str, *, size: float, bold: bool = False, color=INK, gap: float = 0, indent: float = 0, rtl: bool | None = None):
        rtl = _is_rtl(content) if rtl is None else rtl
        # Sens d'écriture imposé : une ligne arabe reste de droite à gauche même si
        # elle commence par une puce ou contient des noms en lettres latines.
        pdf.set_text_shaping(True, direction="rtl" if rtl else "ltr")
        pdf.set_font("Noto", "B" if bold else "", size)
        pdf.set_text_color(*color)
        pdf.set_x(pdf.l_margin + (0 if rtl else indent))
        pdf.multi_cell(
            pdf.epw - indent,
            size * 0.56,
            content,
            align="R" if rtl else "L",
            new_x=XPos.LMARGIN,
            new_y=YPos.NEXT,
        )
        if gap:
            pdf.ln(gap)

    now = datetime.now()
    write(heading.upper(), size=9, bold=True, color=BRAND, gap=1.5)
    write(title, size=20, bold=True, gap=1.5)
    write(f"{now.day} {MONTHS[now.month - 1]} {now.year}", size=10, color=MUTED, gap=4)
    pdf.set_draw_color(*LINE)
    pdf.line(pdf.l_margin, pdf.get_y(), pdf.w - pdf.r_margin, pdf.get_y())
    pdf.ln(6)

    doc_rtl = _is_rtl(text)  # tout le corps suit le sens dominant du document
    lines = [line.rstrip() for line in text.replace("\r\n", "\n").split("\n")]
    for i, line in enumerate(lines):
        if not line.strip():
            pdf.ln(2.5)
            continue
        following = next((l for l in lines[i + 1 :] if l.strip()), "")
        if _BULLET.match(line):
            body = _BULLET.sub("", line)
            write(f"•  {body}", size=11, gap=1.2, indent=3, rtl=doc_rtl)
        elif _is_heading(line.strip(), following):
            pdf.ln(2)
            write(line.strip().rstrip(":").strip(), size=13, bold=True, gap=1.8, rtl=doc_rtl)
        else:
            write(line.strip(), size=11, gap=1.5, rtl=doc_rtl)

    return bytes(pdf.output())
