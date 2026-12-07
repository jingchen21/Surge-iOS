// SPDX-License-Identifier: MIT
// Run installed adaptation: node tests/fliggy_runtime.cjs
// Compare with the pinned upstream (not redistributed):
// node tests/fliggy_runtime.cjs --upstream /path/to/Fliggy/Fliggy.js /path/to/Fliggy/Fliggy.plugin
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const upstream = process.argv[2] === '--upstream';
const script = fs.readFileSync(upstream ? process.argv[3] : path.join(root, 'Modules/Scripts/Fliggy.js'), 'utf8');
const sgmodule = fs.readFileSync(path.join(root, 'Modules/Fliggy.sgmodule'), 'utf8');
const maps = sgmodule.split('[Map Local]')[1].split('[Script]')[0].trim().split(/\r?\n/).filter(Boolean);
const sourceApis = [
  'fliggy.crm.pageresources','fliggy.crm.popresource','fliggy.crm.screen.predict',
  'trip.my.recommendcard','fliggy.tripzoo.newcrowd.couponlist','trip.marketing.section',
  'trip.hotel.bnbguessyoulikev2','trip.hotel.guess.recommend','trip.hotel.homerecommend',
  'trip.hotel.hotelhome','trip.train.coupon','trip.train.queryrecommendroute',
  'fliggy.recommend.common.guess.tab.feeds','trip.tfsug.home.topbanner',
  'trip.traffic.prefetchresource','trip.train.homepage','trip.tfsug.sug.list',
  'trip.cheap.flight.suggest','trip.train.searchranklist','trip.bus.bushomepage',
  'trip.tfsug.home','trip.traffic.homepage.gateway','trip.ftaxi.promotion.cards.suggest',
  'trip.hotel.recommend',
];
const url = api => 'https://acs.m.taobao.com/gw/mtop.' + api + '/1.0/?data=%7B%7D';
const scriptLine = sgmodule.split('[Script]')[1].split('[MITM]')[0].trim();
const pattern = new RegExp(scriptLine.match(/pattern=([^,]+)/)[1]);
let pass = 0, fail = 0;
function check(label, fn) {
  try { fn(); pass++; }
  catch (e) { fail++; console.error('FAIL', label, '-', e.message.split('\n')[0]); }
}
function run(api, body, status = 200, nativeCodec = false) {
  let result, calls = 0, thrown;
  const context = {
    $request: {url: url(api), headers: {}},
    $response: {status, headers: {'Content-Type': 'application/json'}, ...(body === undefined ? {} : {body})},
    $done(value) { calls++; result = JSON.parse(JSON.stringify(value || {})); },
  };
  if (nativeCodec) Object.assign(context, {atob, btoa});
  try { vm.runInNewContext(script, context, {timeout: 10000}); }
  catch(e) { thrown = e; }
  return {result, calls, thrown};
}
const b64 = s => Buffer.from(s, 'utf8').toString('base64');
const success = data => ({api: 'fixture', ret: ['SUCCESS::调用成功'], v:'1.0', data});
const good = {item: '火车票✅', id: 42};
const dsl = success({
  data: {
    main: {title:'行程', keep:good}, guess_you_like_a: {title:'示例'},
    sponsored: {title:'飞猪榜单'}, other: {title:'订单'},
  },
  hierarchy: {structure: {root:['main','guess_you_like_a','sponsored','other'], guess_you_like_a: ['leaf'], other: ['main']}},
  dataSourceResult: {promo:{name:'天天特惠'}, booking:good},
});
const cleanedDsl = success({
  data: {main:{title:'行程', keep:good}, other:{title:'订单'}},
  hierarchy:{structure:{root:['main','other'],other:['main']}},
  dataSourceResult:{booking:good},
});
const cases = [
  ['fliggy.crm.screen.availablesplashstrategies', success({ctx:{strategyMessages:[{id:'ad'}]}, extra:'upstream drops'}), success({ctx:{strategyMessages:[]}})],
  ['trip.badge.query', success({badgeDTOList:[{id:'badge'}], keep:good}), success({badgeDTOList:[], keep:good})],
  ['trip.search.hotword.rax', success([{title:'热搜'}]), success([])],
  ['fliggy.traveldetail.ultron.detail.thirdscreen.get', success({blocks:[{title:'看了又看'}, {title:'预订', children:[{title:'看了又看'},good]}]}), success({blocks:[{title:'预订',children:[good]}]})],
  ['fliggy.ssif.pattern.home', dsl, cleanedDsl],
  ['fliggy.guide.pattern.route', dsl, cleanedDsl],
];
check('24 Map Local rules and exact static response', () => {
  assert.equal(maps.length, 24);
  for (let i=0;i<maps.length;i++) {
    const [p] = maps[i].split(' ');
    assert.equal(p, ('mtop.' + sourceApis[i]).replaceAll('.', '\\.'));
    assert.equal(maps[i].slice(p.length), ' data-type=text data="{}" status-code=200 header="Content-Type:application/json"');
  }
});
for (const [i,api] of sourceApis.entries()) check('Map URL ' + api, () => {
  const p = new RegExp(maps[i].split(' ')[0]);
  assert.ok(p.test(url(api)));
  assert.ok(!pattern.test(url(api)));
});
check('four domain rules and MITM', () => {
  assert.deepEqual(sgmodule.split('[Rule]')[1].split('[Map Local]')[0].trim().split(/\r?\n/),
    ['h-adashx.ut.fliggy.com','wgo.mmstat.com','log.mmstat.com','s-gm.mmstat.com'].map(x => 'DOMAIN-SUFFIX,' + x + ',REJECT'));
  assert.ok(sgmodule.includes('hostname = %APPEND% acs.m.taobao.com'));
});
if (upstream && process.argv[4]) check('compare exact upstream Map Local, Script URL and four domain rules', () => {
  const source = fs.readFileSync(process.argv[4], 'utf8');
  const originalMaps = [...source.matchAll(/request if \$\{url\} ~= \/(.*?)\/ then reject_dict\(200\)/g)].map(m=>m[1]);
  assert.deepEqual(maps.map(l=>l.split(' ')[0]), originalMaps);
  assert.equal(scriptLine.match(/pattern=([^,]+)/)[1], source.match(/^http-response (.*?) script-path=/m)[1]);
  for (const host of ['h-adashx.ut.fliggy.com','wgo.mmstat.com','log.mmstat.com','s-gm.mmstat.com']) assert.ok(source.includes('DOMAIN-SUFFIX,'+host+',REJECT'));
});
const testResponse = (api, input, expected, encoded, nativeCodec = false) => {
  const raw = JSON.stringify(input);
  const {result,calls,thrown}=run(api, encoded ? b64(raw) : raw, 200, nativeCodec);
  assert.equal(calls,1); assert.equal(thrown,undefined);
  assert.ok(typeof result.body==='string', 'expected changed body');
  const value = JSON.parse(encoded ? Buffer.from(result.body,'base64').toString('utf8') : result.body);
  assert.deepEqual(value,expected);
};
for (const [api,input,expected] of cases) {
  check('script URL ' + api, () => assert.ok(pattern.test(url(api))));
  for (const encoding of ['JSON','Base64']) check(api+' '+encoding, () => testResponse(api,input,expected,encoding==='Base64'));
  check(api+' Base64 WebView codec', () => testResponse(api,input,expected,true,true));
}
check('unrelated URL not scripted', () => assert.ok(!pattern.test(url('trip.order.get'))));
function passthrough(api, body, status=200) {
  const {result,calls,thrown}=run(api,body,status);
  assert.equal(calls,1);
  assert.equal(thrown,undefined);
  assert.deepEqual(result,{});
}
for (const [api] of cases) {
  for (const encoded of [false,true]) check('MTop error passthrough '+api+' '+(encoded?'Base64':'JSON'), () => {
    const raw=JSON.stringify({ret:['FAIL_SYS_SESSION_EXPIRED::请登录'],data:{message:'保持原样'}});
    passthrough(api,encoded?b64(raw):raw);
  });
  check('HTTP 503 passthrough '+api, () => passthrough(api, JSON.stringify({data:{badgeDTOList:[1]},ret:['SUCCESS::调用成功']}),503));
}
for (const input of [undefined,'','malformed json','{oops','e2JhZA==','[1,2]','null','123','e30=']) {
  check('invalid/missing/unexpected body '+String(input), () => passthrough(cases[0][0],input));
}
check('unmodified valid response stays byte-for-byte unchanged', () => passthrough('trip.badge.query', ' { "ret": ["SUCCESS::调用成功"], "data": {"other":true} } '));
check('valid Base64 with whitespace and no padding (Unicode)', () => {
  const [api,input,expected]=cases[1];
  const raw=b64(JSON.stringify(input)).replace(/=+$/, '').replace(/(.{16})/g,'$1\n');
  const {result,calls,thrown}=run(api,raw);
  assert.equal(calls,1); assert.equal(thrown,undefined);
  assert.deepEqual(JSON.parse(Buffer.from(result.body,'base64').toString('utf8')),expected);
});
check('invalid alphabet Base64 passthrough', () => {
  const raw=b64(JSON.stringify(cases[0][1]));
  passthrough(cases[0][0],raw.slice(0,8)+'!'+raw.slice(8));
});
check('missing response data or invalid success code passes through', () => {
  const api=cases[0][0];
  for (const fixture of [{ret:['SUCCESS::调用成功']},{ret:['FAIL_SYS_TOKEN_EXPIRED::令牌过期'],data:{}},{ret:[],data:{}},{ret:['SUCCESS::调用成功','FAIL::错误'],data:{}}]) {
    passthrough(api,JSON.stringify(fixture));
  }
});
const max = Number(scriptLine.match(/max-size=(-?\d+)/)?.[1] || 1048576);
check('documented iOS body limit', () => assert.equal(max,1048576));
for (const encoded of [false,true]) {
  const step = encoded ? 4 : 1;
  for (const length of [max-step,max,max+step]) check((encoded?'Base64':'JSON')+' byte size '+length+' (host boundary modeled)', () => {
    const fixture=success({badgeDTOList:[1],pad:''});
    const base=Buffer.byteLength(JSON.stringify(fixture));
    // Base64 size is a multiple of 4; pick a source length that encodes to that exact size.
    const decodedLength=encoded?length/4*3:length;
    fixture.data.pad='a'.repeat(decodedLength-base);
    const json=JSON.stringify(fixture);
    const body=encoded?b64(json):json;
    assert.equal(Buffer.byteLength(body),length);
    // The host gate below models Apple's Surge limit, not a real iOS request.
    const observed=Buffer.byteLength(body)>max ? {calls:0,result:{}} : run('trip.badge.query',body);
    if (length>max) {
      assert.equal(observed.calls,0);
      assert.deepEqual(observed.result,{});
    } else {
      assert.equal(observed.calls,1);assert.equal(observed.thrown,undefined);
      const output=JSON.parse(encoded?Buffer.from(observed.result.body,'base64').toString('utf8'):observed.result.body);
      assert.deepEqual(output.data.badgeDTOList,[]);
      assert.equal(output.data.pad.length,decodedLength-base);
    }
  });
}
console.log(JSON.stringify({implementation:upstream?'upstream':'Surge adaptation',passed:pass,failed:fail,mapLocal:24,scriptRoutes:6,bodyLimit:'modeled 1 MiB'},null,2));
process.exitCode=fail?1:0;
