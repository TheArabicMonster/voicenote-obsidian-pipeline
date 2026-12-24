"""Lit le texte affiché sur des images (OCR local, sans service externe).

Usage : ocr.py <dossier contenant des .jpg>  →  JSON {"lines": [...]} sur stdout.
"""
import contextlib
import glob
import json
import sys

from rapidocr import RapidOCR


def main():
    # rapidocr écrit ses journaux sur stdout : on les détourne pour garder un JSON propre
    with contextlib.redirect_stdout(sys.stderr):
        ocr = RapidOCR()
        lines = {}
        for image in sorted(glob.glob(sys.argv[1] + '/*.jpg')):
            result = ocr(image)
            for text, score in zip(result.txts or [], result.scores or []):
                text = text.strip()
                if score >= 0.85 and len(text) > 2:
                    lines.setdefault(text.lower(), text)
    print(json.dumps({"lines": list(lines.values())}, ensure_ascii=False))


if __name__ == '__main__':
    main()
