"""
Convert Qwen3-Embedding-0.6B to OpenVINO with static shape (512)
"""
import os
import subprocess

# First let's check what's available
print("Checking available tools...")

# Use optimum-cli to export with static shape
model_id = "Qwen/Qwen3-Embedding-0.6B"
output_dir = r"C:\Users\ayanp\LocalDocuments\ovms\models\Qwen\Qwen3-Embedding-0.6B-ov-static"

# Create output dir if needed
os.makedirs(output_dir, exist_ok=True)

# Try using python API directly
cmd = r"""
import os
from optimum.intel.openvino import OVModelForFeatureExtraction
from transformers import AutoTokenizer

model_id = "Qwen/Qwen3-Embedding-0.6B"
output_dir = r"C:\Users\ayanp\LocalDocuments\ovms\models\Qwen\Qwen3-Embedding-0.6B-ov-static"

print(f"Converting {model_id}...")

model = OVModelForFeatureExtraction.from_pretrained(
    model_id,
    export=True,
    tokenizer=model_id,
    sequence_length=512,
    trust_remote_code=True,
)

model.save_pretrained(output_dir)
print(f"Saved to {output_dir}")
"""

# Write to a temp file and run
temp_script = r"C:\Users\ayanp\LocalDocuments\ovms\convert_temp.py"
with open(temp_script, "w") as f:
    f.write(cmd)

result = subprocess.run(
    [r"C:\Users\ayanp\LocalDocuments\ovms\python\python.exe", temp_script],
    capture_output=True,
    text=True,
    shell=True
)

print("STDOUT:", result.stdout)
print("STDERR:", result.stderr)
print("Return code:", result.returncode)