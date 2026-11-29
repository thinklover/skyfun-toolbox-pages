#!/usr/bin/env python3
# 從為倢提供的追蹤名單 xlsx 產生 js/rentmgr-followup-data.js（不含電話）。
# 用法：python3 scripts/build-rentmgr-followup-data.py [xlsx路徑]
from __future__ import annotations

import json
import re
import sys
from datetime import datetime, date, time, timedelta
from pathlib import Path

from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "js" / "rentmgr-followup-data.js"

ALIASES = {
    "category": ["類別"],
    "owner": ["負責人"],
    "address": ["租賃地址", "地址"],
    "role": ["東/客", "東客"],
    "name": ["姓名"],
    "phone": ["電話"],  # 讀入後丟棄，不寫進產出
    "serviceNote": ["客服備註", "備註"],
    "officialLine": ["是否有加官方LINE", "是否已加入官方帳號", "是否已加入官方 LINE"],
    "repair": ["是否已加入修繕系統", "是否完成綁定修繕系統", "是否完成邦定修繕系統"],
    "renewStatus": ["最新續約狀態"],
    "reviewStatus": ["最新審核狀態"],
    "leaseTerm": ["最新租期"],
    "origAgent": ["原承辦業務"],
    "renewNote": ["續約管理的備註"],
    "caseHandler": ["續約管理的接案人員", "接案人員"],
    "visitAt": ["預計家訪時間", "家訪時間"],
}

YES = {"是", "已加入", "已綁定", "已完成", "完成", "y", "yes", "true", "1", "有", "ok", "v", "✓", "✔"}
NO = {"否", "未加入", "未綁定", "未完成", "n", "no", "false", "0", "沒有", "無", "x", "×"}

REGION_RE = re.compile(r"^(北區|中區|南區|東區|西區)(.+)$")


def cell_str(v):
    if v is None:
        return None
    if isinstance(v, datetime):
        if v.time() == time(0, 0):
            return v.strftime("%Y-%m-%d")
        return v.strftime("%Y-%m-%d %H:%M")
    if isinstance(v, date) and not isinstance(v, datetime):
        return v.strftime("%Y-%m-%d")
    if isinstance(v, time):
        return v.strftime("%H:%M")
    if isinstance(v, float):
        if v.is_integer():
            return str(int(v))
        return str(v)
    s = str(v).strip()
    return s or None


def classify(v):
    if v is None:
        return "blank"
    key = re.sub(r"\s+", "", str(v)).lower()
    if key in YES:
        return "yes"
    if key in NO:
        return "no"
    return "other"


def parse_visit(v):
    """回傳 (label, sortKey 'YYYY-MM-DDTHH:MM' or None)。"""
    if v is None:
        return None, None
    if isinstance(v, datetime):
        label = v.strftime("%Y-%m-%d %H:%M") if v.time() != time(0, 0) else v.strftime("%Y-%m-%d")
        return label, v.strftime("%Y-%m-%dT%H:%M")
    if isinstance(v, date) and not isinstance(v, datetime):
        return v.strftime("%Y-%m-%d"), v.strftime("%Y-%m-%dT00:00")
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        # Excel serial date
        try:
            base = datetime(1899, 12, 30) + timedelta(days=float(v))
            label = base.strftime("%Y-%m-%d %H:%M") if base.time() != time(0, 0) else base.strftime("%Y-%m-%d")
            return label, base.strftime("%Y-%m-%dT%H:%M")
        except Exception:
            return cell_str(v), None
    s = cell_str(v)
    if not s:
        return None, None
    raw = s.replace(".", "/").replace("-", "/").replace("年", "/").replace("月", "/").replace("日", "")
    raw = re.sub(r"\s+", " ", raw).strip()
    m = re.match(
        r"^(?:(?P<y>\d{2,4})/)?(?P<mo>\d{1,2})/(?P<d>\d{1,2})(?:\s+(?P<h>\d{1,2})[:：](?P<mi>\d{1,2}))?",
        raw,
    )
    if not m or not m.group("mo"):
        return s, None
    y = m.group("y")
    mo, d = int(m.group("mo")), int(m.group("d"))
    h = int(m.group("h") or 0)
    mi = int(m.group("mi") or 0)
    if y is None:
        # 只有月日，無法可靠排序年份時仍顯示原文
        return s, None
    yi = int(y)
    if yi < 1911:
        yi += 1911  # 民國年
    try:
        dt = datetime(yi, mo, d, h, mi)
    except ValueError:
        return s, None
    label = dt.strftime("%Y-%m-%d %H:%M") if (h or mi) else dt.strftime("%Y-%m-%d")
    # 若原文有額外文字（例如「下午到」），附加在 label
    extra = raw[m.end():].strip()
    if extra:
        label = f"{label} {extra}"
    return label, dt.strftime("%Y-%m-%dT%H:%M")


