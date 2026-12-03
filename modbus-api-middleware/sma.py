from __future__ import annotations

import time
from datetime import datetime, timezone

from pymodbus.client import ModbusTcpClient
from pymodbus.exceptions import ConnectionException, ModbusException


# ============================================================
# CONFIGURATION - SMA Sunny Central (SC nnnCP / SC nnnHE-20)
# ผ่าน SC-COM gateway, Modbus TCP
# อ้างอิง: SC-COM-MODBUS-TB-en-22 (SMA Modbus profile)
# ============================================================

HOST = "192.168.1.45"
PORT = 502

# Unit ID (Slave ID) ตามเอกสาร SMA:
#   1      = gateway (SC-COM)
#   2      = PV system parameters
#   3      = inverter ที่ SC-COM ติดตั้งอยู่
#   3..247 = SMA devices ทั่วไป
# จากภาพ ModbusPoll ใช้ 41 แล้วตอบกลับได้ (อยู่ในช่วง 3..247)
UNIT_ID = 45



TIMEOUT_SECONDS = 3.0
DELAY_BETWEEN_READS_SECONDS = 0.1

# ------------------------------------------------------------
# ทุกค่าเป็น Holding Register (FC03), Big-Endian (MSB word ก่อน)
# Format ตามเอกสาร SMA:
#   FIX0 = /1, FIX1 = /10, FIX2 = /100, FIX3 = /1000
#   TEMP = /10 (°C), DUR = วินาที, DT = epoch (UTC), RAW = เลขดิบ, ENUM = รหัส
#
# สาเหตุ error "02 Illegal Data Address" ใน ModbusPoll เดิม:
#   อ่านที่ address 00000 ซึ่งไม่มีใน profile; ค่าจริงอยู่ที่ 30000 ขึ้นไป
# ------------------------------------------------------------

# ---- ตารางถอดรหัส ENUM (จากเอกสาร) ----
ENUM_MODE = {
    309: "Operation (ทำงาน)",
    381: "Stop (หยุด)",
    455: "Warning (เตือน)",
    1392: "Error (ผิดพลาด)",
    1393: "Wait for PV voltage (รอแรงดัน PV)",
    1394: "Wait for AC grid (รอกริด AC)",
    1480: "Wait for electricity supplier",
    1560: "Remote shutdown active",
    2383: "Manual restart",
}
ENUM_ERROR = {
    267: "Inverter",
    1395: "DC section",
    1396: "AC grid",
}
ENUM_PRIO = {
    336: "Contact the manufacturer",
    337: "Contact the installer",
    338: "Invalid",
}
ENUM_GRISWSTT = {
    51: "Contactor closed (คอนแทกเตอร์ปิด)",
    311: "Contactor open (คอนแทกเตอร์เปิด)",
}
ENUM_DCSWSTT = {
    51: "Closed",
    311: "Open",
}
ENUM_EXCITATION = {
    1041: "Capacitive",
    1042: "Inductive",
}

# (address, count, type, fmt, name, unit, enum)
REGISTER_MAP: list[tuple[int, int, str, str, str, str, dict | None]] = [
    (30057, 2, "U32", "RAW", "Serial number", "", None),
    (30193, 2, "U32", "DT", "System time (UTC)", "", None),
    (30197, 2, "U32", "FIX0", "Event ID (current)", "", None),
    (30199, 2, "U32", "DUR", "Time until grid connection", "", None),
    (30211, 2, "U32", "ENUM", "Recommended action", "", ENUM_PRIO),
    (30217, 2, "U32", "ENUM", "Grid contactor", "", ENUM_GRISWSTT),
    (30225, 2, "U32", "FIX0", "Insulation resistance", "ohm", None),
    (30231, 2, "U32", "FIX0", "Max permanent active power", "W", None),
    (30233, 2, "U32", "FIX0", "Active power limitation (Pmax)", "W", None),
    (30241, 2, "U32", "ENUM", "Operating state", "", ENUM_MODE),
    (30243, 2, "U32", "ENUM", "Error", "", ENUM_ERROR),
    (30247, 2, "U32", "FIX0", "Complete event number", "", None),
    (30257, 2, "U32", "ENUM", "DC switch in cabinet", "", ENUM_DCSWSTT),
    (30513, 4, "U64", "FIX0", "Total yield", "Wh", None),
    (30517, 4, "U64", "FIX0", "Daily yield", "Wh", None),
    (30521, 4, "U64", "DUR", "Operating time", "", None),
    (30525, 4, "U64", "DUR", "Feed-in time", "", None),
    (30769, 2, "S32", "FIX3", "DC current input (Ipv)", "A", None),
    (30771, 2, "S32", "FIX2", "DC voltage input (Vpv)", "V", None),
    (30773, 2, "S32", "FIX0", "DC power input (Ppv)", "W", None),
    (30775, 2, "S32", "FIX0", "AC active power (Pac)", "W", None),
    (30789, 2, "U32", "FIX2", "Grid voltage L1-L2 (AB)", "V", None),
    (30791, 2, "U32", "FIX2", "Grid voltage L2-L3 (BC)", "V", None),
    (30793, 2, "U32", "FIX2", "Grid voltage L3-L1 (CA)", "V", None),
    (30795, 2, "U32", "FIX3", "Grid current AC (Iac)", "A", None),
    (30797, 2, "U32", "FIX3", "Grid current L1", "A", None),
    (30799, 2, "U32", "FIX3", "Grid current L2", "A", None),
    (30801, 2, "U32", "FIX3", "Grid current L3", "A", None),
    (30803, 2, "U32", "FIX2", "Power frequency (Fac)", "Hz", None),
    (30805, 2, "S32", "FIX2", "Reactive power (Qac)", "var", None),
    (30813, 2, "S32", "FIX0", "Apparent power (Sac)", "VA", None),
    (30821, 2, "U32", "FIX2", "Displacement power factor (PF)", "", None),
    (30823, 2, "U32", "ENUM", "Excitation type of cos phi", "", ENUM_EXCITATION),
    (30841, 2, "U32", "FIX2", "AC voltage (avg all phases)", "V", None),
    (34109, 2, "S32", "TEMP", "Heat sink temperature", "°C", None),
    (34113, 2, "S32", "TEMP", "Interior temperature 1", "°C", None),
]

