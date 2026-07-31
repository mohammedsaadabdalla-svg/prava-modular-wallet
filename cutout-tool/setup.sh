#!/usr/bin/env bash
set -e

cd "$(dirname "$0")"

echo "=== cutout-tool setup ==="

# deps
if command -v apt &>/dev/null; then
    echo "[1] installing system deps..."
    sudo apt update -qq && sudo apt install -y -qq python3 python3-pip 2>/dev/null || true
fi

echo "[2] installing Python packages..."
pip3 install --quiet --break-system-packages onnxruntime numpy Pillow 2>/dev/null || \
pip3 install --quiet onnxruntime numpy Pillow 2>/dev/null || {
    python3 -m venv venv
    ./venv/bin/pip install --quiet onnxruntime numpy Pillow
    alias pip3=./venv/bin/pip
    alias python3=./venv/bin/python3
    echo "  (using venv)"
}

# model
echo "[3] downloading model..."
python3 download_model.py

# cli alias
if [ -f cutout.py ]; then
    chmod +x cutout.py
    echo ""
    echo "done! usage:"
    echo "  ./cutout.py input.jpg -o output.png"
    echo "  ./cutout.py input.jpg              → input_cutout.png"
    echo "  ./cutout.py *.jpg --dir ./cutouts"
fi
