// SPDX-License-Identifier: MIT
// Check the exact rule mapping and pinned URL: node tests/fliggy_runtime.cjs
// Optional offline run of the original author’s script (not redistributed):
// node tests/fliggy_runtime.cjs --upstream /path/to/Fliggy/Fliggy.js /path/to/Fliggy/Fliggy.plugin
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const upstream = process.argv[2] === '--upstream';
const revision = 'b070bea699bd9e95ee8f6c23fa56fbfc1830a396';
const script = upstream ? fs.readFileSync(process.argv[3], 'utf8') : null;
const source = upstream ? fs.readFileSync(process.argv[4], 'utf8') : null;
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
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
check('precise upstream script reference and unchanged script parameters', () => {
  assert.ok(scriptLine.includes('script-path=https://raw.githubusercontent.com/xingjiu29/Fliggy/' + revision + '/Fliggy.js, requires-body=true, binary-body-mode=false, timeout=30'));
  assert.ok(!scriptLine.includes('max-size='));
});
if (upstream) check('compare exact upstream Map Local, Script URL and four domain rules', () => {
  assert.equal(digest(script), 'd54561a99db9df1977adf637add8a3f60ed4513a4d61bdfc3023dc8e68a43d8d');
  assert.equal(digest(source), '147ac6a202864fa0d175059f4a489853edc414d79938fdda05039f761e7ad69b');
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
  // The author always emits Base64, regardless of the input representation.
  const value = JSON.parse(Buffer.from(result.body,'base64').toString('utf8'));
  assert.deepEqual(value,expected);
};
for (const [api,input,expected] of cases) {
  check('script URL ' + api, () => assert.ok(pattern.test(url(api))));
  if (upstream) {
    for (const encoding of ['JSON','Base64']) check(api+' '+encoding+' => upstream Base64', () => testResponse(api,input,expected,encoding==='Base64'));
  }
}
check('unrelated URL not scripted', () => assert.ok(!pattern.test(url('trip.order.get'))));
check('body buffer uses documented Surge iOS default', () => assert.equal(Number(scriptLine.match(/max-size=(-?\d+)/)?.[1] || 1048576),1048576));
if (upstream) {
  // Verify original observed behaviour without silently changing it.
  check('original malformed JSON handling', () => {
    const {result,calls,thrown}=run(cases[0][0],'{oops');
    assert.equal(calls,1);
    assert.deepEqual(result,{});
    assert.equal(thrown.message,'parse');
  });
  check('original splash script transforms error envelope', () => {
    const {result,calls,thrown}=run(cases[0][0],JSON.stringify({ret:['FAIL_SYS_SESSION_EXPIRED::请登录'],data:{message:'fixture'}}));
    assert.equal(calls,1);
    assert.equal(thrown,undefined);
    const output=JSON.parse(Buffer.from(result.body,'base64').toString('utf8'));
    assert.deepEqual(output.ret,['SUCCESS::调用成功']);
  });
}
console.log(JSON.stringify({implementation:'pinned original upstream',passed:pass,failed:fail,mapLocal:24,scriptRoutes:6,runtimeTested:upstream,deviceTested:false},null,2));
process.exitCode=fail?1:0;
