'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const names = {request:'MeituanHornRequest.js', response:'MeituanHornResponse.js'};
let checks = 0;
function run(phase, body, argument = '') {
  const results = [];
  const context = {$request:{body:typeof body==='string'?body:JSON.stringify(body)},
    $response:{body:typeof body==='string'?body:JSON.stringify(body)}, $argument:argument,
    $done:value=>results.push(JSON.parse(JSON.stringify(value))), console:{log(){}}};
  vm.runInNewContext(fs.readFileSync(path.join(root,'Modules/Scripts',names[phase]),'utf8'),context,{timeout:1000});
  assert.equal(results.length,1);
  checks++;
  return results[0];
}
const request = {shark:{etag:'cache-v1',query:'public-options'}, unrelated:{etag:'keep',query:'keep'}};
const refreshed = JSON.parse(run('request',request).body);
assert.deepEqual(refreshed,{...request,shark:{...request.shark,etag:''}});
assert.deepEqual(request.shark.etag,'cache-v1');
for (const value of ['not-json',{}, {shark:[]}, {shark:null}]) assert.deepEqual(run('request',value),{});

const config = {customer:{shark:[{host:'apimobile.meituan.com',blackList:['/existing']},
  {host:'other.meituan.com',paths:['/business']}]}, horn:{version:123,cacheDuration:0}};
for (const asText of [false,true]) {
  const source = {shark:{data:asText?JSON.stringify(config):config,etag:'original'},
    sharkdns:{data:{customer:{enabled:true}},etag:'unchanged'}};
  const patched = JSON.parse(run('response',source).body);
  assert.equal(typeof patched.shark.data,asText?'string':'object');
  const actual = asText?JSON.parse(patched.shark.data):patched.shark.data;
  assert.deepEqual(actual.customer.shark[0].blackList,
    ['/existing','/aggroup/indexTab','/mop/entry/shoppingCartEntry']);
  assert.deepEqual(actual.customer.shark.slice(1),config.customer.shark.slice(1));
  assert.deepEqual(actual.horn,config.horn);
  assert.deepEqual(patched.sharkdns,source.sharkdns);
  assert.equal(patched.shark.etag,'original-uihttp1');
  assert.deepEqual(run('response',patched),{});
}
const mop = JSON.parse(run('response',{shark:{data:{customer:{shark:[{host:'mop.meituan.com'}]}}}}).body);
assert.deepEqual(mop.shark.data.customer.shark[0].blackList,['/mop/entry/shoppingCartEntry']);
for (const source of ['not-json',{}, {shark:{data:'invalid'}},
  {shark:{data:{customer:{shark:[{host:'apimobile.meituan.com',blackList:'unknown-schema'}]}}}},
  {shark:{data:{customer:{shark:[{host:'unrelated.meituan.com'}]}}}}]) {
  assert.deepEqual(run('response',source),{});
}
console.log(`PASS: ${checks} Meituan Horn runtime cases`);

// Both modules can be active. Maoyan must never reintroduce the shared blocks.
const my = fs.readFileSync(path.join(root,'Modules/Maoyan.sgmodule'),'utf8');
const mt = fs.readFileSync(path.join(root,'Modules/Meituan.sgmodule'),'utf8');
const settings = my.match(/^#!arguments=(.+)$/m)[1].split(',').map(s=>s.split(':')[0]);
assert.equal(new Set(settings).size,17);
for (const key of settings) assert.ok(my.includes('{{{'+key+'}}}'),key);
assert.deepEqual(my.match(/^\[Rule\]\n([^[]+)\[Script\]/m)[1].trim().split('\n'),
  ['DOMAIN,ad.maoyan.com,REJECT','DOMAIN,ad.meituan.com,REJECT']);
assert.doesNotMatch(my,/loadbalance|networktunnel|mapi\\?\.dianping|IP-CIDR/);
const routes = [...my.matchAll(/pattern=([^,]+),/g)].map(m=>new RegExp(m[1]));
assert.equal(routes.length,5);
function hits(s){return routes.filter(re=>re.test('https://'+s)).length}
for (const s of [
  'portal-portm.meituan.com/horn_ios?packageName=com.meituan.imovie',
  'portal-portm.meituan.com/horn_ios/mergeRequest?a=1&packageName=com.meituan.imovie&b=2',
  'api.maoyan.com/operation/v3/queryAd.json','api.maoyan.com/mmdb/movie/v5/42.json',
  'config.maoyan.com/api/config/getOperates.json','yanchu.maoyan.com/myshow/ajax/ad/detail'
]) assert.equal(hits(s),1,s);
for (const s of [
  'portal-portm.meituan.com/horn_ios/mergeRequest?packageName=com.meituan.imeituan',
  'portal-portm.meituan.com/horn_ios?packageName=com.meituan.imovie.other',
  'portal-portm.meituan.com/horn_ios?xpackageName=com.meituan.imovie',
  'portal-portm.meituan.com/horn_ios','mapi.dianping.com/mapi/networktunnel.bin',
  'bike.meituan.com/api/multi/loadbalance','api.maoyan.com/order/detail.json'
]) assert.equal(hits(s),0,s);
const allPatterns=[...mt.matchAll(/pattern=([^,]+),/g)].map(m=>new RegExp(m[1]));
for(const h of ['bike','api-map','member','lbsapi','wmapi-mt','npay']){
  assert.ok(!allPatterns.some(re=>re.test('https://'+h+'.meituan.com/')));
}
const cartResult=[];
const cart={data:{resource:{topBannerArea:[1]},goodsList:[{id:42}],checkout:{total:12}}};
vm.runInNewContext(fs.readFileSync(path.join(root,'Modules/Scripts/MeituanCartTopBanner.js'),'utf8'),
  {$request:{url:'https://mop.meituan.com/mop/entry/shoppingCartEntry'},$response:{body:JSON.stringify(cart)},
    $done:v=>cartResult.push(JSON.parse(v.body))},{timeout:1000});
assert.deepEqual(cartResult,[{data:{...cart.data,resource:{topBannerArea:[]}}}]);
console.log('PASS: combined Meituan/Maoyan rules, 17 preferences, package scoping and cart preservation');
