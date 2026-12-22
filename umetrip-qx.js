// 航旅纵横去广告 - Quantumult X 适配版
// 原作者: 杏九 (xingjiu29), 原脚本: https://raw.githubusercontent.com/xingjiu29/Umetrip/refs/heads/main/umetrip.js
// 原脚本最后更新: 2026-11-05 (2026-12-08 核对, 上游无更新)
// 适配说明 (QX 专用, 请勿用于 Loon/Surge):
//   原脚本要求 $response.body 是 Uint8Array (Loon 的 binary_body_mode=true 才能给到),
//   但 QX 的 $response.body 是字符串, 二进制在 $response.bodyBytes (ArrayBuffer, QX v1.0.19+/iOS 14+),
//   所以原脚本在 QX 下走到 "body is not Uint8Array; passthrough" 直接放行, 首页/我的页广告去不掉,
//   这就是 QX 下不能完全去广告的原因, 不是重写规则漏了.
//   本版只改三处: body 从 $response.bodyBytes 转 Uint8Array; 两处返回修改后 body 的地方改用 $done({bodyBytes});
//   其余清理逻辑 (保留分组、ADVERT 分区、目标分组、我的页分组) 与原脚本逐行一致.
// 2026-12-08 v2 (白条修复): 原脚本只删模块/分区, 但把删空后的外层容器 (我的页 field11/field1、首页 field2/field1) 原样保留,
//   App 会把空容器渲染成一条白色横条, 且空容器与后续刷新之间会跳闪; 本版在某层删空且确实删过内容时, 整层丢弃, 不再留空壳.
// 2026-12-22 v3 (我的页中部白色空白横条): 我的页中部两张半宽白卡是运营卡/权益分区,
//   原脚本按 groupId 删模块后分区壳还在, App 渲染成空白横条; 借鉴 yisaings/surge 的
//   umetrip-gw.js (2026-12) 我的页判定: hasOperationCard=true、trackName=equity/advert、
//   /fs/advert/、票券权益分区整段删除, 客服/我的证件/常客卡分区保留优先.
//   验证方法: QX 脚本日志里搜 UMETRIP, 应出现 "page ...: sections=.. removed=.." 或 "my page: ... removed=..",
//   若出现 "body is not Uint8Array" 说明 QX 没给 bodyBytes, 需确认 QX 版本 / iOS 14+ / MitM 已开.
function qxBytes(u8) { return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength); }
const req = $request || {};
const res = $response || {};
const headers = req.headers || {};
function rpidFromUrl(url) {
  const matched = /[?&]rpid=([^&]+)/i.exec(String(url || ""));
  return matched ? decodeURIComponent(matched[1]) : "";
}
const rpid =
  String(headers.rpid || headers.Rpid || "").trim() || rpidFromUrl(req.url);
