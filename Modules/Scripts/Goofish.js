// Based on ForestofTime/Surge JS/GoofishAds.js (+ local extras). Credit: ddgksf2013 / ForestofTime
const GOOFISH_APP_KEY = '12431167';
const GOOFISH_DNS_HOSTS = new Set([
  'acs.m.goofish.com',
  'g-acs.m.goofish.com',
]);
const requestUrl = String(($request && $request.url) || '');
const requestHeaders = ($request && $request.headers) || {};
const userAgent = String(requestHeaders['User-Agent'] || requestHeaders['user-agent'] || '');
let result = {};

try {
  if (isGoofishAmdcRequest(requestUrl, userAgent)) {
    result = cleanAmdcResponse(String($response.body || ''));
  } else {
    result = cleanApiResponse(requestUrl, String($response.body || ''));
  }
} catch (_) {
  result = {};
}

$done(result);

function isGoofishAmdcRequest(url, ua) {
  return /\/amdc\/mobileDispatch(?:\?|$)/i.test(url) &&
    new RegExp('[?&]appkey=' + GOOFISH_APP_KEY + '(?:&|$)').test(url) &&
    /(?:闲鱼|%E9%97%B2%E9%B1%BC)\//i.test(ua);
}

function cleanAmdcResponse(body) {
  const decoded = decodeJsonBody(body);
  if (!removeGoofishDnsEntries(decoded.value)) return {};

  const json = JSON.stringify(decoded.value);
  return { body: decoded.encoding === 'base64' ? encodeBase64Utf8(json) : json };
}

function decodeJsonBody(body) {
  const trimmed = body.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return { encoding: 'plain', value: JSON.parse(body) };
  }
  return { encoding: 'base64', value: JSON.parse(decodeBase64Utf8(trimmed)) };
}

function removeGoofishDnsEntries(payload) {
  if (!payload || typeof payload !== 'object' || !payload.dns) return false;

  if (Array.isArray(payload.dns)) {
    const filtered = payload.dns.filter((entry) => {
      if (!entry || typeof entry !== 'object') return true;
      const host = entry.host || entry.domain || entry.hostname;
      return !GOOFISH_DNS_HOSTS.has(String(host || '').toLowerCase());
    });
    if (filtered.length === payload.dns.length) return false;
    payload.dns = filtered;
    return true;
  }

  if (typeof payload.dns === 'object') {
    let changed = false;
    for (const key of Object.keys(payload.dns)) {
      if (!GOOFISH_DNS_HOSTS.has(key.toLowerCase())) continue;
      delete payload.dns[key];
      changed = true;
    }
    return changed;
  }

  return false;
}