def split_owner(owner):
    if not owner:
        return None, None
    m = REGION_RE.match(owner)
    if m:
        return m.group(1), m.group(2)
    return None, owner


def header_map(headers):
    idx = {str(h).strip(): i for i, h in enumerate(headers) if h}
    mapping = {}
    for key, names in ALIASES.items():
        for n in names:
            if n in idx:
                mapping[key] = idx[n]
                break
    return mapping


def get(row, mapping, key):
    i = mapping.get(key)
    if i is None or i >= len(row):
        return None
    return row[i]


def main():
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else None
    if not src:
        sys.exit("請提供 xlsx 路徑")
    wb = load_workbook(src, data_only=True)
    ws = wb[wb.sheetnames[0]]
    rows_iter = ws.iter_rows(values_only=True)
    headers = list(next(rows_iter))
    mapping = header_map(headers)
    missing = [k for k in ("owner", "address", "name") if k not in mapping]
    if missing:
        sys.exit(f"找不到必要欄位 {missing}；實際表頭：{headers}")

    items = []
    for n, row in enumerate(rows_iter, start=1):
        if not row or all(c is None or str(c).strip() == "" for c in row):
            continue
        owner = cell_str(get(row, mapping, "owner"))
        address = cell_str(get(row, mapping, "address"))
        name = cell_str(get(row, mapping, "name"))
        if not any([owner, address, name]):
            continue
        region, owner_name = split_owner(owner)
        repair_raw = cell_str(get(row, mapping, "repair"))
        line_raw = cell_str(get(row, mapping, "officialLine"))
        visit_raw = get(row, mapping, "visitAt")
        visit_label, visit_sort = parse_visit(visit_raw)
        role = cell_str(get(row, mapping, "role"))
        items.append({
            "id": n,
            "category": cell_str(get(row, mapping, "category")),
            "owner": owner,
            "region": region,
            "ownerName": owner_name,
            "address": address,
            "role": role,
            "name": name,
            "serviceNote": cell_str(get(row, mapping, "serviceNote")),
            "officialLineRaw": line_raw,
            "officialLine": classify(line_raw),
            "repairRaw": repair_raw,
            "repair": classify(repair_raw),
            "renewStatus": cell_str(get(row, mapping, "renewStatus")),
            "reviewStatus": cell_str(get(row, mapping, "reviewStatus")),
            "leaseTerm": cell_str(get(row, mapping, "leaseTerm")),
            "origAgent": cell_str(get(row, mapping, "origAgent")),
            "renewNote": cell_str(get(row, mapping, "renewNote")),
            "caseHandler": cell_str(get(row, mapping, "caseHandler")),
            "visitLabel": visit_label,
            "visitSort": visit_sort,
        })

    payload = {
        "version": "20261129-bind1",
        "source": "租管師追蹤名單（為倢提供）",
        "updatedAt": "2026-11-29",
        "sheet": ws.title,
        "note": "本表為「轉語音／到期不續或解約」追蹤名單，不是全部在管物件。電話未匯入網站。空白的「是否已加入修繕系統」視為尚未綁定；空白的「預計家訪時間」視為尚未排定。",
        "counts": {
            "total": len(items),
            "repairYes": sum(1 for i in items if i["repair"] == "yes"),
            "repairNo": sum(1 for i in items if i["repair"] == "no"),
            "repairBlank": sum(1 for i in items if i["repair"] == "blank"),
            "visitSet": sum(1 for i in items if i["visitLabel"]),
            "visitBlank": sum(1 for i in items if not i["visitLabel"]),
        },
        "items": items,
    }

    body = json.dumps(payload, ensure_ascii=False, indent=2)
    js = (
        "/* 由 scripts/build-rentmgr-followup-data.py 產生，勿手動改名單。不含電話。 */\n"
        "window.RentmgrFollowupData = " + body + ";\n"
    )
    OUT.write_text(js, encoding="utf-8")
    print(f"wrote {OUT} items={len(items)} repairYes={payload['counts']['repairYes']} visitSet={payload['counts']['visitSet']}")


if __name__ == "__main__":
    main()