const EMPTY_PAYLOAD_RESPONSE = ["1000019", "1420002", "1370286", "1430064"];
const HOME_KEEP_GROUPS = [
  10277, 10691, 111358, 111411, 111352, 111406, 111407, 111365, 111448
];
const HOME_SIGNATURE = [10277, 10691, 111358, 111352, 111411, 111406, 111407];
const TARGET_GROUPS = [111353, 111435, 111357, 111442, 10673];
const TARGET_NAMES = /无行程机票直销卡片|发现目的地|本地服务标题|新人券包/;
const REMOVE_ADVERT_SECTIONS = true;
const MY_PAGE_GROUPS = [111402, 111403, 111404];
const DEBUG = true;
function log(message) {
  if (DEBUG) console.log("UMETRIP " + message);
}
const isUmetripNative = /\/gateway\/api\/umetrip\/native/i.test(String(req.url || ""));
const bodySize = ($response && $response.bodyBytes ? $response.bodyBytes.byteLength : (res.body && res.body.length ? res.body.length : 0));
if (!isUmetripNative && EMPTY_PAYLOAD_RESPONSE.indexOf(rpid) < 0) {
  $done({});
} else if (bodySize > 300000) {
  log("skip large body: " + rpid + " " + bodySize);
  $done({});
} else {
  const body = ($response && $response.bodyBytes) ? new Uint8Array($response.bodyBytes) : res.body;
  if (!(body instanceof Uint8Array)) {
    log("body is not Uint8Array (" + typeof body + "); passthrough");
    $done({});
  } else {
    const decoder = new TextDecoder("utf-8");
    function readVarint(bytes, pos) {
      let value = 0;
      let shift = 0;
      while (pos < bytes.length && shift < 53) {
        const byte = bytes[pos++];
        value += (byte & 0x7f) * Math.pow(2, shift);
        if ((byte & 0x80) === 0) return [value, pos];
        shift += 7;
      }
      throw new Error("Invalid Protobuf varint");
    }
    function writeVarint(value) {
      const out = [];
      while (value > 127) {
        out.push((value & 0x7f) | 0x80);
        value = Math.floor(value / 128);
      }
      out.push(value);
      return out;
    }
    function parseFields(bytes) {
      const fields = [];
      let pos = 0;
      while (pos < bytes.length) {
        const start = pos;
        let tag;
        [tag, pos] = readVarint(bytes, pos);
        const fieldNo = Math.floor(tag / 8);
        const wireType = tag & 7;
        if (fieldNo <= 0) throw new Error("Invalid field number");
        let value;
        let payloadStart;
        let payloadEnd;
        if (wireType === 0) {
          [value, pos] = readVarint(bytes, pos);
        } else if (wireType === 1) {
          pos += 8;
        } else if (wireType === 2) {
          let length;
          [length, pos] = readVarint(bytes, pos);
          payloadStart = pos;
          pos += length;
          payloadEnd = pos;
        } else if (wireType === 5) {
          pos += 4;
        } else {
          throw new Error("Unsupported Protobuf wire type: " + wireType);
        }
        if (pos > bytes.length) throw new Error("Truncated Protobuf field");
        fields.push({
          fieldNo,
          wireType,
          value,
          start,
          end: pos,
          payloadStart,
          payloadEnd
        });
      }
      return fields;
    }
    function concat(parts) {
      let total = 0;
      for (const part of parts) total += part.length;
      const out = new Uint8Array(total);
      let offset = 0;
      for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
      }
      return out;
    }
    function wrapLengthField(fieldNo, payload) {
      return concat([
        new Uint8Array(writeVarint(fieldNo * 8 + 2)),
        new Uint8Array(writeVarint(payload.length)),
        payload
      ]);
    }
    function payloadOf(bytes, field) {
      return bytes.subarray(field.payloadStart, field.payloadEnd);
    }
    function emptyPage() {
      return concat([
        wrapLengthField(1, new Uint8Array(0)),
        new Uint8Array([0x10, 0x00]),
        new Uint8Array([0x20, 0x00])
      ]);
    }
    function emptyPayload(bytes) {
      const kept = [];
      const page = emptyPage();
      for (const field of parseFields(bytes)) {
        if (field.fieldNo === 7 && field.wireType === 2) {
          kept.push(wrapLengthField(7, page));
        } else {
          kept.push(bytes.subarray(field.start, field.end));
        }
      }
      return concat(kept);
    }
    function parseSection(bytes) {
      let fields;
      try {
        fields = parseFields(bytes);
      } catch (error) {
        return null;
      }
      let groupId = -1;
      let hasCard = false;
      let advert = false;
      for (const field of fields) {
        if (field.fieldNo === 2 && field.wireType === 0) groupId = field.value;
        if (
          (field.fieldNo === 8 || field.fieldNo === 32) &&
          field.wireType === 2
        ) {
          hasCard = true;
        }
        if (
          REMOVE_ADVERT_SECTIONS &&
          field.fieldNo === 37 &&
          field.wireType === 2 &&
          decoder.decode(payloadOf(bytes, field)).trim() === "ADVERT"
        ) {
          advert = true;
        }
      }
      if (!hasCard) return null;
      return { groupId, advert, fields };
    }
    function sectionIsTarget(bytes) {
      const info = parseSection(bytes);
      if (!info) return false;
      if (TARGET_GROUPS.indexOf(info.groupId) >= 0) return true;
      if (info.advert) return true;
      return TARGET_NAMES.test(decoder.decode(bytes));
    }
    function cleanSectionList(bytes, stats) {
      const fields = parseFields(bytes);
      const items = [];
      for (const field of fields) {
        const isSection = field.fieldNo === 5 && field.wireType === 2;
        const section = isSection ? payloadOf(bytes, field) : null;
        const info = isSection ? parseSection(section) : null;
        if (info) {
          stats.total++;
          if (stats.gids.length < 12) stats.gids.push(info.groupId);
          if (HOME_SIGNATURE.indexOf(info.groupId) >= 0) stats.signature++;
        }
        items.push({ field: field, section: section, info: info, isSection: isSection });
      }
      const isHome = stats.signature >= 2;
      const kept = [];
      for (const item of items) {
        if (!item.isSection || !item.info) {
          kept.push(bytes.subarray(item.field.start, item.field.end));
          continue;
        }
        const info = item.info;
        let remove;
        if (isHome) {
          remove =
            HOME_KEEP_GROUPS.indexOf(info.groupId) < 0 ||
            (REMOVE_ADVERT_SECTIONS && info.advert);
        } else {
          remove =
            TARGET_GROUPS.indexOf(info.groupId) >= 0 ||
            (REMOVE_ADVERT_SECTIONS && info.advert) ||
            TARGET_NAMES.test(decoder.decode(item.section));
        }
        if (remove) {
          stats.removed++;
          continue;
        }
        kept.push(bytes.subarray(item.field.start, item.field.end));
      }
      stats.isHome = isHome;
      return concat(kept);
    }
    function cleanPageData(bytes, stats) {
      const kept = [];
      for (const field of parseFields(bytes)) {
        if (field.fieldNo === 2 && field.wireType === 2) {
          const before = stats.removed;
          const list = cleanSectionList(payloadOf(bytes, field), stats);
          if (list.length === 0 && stats.removed > before) continue;
          kept.push(wrapLengthField(2, list));
        } else {
          kept.push(bytes.subarray(field.start, field.end));
        }
      }
      return concat(kept);
    }
    function cleanHomeOuter(bytes, stats) {
      const kept = [];
      for (const field of parseFields(bytes)) {
        if (field.fieldNo === 1 && field.wireType === 2) {
          const before = stats.removed;
          const pageData = cleanPageData(payloadOf(bytes, field), stats);
          if (pageData.length === 0 && stats.removed > before) continue;
          kept.push(wrapLengthField(1, pageData));
        } else {
          kept.push(bytes.subarray(field.start, field.end));
        }
      }
      return concat(kept);
    }
    function deepClean(bytes, depth) {
      const kept = [];
      let removed = 0;
      for (const field of parseFields(bytes)) {
        if (field.wireType !== 2) {
          kept.push(bytes.subarray(field.start, field.end));
          continue;
        }
        const payload = payloadOf(bytes, field);
        if (payload.length > 80 && sectionIsTarget(payload)) {
          removed++;
          continue;
        }
        let sub = 0;
        let newPayload = payload;
        if (depth > 0 && payload.length > 80) {
          const head = payload[0];
          if (head !== 0x7b && head !== 0x5b && head !== 0x68 && head !== 0x20) {
            try {
              const result = deepClean(payload, depth - 1);
              if (result[1] > 0) {
                newPayload = result[0];
                sub = result[1];
              }
            } catch (error) {
              sub = 0;
            }
          }
        }
        if (sub > 0) {
          kept.push(wrapLengthField(field.fieldNo, newPayload));
          removed += sub;
        } else {
          kept.push(bytes.subarray(field.start, field.end));
        }
      }
      return [concat(kept), removed];
    }
    function moduleShouldBeRemoved(record) {
      const text = decoder.decode(record);
      // 保留优先: 客服/证件/常客卡分区不删 (借鉴 yisaings umetrip-gw.js)
      if (/"title"\s*:\s*"客服"/.test(text)) return false;
      if (text.indexOf("我的证件") >= 0 || text.indexOf("常客卡") >= 0) return false;
      for (const gid of MY_PAGE_GROUPS) {
        if (text.indexOf('"groupId":' + gid) >= 0) return true;
        if (text.indexOf('"groupId": ' + gid) >= 0) return true;
      }
      // 运营卡/权益/广告分区整段删, 否则删空留壳渲染成白色横条 (2026-12-22 v3)
      if (/"hasOperationCard"\s*:\s*true/.test(text)) return true;
      if (/"trackName"\s*:\s*"(equity|advert)"/.test(text)) return true;
      if (text.indexOf("/fs/advert/") >= 0) return true;
      if (/"title"\s*:\s*"票券权益"/.test(text)) return true;
      return (
        text.indexOf("会员卡片") >= 0 ||
        (text.indexOf("我的页") >= 0 && text.indexOf("腰部") >= 0)
      );
    }
    function myPageInner(bytes, stats) {
      const kept = [];
      for (const field of parseFields(bytes)) {
        if (field.fieldNo === 5 && field.wireType === 2) {
          const record = payloadOf(bytes, field);
          if (moduleShouldBeRemoved(record)) {
            stats.removed++;
            continue;
          }
        }
        kept.push(bytes.subarray(field.start, field.end));
      }
      return concat(kept);
    }
    function cleanMyPageList(bytes, stats) {
      const kept = [];
      for (const field of parseFields(bytes)) {
        if (field.fieldNo === 11 && field.wireType === 2) {
          const before = stats.removed;
          const list = myPageInner(payloadOf(bytes, field), stats);
          if (list.length === 0 && stats.removed > before) continue;
          kept.push(wrapLengthField(11, list));
        } else {
          kept.push(bytes.subarray(field.start, field.end));
        }
      }
      return concat(kept);
    }
    function cleanMyPageOuter(bytes, stats) {
      const kept = [];
      for (const field of parseFields(bytes)) {
        if (field.fieldNo === 1 && field.wireType === 2) {
          const before = stats.removed;
          const inner = cleanMyPageList(payloadOf(bytes, field), stats);
          if (inner.length === 0 && stats.removed > before) continue;
          kept.push(wrapLengthField(1, inner));
        } else {
          kept.push(bytes.subarray(field.start, field.end));
        }
      }
      return concat(kept);
    }
    function isRelevant(bytes) {
      if (rpid === "1000002" || rpid === "1100001") return true;
      const text = decoder.decode(bytes);
      if (TARGET_NAMES.test(text)) return true;
      if (REMOVE_ADVERT_SECTIONS && text.indexOf("ADVERT") >= 0) return true;
      const ids = TARGET_GROUPS.concat(MY_PAGE_GROUPS);
      for (const id of ids) {
        if (text.indexOf(String(id)) >= 0) return true;
      }
      return false;
    }
    if (EMPTY_PAYLOAD_RESPONSE.indexOf(rpid) >= 0) {
      try {
        const stripped = emptyPayload(body);
        log("emptied payload: " + rpid + " " + body.length + " -> " + stripped.length);
        $done({ bodyBytes: qxBytes(stripped) });
      } catch (error) {
        log("empty payload failed; passthrough: " + error);
        $done({});
      }
    } else if (!isRelevant(body)) {
      $done({});
    } else {
      try {
        const stats = { total: 0, removed: 0, gids: [], signature: 0, isHome: false };
        const kept = [];
        let changed = false;
        let usedDeep = false;
        for (const field of parseFields(body)) {
          if (field.fieldNo === 7 && field.wireType === 2) {
            const payload = payloadOf(body, field);
            const isMyPage = rpid === "1100001";
            let newPayload = isMyPage
              ? cleanMyPageOuter(payload, stats)
              : cleanHomeOuter(payload, stats);
            if (!isMyPage && stats.removed === 0) {
              const result = deepClean(payload, 4);
              if (result[1] > 0) {
                newPayload = result[0];
                stats.removed = result[1];
                usedDeep = true;
              }
            }
            if (stats.removed > 0) {
              kept.push(wrapLengthField(7, newPayload));
              changed = true;
            } else {
              kept.push(body.subarray(field.start, field.end));
            }
          } else {
            kept.push(body.subarray(field.start, field.end));
          }
        }
        if (changed || rpid === "1000002" || rpid === "1100001") {
          log(
            (rpid === "1100001" ? "my page" : "page " + (rpid || "?")) +
              ": sections=" +
              stats.total +
              (stats.isHome ? " (home)" : "") +
              " removed=" +
              stats.removed +
              (usedDeep ? " (deep)" : "") +
              (stats.removed === 0 && stats.gids.length
                ? " gids=" + stats.gids.join(",")
                : "")
          );
        }
        if (changed) {
          $done({ bodyBytes: qxBytes(concat(kept)) });
        } else {
          $done({});
        }
      } catch (error) {
        log("parse failed; passthrough: " + error);
        $done({});
      }
    }
  }
}
