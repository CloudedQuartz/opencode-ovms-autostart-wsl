import os
import subprocess

# Pull the original Qwen3-Embedding-0.6B model
model_id = "Qwen/Qwen3-Embedding-0.6B"
output_dir = r"C:\Users\ayanp\LocalDocuments\ovms\models\Qwen\Qwen3-Embedding-0.6B-ov-static"

# Use optimum-cli to export with static shape and int4 quantization
cmd = [
    r"C:\Users\ayanp\LocalDocuments\ovms\python\python.exe", "-m", "optimum-cli", "export", "openvino",
    "--model", model_id,
    "--task", "feature-extraction",
    "--weight-format", "int4",
    "--sequence-length", "512",
    "--trust-remote-code",
    output_dir
]

print("Running:", " ".join(cmd))
result = subprocess.run(cmd, capture_output=True, text=True)
print("STDOUT:", result.stdout)
print("STDERR:", result.stderr)
print("Return code:", result.returncode)