function cleanApiResponse(url, body) {
  const match = url.match(/\/gw\/([^/?]+)(?:\/|\?|$)/i);
  if (!match) return {};

  const payload = JSON.parse(body);
  const data = payload && payload.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};

  let changed = false;
  switch (match[1].toLowerCase()) {
    // Additional ad surfaces observed in muktsoen/SurgeRules (ccyykk666 / Kelee).
    // Preserve response envelopes and unknown widgets or detail components.
    // The new branches touch successful JSON responses only.
    case 'mtop.taobao.idlecommerce.splash.async.ads':
      if (Number($response.status || $response.statusCode || 200) !== 200) break;
      if (data.adMap && typeof data.adMap === 'object' && !Array.isArray(data.adMap) &&
          Object.keys(data.adMap).length > 0) {
        data.adMap = {};
        changed = true;
      }
      break;
    case 'mtop.taobao.idlehome.widget.refresh.get':
      if (Number($response.status || $response.statusCode || 200) !== 200) break;
      changed = filterArray(data, 'sections', (item) => {
        const cardType = getNested(item, ['data', 'clickParam', 'args', 'cardType']);
        return cardType !== 'homeMultiBanner' && cardType !== 'mamaAD';
      });
      break;
    case 'mtop.taobao.idle.awesome.detail.unit': {
      if (Number($response.status || $response.statusCode || 200) !== 200) break;
      const sections = getNested(data, ['flowData', 'body', 'sections']);
      if (!Array.isArray(sections)) break;
      for (const section of sections) {
        changed = filterArray(section, 'components', (item) =>
          !item || item.key !== 'Basic_Native_spn_marketing_module' ||
          getNested(item, ['data', 'template', 'name']) !== 'marketing_module_bargain_activity'
        ) || changed;
      }
      break;
    }
    case 'mtop.taobao.idle.user.strategy.list':
      data.strategies = [{}];
      changed = true;
      break;
    case 'mtop.taobao.idlehome.home.circle.list':
      // Retain the canonical feed routes; removing every route can break goods loading.
      changed = keepCanonicalTab(data, 'headList', 'main');
      changed = keepCanonicalTab(data, 'circleList', 'home') || changed;
      break;
    case 'mtop.taobao.idlehome.home.nextfresh':
      if (Object.prototype.hasOwnProperty.call(data, 'widgetReturnDO')) { delete data.widgetReturnDO; changed = true; }
      if (Object.prototype.hasOwnProperty.call(data, 'bannerReturnDO')) { delete data.bannerReturnDO; changed = true; }
      changed = filterArray(data, 'homeTopList', () => false) || changed;
      changed = filterArray(data, 'sections', (item) => {
        const type = String(getNested(item, ['data', 'bizType']) || '').toLowerCase();
        const name = String(getNested(item, ['template', 'name']) || '').toLowerCase();
        return type !== 'ad' && type !== 'mamaad' && !name.includes('advertise');
      }) || changed;
      break;
    case 'mtop.taobao.idlemtopsearch.search.shade':
      data.singleShadeWords = [{}];
      changed = true;
      break;
    case 'mtop.taobao.idlemtopsearch.item.search.activate':
      data.cardList = [{}];
      changed = true;
      break;
    case 'mtop.taobao.idlemtopsearch.search.discover':
      if (Object.prototype.hasOwnProperty.call(data, 'resultList')) {
        delete data.resultList;
        changed = true;
      }
      break;
    case 'mtop.idle.user.page.my.adapter':
      data.ability = [];
      changed = true;
      if (data.container && typeof data.container === 'object') {
        changed = filterArray(data.container, 'sections', (item) => {
          const biz = String((item && item.sectionBizCode) || '');
          const name = String(getNested(item, ['template', 'name']) || '');
          return /^(?:head|header|user|trade)\d*$/.test(biz) ||
            /^my_fy\d+_(?:header|user_info|trade)$/.test(name);
        }) || changed;
      }
      break;
    case 'mtop.taobao.idle.item.buy.feeds':
      if (Object.prototype.hasOwnProperty.call(data, 'sections')) {
        delete data.sections;
        changed = true;
      }
      break;
    case 'mtop.taobao.idle.local.home':
      changed = filterArray(data, 'sections', isItemSection);
      break;
    case 'mtop.taobao.idlemtopsearch.search':
      changed = filterArray(data, 'resultList', (item) => {
        return getNested(item, ['data', 'item', 'main', 'clickParam', 'args', 'biz_type']) === 'item';
      });
      break;

    case 'mtop.taobao.idlehome.home.community':
      changed = filterArray(data, 'feedsList', (item) => {
        const n = getNested(item, ['template', 'name']) || '';
        return n === 'idlefish_home_new_commodity_card' || n === 'idlefish_home_new_content_card';
      });
      break;
    case 'mtop.taobao.idlehome.home.newitem.page':
      changed = filterArray(data, 'sections', (item) => {
        const ct = String(getNested(item, ['data', 'clickParam', 'args', 'cardType']) || '');
        return ct !== 'banner' && ct !== 'mamaAD';
      });
      break;
    case 'mtop.taobao.idle.home.whale.modulet':
      if (data.container && typeof data.container === 'object') {
        changed = filterArray(data.container, 'sections', (item) => getNested(item, ['template', 'name']) === 'fish_home_miniapp');
      }
      break;
    case 'mtop.taobao.idle.fun.follow.feed.list':
      changed = filterArray(data, 'sections', (item) => item && item.cardType === 2001);
      break;
    case 'mtop.taobao.idle.local.flow.plat.section': {
      const box = data.data && typeof data.data === 'object' ? data.data : data;
      changed = filterArray(box, 'components', (item) => {
        const n = String(getNested(item, ['data', 'template', 'name']) || '');
        return n.includes('fish_city_kingkong');
      });
      break;
    }
    case 'mtop.taobao.idle.item.recommend':
      changed = filterArray(data, 'cardList', (item) => {
        return getNested(item, ['cardData', 'bizType']) !== 'mamaAD';
      });
      break;
    default:
      return {};
  }

  return changed ? { body: JSON.stringify(payload) } : {};
}

function keepCanonicalTab(data, key, bizCode) {
  const list = data[key];
  if (!Array.isArray(list) || !list.some((item) => item && item.bizCode === bizCode)) return false;
  return filterArray(data, key, (item) => item && item.bizCode === bizCode);
}

function filterArray(container, key, predicate) {
  if (!container || !Array.isArray(container[key])) return false;
  const source = container[key];
  const filtered = source.filter(predicate);
  if (filtered.length === source.length) return false;
  container[key] = filtered;
  return true;
}

function isItemSection(item) {
  return getNested(item, ['data', 'bizType']) === 'item';
}

function getNested(value, keys) {
  let current = value;
  for (const key of keys) {
    if (!current || typeof current !== 'object') return undefined;
    current = current[key];
  }
  return current;
}

function decodeBase64Utf8(input) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const normalized = input.replace(/\s+/g, '');
  if (!normalized || normalized.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(normalized)) {
    throw new Error('invalid base64');
  }

  let binary = '';
  let buffer = 0;
  let bits = 0;
  for (const char of normalized.replace(/=+$/, '')) {
    const value = alphabet.indexOf(char);
    if (value < 0) throw new Error('invalid base64');
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits < 8) continue;
    bits -= 8;
    binary += String.fromCharCode((buffer >> bits) & 0xff);
  }

  let percentEncoded = '';
  for (let index = 0; index < binary.length; index += 1) {
    percentEncoded += '%' + binary.charCodeAt(index).toString(16).padStart(2, '0');
  }
  return decodeURIComponent(percentEncoded);
}

function encodeBase64Utf8(input) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const encoded = encodeURIComponent(input);
  const binary = encoded.replace(/%([0-9A-F]{2})/gi, (_, value) => {
    return String.fromCharCode(parseInt(value, 16));
  });
  let output = '';

  for (let index = 0; index < binary.length; index += 3) {
    const a = binary.charCodeAt(index);
    const hasB = index + 1 < binary.length;
    const hasC = index + 2 < binary.length;
    const b = hasB ? binary.charCodeAt(index + 1) : 0;
    const c = hasC ? binary.charCodeAt(index + 2) : 0;
    const value = (a << 16) | (b << 8) | c;

    output += alphabet[(value >> 18) & 63];
    output += alphabet[(value >> 12) & 63];
    output += hasB ? alphabet[(value >> 6) & 63] : '=';
    output += hasC ? alphabet[value & 63] : '=';
  }

  return output;
}
