# 为便携版统一子进程输出编码，避免系统代码页影响中文日志
import sys
from pathlib import Path

sys.dont_write_bytecode = True
# 隔离模式不自动添加脚本所在目录，把项目自己的工具模块加入查找路径
sys.path.append(str(Path(sys.executable).resolve().parents[2] / "app" / "脚本"))
for stream in (sys.stdout, sys.stderr):
    if stream is not None and hasattr(stream, "reconfigure"):
        stream.reconfigure(encoding="utf-8", errors="backslashreplace")
