# 按DirectML使用的DXGI顺序列出Windows物理显卡，优先尝试独立显存较多的设备
import ctypes as ct
import sys
from uuid import UUID


class AdapterInfo(ct.Structure):
    """与Windows的DXGI_ADAPTER_DESC1结构保持相同的字段长度和顺序"""

    _fields_ = [
        ("name", ct.c_wchar * 128), ("vendor", ct.c_uint32), ("device", ct.c_uint32),
        ("subsystem", ct.c_uint32), ("revision", ct.c_uint32), ("vram", ct.c_size_t),
        ("system", ct.c_size_t), ("shared", ct.c_size_t), ("luid", ct.c_uint32 * 2), ("flags", ct.c_uint32)
    ]


# obj为DXGI接口指针，slot为Windows SDK定义的虚表序号，types为后续参数的类型
def _method(obj, slot, *types):
    table = ct.cast(obj, ct.POINTER(ct.POINTER(ct.c_void_p))).contents
    return ct.WINFUNCTYPE(ct.c_long, ct.c_void_p, *types)(table[slot])


# 返回的编号始终是原始适配器编号，设备排序不能改变传给DirectML的编号
def adapters():
    if sys.platform != "win32":
        return []
    factory = ct.c_void_p()
    identity = UUID("770aae78-f26f-4dba-a829-253c83d1b387").bytes_le
    dxgi = ct.WinDLL("dxgi", winmode=0x800)
    create = dxgi.CreateDXGIFactory1
    create.argtypes = [ct.c_void_p, ct.POINTER(ct.c_void_p)]
    create.restype = ct.c_long
    if create(identity, ct.byref(factory)) < 0:
        return []
    cards = []
    try:
        # IDXGIFactory1.EnumAdapters1枚举顺序与DirectML的device_id对应
        enum = _method(factory, 12, ct.c_uint32, ct.POINTER(ct.c_void_p))
        index = 0
        while True:
            adapter = ct.c_void_p()
            if enum(factory, index, ct.byref(adapter)) < 0:
                break
            try:
                desc = AdapterInfo()
                read = _method(adapter, 10, ct.POINTER(AdapterInfo))
                # DXGI_ADAPTER_FLAG_SOFTWARE标志位为2，排除Windows软件渲染器
                if read(adapter, ct.byref(desc)) >= 0 and not desc.flags & 2:
                    cards.append({"index": index, "name": desc.name, "vram": desc.vram // 1048576})
            finally:
                _method(adapter, 2)(adapter)
            index += 1
    finally:
        _method(factory, 2)(factory)
    return sorted(cards, key=lambda card: card["vram"], reverse=True)
