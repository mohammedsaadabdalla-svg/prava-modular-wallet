#!/usr/bin/env python3
"""Download BRIA RMBG v1.4 model (168 MB)."""

import urllib.request
import os

MODEL_DIR = os.path.dirname(os.path.abspath(__file__))
MODEL_PATH = os.path.join(MODEL_DIR, 'model.onnx')
MODEL_URL = 'https://huggingface.co/briaai/RMBG-1.4/resolve/main/onnx/model.onnx'


def download():
    if os.path.exists(MODEL_PATH):
        size = os.path.getsize(MODEL_PATH) / (1024 * 1024)
        print(f'model exists ({size:.0f} MB) at {MODEL_PATH}')
        return True

    print(f'downloading BRIA RMBG 1.4...')
    print(f'  from: {MODEL_URL}')
    print(f'  to:   {MODEL_PATH}')
    try:
        urllib.request.urlretrieve(MODEL_URL, MODEL_PATH)
        size = os.path.getsize(MODEL_PATH) / (1024 * 1024)
        print(f'  done ({size:.0f} MB)')
        return True
    except Exception as e:
        print(f'  error: {e}')
        return False


if __name__ == '__main__':
    download()