# ตัวหารตาม format
DIVISOR = {"FIX0": 1, "FIX1": 10, "FIX2": 100, "FIX3": 1000, "TEMP": 10}

# ค่า "ไม่ระบุ / NaN" ตามมาตรฐาน SMA
NAN_S32 = -0x80000000          # 0x80000000
NAN_U32 = 0xFFFFFFFF
NAN_U64 = 0xFFFFFFFFFFFFFFFF


# ============================================================
# HELPERS
# ============================================================

def read_holding(client: ModbusTcpClient, address: int, count: int):
    """อ่าน Holding Register (FC03) รองรับ pymodbus หลายเวอร์ชัน."""
    try:
        try:
            return client.read_holding_registers(
                address=address, count=count, device_id=UNIT_ID
            )
        except TypeError:
            return client.read_holding_registers(
                address=address, count=count, slave=UNIT_ID
            )
    except (ConnectionException, ModbusException, OSError):
        return None


def registers_to_int(registers: list[int], data_type: str) -> int:
    """รวม register (big-endian, MSB word ก่อน) เป็นจำนวนเต็ม."""
    value = 0
    for word in registers:
        value = (value << 16) | (word & 0xFFFF)

    if data_type == "S32":
        if value >= 0x80000000:
            value -= 0x100000000
    return value


def is_nan(raw_value: int, data_type: str) -> bool:
    if data_type == "S32":
        return raw_value == NAN_S32
    if data_type == "U32":
        return raw_value == NAN_U32
    if data_type == "U64":
        return raw_value == NAN_U64
    return False


def format_duration(seconds: int) -> str:
    hours = seconds / 3600
    return f"{seconds:,} s ({hours:,.1f} h)"


def decode(registers: list[int], data_type: str, fmt: str, unit: str,
           enum: dict | None) -> str:
    raw = registers_to_int(registers, data_type)
    if is_nan(raw, data_type):
        return "NaN (ไม่มีข้อมูล)"

    if fmt == "ENUM":
        meaning = enum.get(raw) if enum else None
        return f"{raw} = {meaning}" if meaning else f"{raw} (ไม่ทราบรหัส)"

    if fmt == "RAW":
        return f"{raw:,}"

    if fmt == "DT":
        try:
            dt = datetime.fromtimestamp(raw, tz=timezone.utc)
            return dt.strftime("%Y-%m-%d %H:%M:%S UTC")
        except (OverflowError, OSError, ValueError):
            return f"{raw}"

    if fmt == "DUR":
        return format_duration(raw)

    divisor = DIVISOR.get(fmt, 1)
    value = raw / divisor if divisor != 1 else raw
    if isinstance(value, float):
        shown = f"{value:,.3f}".rstrip("0").rstrip(".")
    else:
        shown = f"{value:,}"
    return f"{shown} {unit}".strip()


# ============================================================
# MAIN
# ============================================================

def main() -> None:
    print(f"เชื่อมต่อ SMA Sunny Central {HOST}:{PORT} (Unit ID={UNIT_ID})")
    client = ModbusTcpClient(host=HOST, port=PORT, timeout=TIMEOUT_SECONDS)

    if not client.connect():
        print("เชื่อมต่อไม่สำเร็จ (connect ล้มเหลว)")
        return

    print(f"เวลา: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")
    print("-" * 64)

    try:
        for address, count, data_type, fmt, name, unit, enum in REGISTER_MAP:
            response = read_holding(client, address, count)

            if response is None or response.isError():
                reason = str(response) if response is not None else "no response"
                print(f"[{address}] {name:<30} : อ่านไม่ได้ ({reason})")
                time.sleep(DELAY_BETWEEN_READS_SECONDS)
                continue

            registers = list(getattr(response, "registers", []) or [])
            if len(registers) < count:
                print(f"[{address}] {name:<30} : ข้อมูลไม่ครบ")
                time.sleep(DELAY_BETWEEN_READS_SECONDS)
                continue

            shown = decode(registers, data_type, fmt, unit, enum)
            print(f"[{address}] {name:<30} : {shown}")
            time.sleep(DELAY_BETWEEN_READS_SECONDS)

    finally:
        client.close()
        print("-" * 64)
        print("ปิดการเชื่อมต่อแล้ว")


if __name__ == "__main__":
    main()
