import os
import subprocess
import modal

app = modal.App("photon-vllm-server")

hf_cache = modal.Volume.from_name("hf-cache", create_if_missing=True)

image = (
    modal.Image.debian_slim(python_version="3.11")
    .pip_install("vllm>=0.6.0", "huggingface_hub[hf_transfer]")
    .env({"HF_HUB_ENABLE_HF_TRANSFER": "1"})
)

MODEL_NAME = "Qwen/Qwen2.5-14B-Instruct-AWQ"

@app.function(
    image=image,
    gpu="T4",
    secrets=[modal.Secret.from_name("photon_vllm_secret")],
    volumes={"/root/.cache/huggingface": hf_cache},
    scaledown_window=300,
    timeout=1800,
)
@modal.web_server(port=8000, startup_timeout=600)
def serve():
    api_key = os.environ["VLLM_API_KEY"]
    cmd = [
        "vllm",
        "serve",
        MODEL_NAME,
        "--host", "0.0.0.0",
        "--port", "8000",
        "--quantization", "awq",
        "--dtype", "half",
        "--max-model-len", "4096",
        "--gpu-memory-utilization", "0.90",
        "--api-key", api_key,
    ]
    subprocess.Popen(cmd)
