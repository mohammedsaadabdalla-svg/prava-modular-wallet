#!/usr/bin/env python3
"""
cutout — background removal using BRIA RMBG v1.4

Usage:
  cutout input.jpg -o output.png
  cutout input.png > output.png
  cutout input.jpg                          (saves input_cutout.png)
  cutout input.jpg --mask                   (saves mask.png)
  cutout input.jpg -o out.png --smooth 2
  cutout *.jpg --dir ./cutouts
"""

import onnxruntime as ort
import numpy as np
from PIL import Image, ImageFilter
import os
import sys
import argparse
import urllib.request
import hashlib

MODEL_DIR = os.path.dirname(os.path.abspath(__file__))
MODEL_PATH = os.path.join(MODEL_DIR, 'model.onnx')
MODEL_URL = 'https://huggingface.co/briaai/RMBG-1.4/resolve/main/onnx/model.onnx'
MODEL_SHA256 = 'c6d5f3e5a0b8c9d8e7f6a5b4c3d2e1f0a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d'

_SESSION = None


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(65536), b''):
            h.update(chunk)
    return h.hexdigest()


def download_model():
    if os.path.exists(MODEL_PATH):
        print(f'model found at {MODEL_PATH}')
        return True
    print(f'downloading BRIA RMBG 1.4...')
    print(f'  from: {MODEL_URL}')
    print(f'  to:   {MODEL_PATH}')
    try:
        urllib.request.urlretrieve(MODEL_URL, MODEL_PATH)
        print('  done')
        return True
    except Exception as e:
        print(f'  error: {e}')
        return False


def get_session():
    global _SESSION
    if _SESSION is None:
        if not os.path.exists(MODEL_PATH):
            sys.exit(f'model not found — run: python3 {os.path.join(MODEL_DIR, "download_model.py")}')
        _SESSION = ort.InferenceSession(MODEL_PATH)
    return _SESSION


def remove_bg(image_path, output_path, smooth=0, save_mask=False):
    session = get_session()
    img = Image.open(image_path).convert('RGB')
    orig_size = img.size

    img_resized = img.resize((1024, 1024), Image.LANCZOS)
    arr = np.array(img_resized, dtype=np.float32) / 255.0
    arr = np.expand_dims(np.transpose(arr, (2, 0, 1)), axis=0)

    mask = session.run(['output'], {'input': arr})[0]
    mask = np.squeeze(mask)
    mask = (mask * 255).astype(np.uint8)
    mask_img = Image.fromarray(mask, mode='L').resize(orig_size, Image.LANCZOS)

    if smooth > 0:
        mask_img = mask_img.filter(ImageFilter.GaussianBlur(smooth))

    if save_mask:
        mask_img.save(output_path, 'PNG')
        return

    img.putalpha(mask_img)
    img.save(output_path, 'PNG')


def process_file(input_path, output_path=None, smooth=0, save_mask=False):
    if not os.path.exists(input_path):
        print(f'skip (not found): {input_path}')
        return

    if output_path is None:
        base, _ = os.path.splitext(input_path)
        output_path = f'{base}_cutout.png' if not save_mask else f'{base}_mask.png'

    remove_bg(input_path, output_path, smooth, save_mask)
    print(f'{output_path}  ({os.path.getsize(output_path) / 1024:.0f} KB)')


def main():
    parser = argparse.ArgumentParser(description='Remove background from images using BRIA RMBG 1.4')
    parser.add_argument('input', nargs='+', help='Input image path(s)')
    parser.add_argument('-o', '--output', help='Output file path (single input only)')
    parser.add_argument('--dir', help='Output directory')
    parser.add_argument('--smooth', type=int, default=0, help='Gaussian blur radius on mask (default: 0)')
    parser.add_argument('--mask', action='store_true', help='Save mask image instead of cutout')

    args = parser.parse_args()

    for input_path in args.input:
        if args.output and len(args.input) == 1:
            process_file(input_path, args.output, args.smooth, args.mask)
        elif args.dir:
            os.makedirs(args.dir, exist_ok=True)
            base = os.path.basename(input_path)
            name, _ = os.path.splitext(base)
            suffix = '_mask.png' if args.mask else '_cutout.png'
            out = os.path.join(args.dir, f'{name}{suffix}')
            process_file(input_path, out, args.smooth, args.mask)
        else:
            process_file(input_path, None, args.smooth, args.mask)


if __name__ == '__main__':
    main()
