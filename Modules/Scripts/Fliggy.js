// Independent Surge response handler; behavior tracked against Xingjiu Fliggy
// b070bea699bd9e95ee8f6c23fa56fbfc1830a396 (six endpoint behaviors).
// No upstream source is bundled. No network, storage or other side effects.
(function () {
  "use strict";

  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);

  // atob/btoa are available in WebView but not assumed in JavaScriptCore.
  function fromBase64(value) {
    const text = value.replace(/\s/g, "");
    if (!text || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) throw Error("Invalid Base64");
    const bare = text.replace(/=+$/, "");
    if (bare.length % 4 === 1 || (text.includes("=") && text.length % 4 !== 0)) throw Error("Invalid Base64 length");
    const padded = bare + "=".repeat((4 - bare.length % 4) % 4);
    let bytes = "";
    if (typeof atob === "function") {
      bytes = atob(padded);
    } else {
      for (let i = 0; i < padded.length; i += 4) {
        const a = alphabet.indexOf(padded[i]), b = alphabet.indexOf(padded[i + 1]);
        const c = alphabet.indexOf(padded[i + 2]), d = alphabet.indexOf(padded[i + 3]);
        bytes += String.fromCharCode(a * 4 + (b >> 4));
        if (c >= 0) bytes += String.fromCharCode((b & 15) * 16 + (c >> 2));
        if (d >= 0) bytes += String.fromCharCode((c & 3) * 64 + d);
      }
    }
    // Percent decoding checks UTF-8, including CJK and supplementary characters.
    return decodeURIComponent(escape(bytes));
  }

  function toBase64(value) {
    const bytes = unescape(encodeURIComponent(value));
    if (typeof btoa === "function") return btoa(bytes);
    let output = "";
    for (let i = 0; i < bytes.length; i += 3) {
      const a = bytes.charCodeAt(i);
      const b = bytes.charCodeAt(i + 1) || 0, c = bytes.charCodeAt(i + 2) || 0;
      const n = (a << 16) | (b << 8) | c;
      output += alphabet[(n >>> 18) & 63] + alphabet[(n >>> 12) & 63];
      output += i + 1 < bytes.length ? alphabet[(n >>> 6) & 63] : "=";
      output += i + 2 < bytes.length ? alphabet[n & 63] : "=";
    }
    return output;
  }

  const promotion = /飞猪榜单|演出赛事|演出·赛事|猜你喜欢|爆款直播|天天特惠|特价机票|特价酒店|品牌闪促|热门旅行攻略|跨年住好房|飞猪新人大专区|新人专区|超值福利|目的地大赏/;

  function cleanLayout(layout) {
    const cards = layout.data;
    if (!isRecord(cards)) return false;
    const ids = Object.keys(cards).filter(id =>
      /guess_you_like|guessyoulike|guess_item/i.test(id) || promotion.test(JSON.stringify(cards[id])));
    if (!ids.length) return false;
    const removed = new Set(ids);
    ids.forEach(id => delete cards[id]);

    const structure = layout.hierarchy && layout.hierarchy.structure;
    if (isRecord(structure)) {
      for (const id of Object.keys(structure)) {
        if (removed.has(id)) delete structure[id];
        else if (Array.isArray(structure[id])) structure[id] = structure[id].filter(child => !removed.has(child));
      }
    }
    const sources = layout.dataSourceResult;
    if (isRecord(sources)) {
      for (const id of Object.keys(sources)) {
        if (promotion.test(JSON.stringify(sources[id]))) delete sources[id];
      }
    }
    return true;
  }

  function cleanDetail(value) {
    let changed = false;
    // Iterative traversal avoids stack overflow on a deeply nested response.
    const pending = [value];
    while (pending.length) {
      const node = pending.pop();
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) {
          if (isRecord(node[i]) && node[i].title === "看了又看") {
            node.splice(i, 1);
            changed = true;
          } else if (node[i] && typeof node[i] === "object") pending.push(node[i]);
        }
      } else if (isRecord(node)) {
        for (const child of Object.values(node)) {
          if (child && typeof child === "object") pending.push(child);
        }
      }
    }
    return changed;
  }

  function handle() {
    if (typeof $response !== "object" || !$response || typeof $response.body !== "string") return {};
    if (typeof $response.status === "number" && ($response.status < 200 || $response.status >= 300)) return {};
    const raw = $response.body.trim();
    if (!raw) return {};
    // Surge's string body is already UTF-8 text. Preserve the actual wire format.
    let envelope, encoded = false;
    try {
      envelope = JSON.parse(raw);
    } catch (_) {
      envelope = JSON.parse(fromBase64(raw));
      encoded = true;
    }
    if (!isRecord(envelope) || !(isRecord(envelope.data) || Array.isArray(envelope.data))) return {};
    // Do not transform authentication, rate-limit or other MTop error envelopes.
    if (Object.prototype.hasOwnProperty.call(envelope, "ret")) {
      const ret = Array.isArray(envelope.ret) ? envelope.ret : [envelope.ret];
      if (!ret.length || !ret.every(value => typeof value === "string" && /^SUCCESS(?:$|::)/.test(value))) return {};
    }
    const match = /^https:\/\/acs\.m\.taobao\.com\/gw\/mtop\.([^/]+)\/[0-9.]+/.exec($request.url);
    if (!match) return {};
    let changed = false;
    switch (match[1]) {
      case "fliggy.crm.screen.availablesplashstrategies":
        envelope.data = {ctx: {strategyMessages: []}};
        changed = true;
        break;
      case "trip.badge.query":
        if (isRecord(envelope.data) && Array.isArray(envelope.data.badgeDTOList) && envelope.data.badgeDTOList.length) {
          envelope.data.badgeDTOList = [];
          changed = true;
        }
        break;
      case "trip.search.hotword.rax":
        if (!Array.isArray(envelope.data) || envelope.data.length) {
          envelope.data = [];
          changed = true;
        }
        break;
      case "fliggy.traveldetail.ultron.detail.thirdscreen.get":
        changed = cleanDetail(envelope.data);
        break;
      case "fliggy.ssif.pattern.home":
      case "fliggy.guide.pattern.route":
        changed = cleanLayout(envelope.data);
        break;
    }
    if (!changed) return {};
    const json = JSON.stringify(envelope);
    return {body: encoded ? toBase64(json) : json};
  }

  let result;
  try { result = handle(); }
  catch (_) { result = {}; }
  $done(result);
})();
