import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { compileDevices,providerProxies,deviceProviderProxies,readSettings,patchSettings,patchRouting,hashBundle,validateBundle,newBundle } from '../shared/config.mjs';
import { settings,fixtureBundle } from './helpers.mjs';
const master='a'.repeat(64),node={id:randomUUID(),name:'东京 "线路"',ipv4:'203.0.113.1',ipv6:'2001:db8::1'};
function device(){return{id:randomUUID(),epoch:randomUUID(),revoked:false,grants:[{nodeId:node.id,routes:['direct'],modes:['split','single4','single6','vision4','vision6']}]};}
test('standard settings preserve independent stack SNI and Short IDs',()=>{const b=fixtureBundle(),s=readSettings(b);assert.equal(s.sni4,'example.com');assert.equal(s.shortIds6[1],'fedcba9876543210');assert.equal(s.path,'/api/v3/updates');});
test('parameter edits preserve original non-panel clients and advanced XHTTP fields',()=>{let b=fixtureBundle(),s=readSettings(b);s.port=8443;s.v6Uplink=true;s.path='/new/path';s.xhttp.serverMaxHeaderBytes=10000;b=patchSettings(b,s);assert.equal(readSettings(b).port,8443);assert.equal(b.files['conf/is_v6_uplink'],true);assert.equal(readSettings(b).xhttp.serverMaxHeaderBytes,10000);assert.equal(b.files['conf/VLESS-443.json'].inbounds[0].settings.clients[0].id,s.uuid);});
test('reject unsafe filenames and malformed port, domains, UUIDs',()=>{for(const name of ['../config.json','conf/../../escape.json','conf/a/b.json','/etc/passwd','conf/../x.json']){const b=fixtureBundle();b.files[name]={};assert.throws(()=>validateBundle(b));}const b=fixtureBundle(),s=readSettings(b);assert.throws(()=>patchSettings(b,{...s,port:8080}));assert.throws(()=>patchSettings(b,{...s,sni4:'$(id).com'}));assert.throws(()=>patchSettings(b,{...s,uuid:'invalid'}));});
test('reject mismatched REALITY key pair before saving',()=>{const b=fixtureBundle(),s=readSettings(b),other=settings();assert.throws(()=>patchSettings(b,{...s,publicKey:other.publicKey}),/公钥与私钥不匹配/);});
test('each device gets distinct stable UUIDs and revoked clients are removed',()=>{const b=fixtureBundle(),d=device(),e=device();const out=compileDevices(b,node,[d,e],master),p=providerProxies(node,out,d,master),q=providerProxies(node,out,e,master);assert.equal(p.length,5);assert.notEqual(p[0].uuid,q[0].uuid);assert.equal(p[0].uuid,providerProxies(node,compileDevices(b,node,[d],master),d,master)[0].uuid);assert.equal(providerProxies(node,compileDevices(out,node,[{...d,revoked:true},e],master),d,master).length,0);});
test('no publication before the device UUID exists in every applicable inbound',()=>{const d=device();assert.deepEqual(providerProxies(node,fixtureBundle(),d,master),[]);});
test('UUID rotation requires newly deployed identity',()=>{const d=device(),b=compileDevices(fixtureBundle(),node,[d],master),rotated={...d,epoch:randomUUID()};assert.equal(providerProxies(node,b,rotated,master).length,0);assert.notEqual(providerProxies(node,b,d,master)[0].uuid,providerProxies(node,compileDevices(b,node,[rotated],master),rotated,master)[0].uuid);});
test('split direction and IPv6 download stay consistent with deployed config',()=>{const d=device(),b=fixtureBundle();b.files['conf/is_v6_uplink']=true;const p=providerProxies(node,compileDevices(b,node,[d],master),d,master)[0];assert.equal(p.server,node.ipv6);assert.equal(p.servername,'www.example.com');assert.equal(p['xhttp-opts'].mode,'stream-up');assert.equal(p['xhttp-opts']['download-settings'].server,node.ipv4);assert.equal(p['reality-opts']['short-id'],'fedcba9876543210');assert.equal(p['xhttp-opts']['uplink-http-method'],'PUT');assert.equal(p['xhttp-opts']['reuse-settings']['max-connections'],'2-3');assert.ok(!('max-concurrency' in p['xhttp-opts']['reuse-settings']));assert.equal(p['xhttp-opts']['download-settings']['reuse-settings']['max-connections'],'3-4');assert.ok(!('max-concurrency' in p['xhttp-opts']['download-settings']['reuse-settings']));assert.ok(!('sc-stream-up-server-secs' in p['xhttp-opts']));});
test('single-stack exports stream-one and migrates default XMUX maxConcurrency idempotently',()=>{
  const d=device(),legacy=fixtureBundle();
  legacy.files['conf/VLESS-443.json'].inbounds[2].streamSettings.xhttpSettings.xmux={maxConcurrency:'16-32',cMaxReuseTimes:0,hMaxRequestTimes:'600-900',hMaxReusableSecs:'1800-3000',hKeepAlivePeriod:0};
  const compiled=compileDevices(legacy,node,[d],master),xmux=compiled.files['conf/VLESS-443.json'].inbounds[2].streamSettings.xhttpSettings.xmux;
  assert.equal(xmux.maxConnections,'2-3');assert.ok(!('maxConcurrency' in xmux));
  assert.equal(hashBundle(compileDevices(compiled,node,[d],master)),hashBundle(compiled));
  const proxies=providerProxies(node,compiled,d,master);
  const single4=proxies.find(p=>p.name.endsWith('single4')),single6=proxies.find(p=>p.name.endsWith('single6'));
  for(const p of [single4,single6]){
    assert.equal(p['xhttp-opts'].mode,'stream-one');
    assert.equal(p['xhttp-opts']['reuse-settings']['max-connections'],'3-4');
    assert.ok(!('max-concurrency' in p['xhttp-opts']['reuse-settings']));
  }
  const custom=fixtureBundle();
  custom.files['conf/VLESS-443.json'].inbounds[2].streamSettings.xhttpSettings.xmux={maxConcurrency:'4-8',cMaxReuseTimes:0};
  const customCompiled=compileDevices(custom,node,[d],master);
  assert.equal(customCompiled.files['conf/VLESS-443.json'].inbounds[2].streamSettings.xhttpSettings.xmux.maxConcurrency,'4-8');
  assert.ok(!('maxConnections' in customCompiled.files['conf/VLESS-443.json'].inbounds[2].streamSettings.xhttpSettings.xmux));
});
test('single stack suppresses unusable modes and server secrets never enter subscriptions',()=>{const d=device(),b=compileDevices(fixtureBundle(),node,[d],master),p=providerProxies({...node,ipv6:''},b,d,master);assert.equal(p.length,2);const text=JSON.stringify(p);assert.ok(!text.includes(readSettings(b).privateKey));assert.ok(!text.includes('decryption'));});
test('custom rules are placed before base blocking rules',()=>{const rule={type:'field',domain:['domain:kimi.ai'],outboundTag:'direct'};const b=patchRouting(fixtureBundle(),{customRules:[rule]});assert.deepEqual(b.files['config.json'].routing.rules[1],rule);assert.equal(b.files['config.json'].routing.rules[2].domain[0],'geosite:cn');});
test('multi-landing relay and failover order produce distinct per-device route UUIDs',()=>{const d=device();const landings=['1','2'].map(id=>({id,name:`落地 ${id}`,landing_ip:'198.51.100.'+id,landing_port:24443,transport_uuid:randomUUID(),encryption:'mlkem768x25519plus.native.0rtt.test',client_uuid:randomUUID()}));d.grants[0].routes=['direct','1','2'];const base=patchRouting(fixtureBundle(),{relay:{role:'line',landings,failover:{enabled:true,interval:'30s',order:['2','1']}}}),b=compileDevices(base,node,[d],master),m=b.files['config.json'];assert.equal(m.routing.balancers[0].tag,'relay-balancer-2');assert.equal(m.routing.balancers[0].fallbackTag,'loop-relay-1');assert.equal(m.routing.balancers[1].fallbackTag,'direct');assert.equal(new Set(providerProxies(node,b,d,master).map(p=>p.uuid)).size,3);assert.ok(m.routing.rules.some(r=>r.user?.some(u=>u.startsWith('panel-'))&&r.balancerTag==='relay-balancer-2'));});
test('relay removal removes all relay clients and generated outbounds',()=>{let b=fixtureBundle();const l={id:'1',name:'A',landing_ip:'198.51.100.1',landing_port:24443,transport_uuid:randomUUID(),encryption:'mlkem768x25519plus.native.0rtt.test',client_uuid:randomUUID()};b=patchRouting(b,{relay:{role:'line',landings:[l],failover:{enabled:false,interval:'60s',order:[]}}});b=patchRouting(b,{relay:{role:'none'}});assert.ok(!b.files['relay.json']);assert.ok(!b.files['config.json'].outbounds.some(o=>o.tag.startsWith('relay-')));assert.ok(!JSON.stringify(b).includes(l.client_uuid));});
test('reject unknown and duplicated failover IDs',()=>{const l={id:'1',name:'A',landing_ip:'198.51.100.1',landing_port:24443,transport_uuid:randomUUID(),encryption:'mlkem768x25519plus.native.0rtt.test',client_uuid:randomUUID()};assert.throws(()=>patchRouting(fixtureBundle(),{relay:{role:'line',landings:[l],failover:{enabled:true,interval:'60s',order:['2']}}}));});
test('hash is key-order invariant',()=>assert.equal(hashBundle({b:2,a:1}),hashBundle({a:1,b:2})));
test('Node and Python hash integers, float exponents, negative zero and Unicode identically',()=>{const value={numbers:[0,-0,1,1.0,1.25,0.000001,1e-7,1e21,9007199254740992,-1.5],text:'测试线路 🗾',nested:{yes:true,no:false,nil:null}};const result=spawnSync(process.platform==='win32'?'python':'python3',['-c',"import sys,json;sys.path.insert(0,'agent');import agent;print(agent.bundle_hash(json.load(sys.stdin)))"],{input:JSON.stringify(value),encoding:'utf8'});assert.equal(result.status,0,result.stderr);assert.equal(result.stdout.trim(),hashBundle(value));});

test('reused landing IDs retain their intended outbound for every original client',()=>{
  for(const ids of [['1','2'],['2','1'],['3','1','2']])for(const enabled of [false,true]){
    const landings=ids.map(id=>({id,name:`Landing ${id}`,landing_ip:`198.51.100.${id}`,landing_port:24443,transport_uuid:randomUUID(),client_uuid:randomUUID(),encryption:'mlkem768x25519plus.native.0rtt.test'}));
    const b=patchRouting(fixtureBundle(),{relay:{role:'line',landings,failover:{enabled,interval:'60s',order:[...ids].reverse()}}}),main=b.files['config.json'];
    for(const inbound of b.files['conf/VLESS-443.json'].inbounds)for(const landing of landings){
      const client=inbound.settings.clients.find(c=>c.id===landing.client_uuid),rule=main.routing.rules.find(r=>r.user?.includes(client.email));
      const tag=enabled?main.routing.balancers.find(v=>v.tag===rule.balancerTag).selector[0]:rule.outboundTag;
      assert.equal(main.outbounds.find(o=>o.tag===tag).settings.address,landing.landing_ip,`${ids}: ${client.email}`);
    }
  }
});

test('custom XHTTP Host survives provider upload/download generation',()=>{
  const d=device(),base=fixtureBundle();base.files['conf/VLESS-443.json'].inbounds[2].streamSettings.xhttpSettings.host='transport.example.com';
  const b=compileDevices(base,node,[d],master),p=providerProxies(node,b,d,master)[0];
  assert.equal(p.servername,'example.com');assert.equal(p['xhttp-opts'].host,'transport.example.com');
  assert.equal(p['xhttp-opts']['download-settings'].host,'transport.example.com');
});

test('each inbound file keeps its native XHTTP fields in exported provider entries',()=>{
  const d=device(),b=fixtureBundle(),second=settings();second.port=8443;second.path='/second';second.xhttp={...second.xhttp,path:second.path,uplinkHTTPMethod:'POST',sessionKey:'other-session'};
  b.files['conf/VLESS-8443.json']=newBundle(second).files['conf/VLESS-8443.json'];
  const proxies=providerProxies(node,compileDevices(b,node,[d],master),d,master);
  const other=proxies.find(p=>p.port===8443&&p.network==='xhttp')['xhttp-opts'];
  assert.equal(other.path,'/second');assert.equal(other['uplink-http-method'],'POST');assert.equal(other['session-key'],'other-session');
  assert.equal(other['download-settings'].path,'/second');
  assert.equal(proxies.find(p=>p.port===443&&p.network==='xhttp')['xhttp-opts']['uplink-http-method'],'PUT');
  assert.ok(!JSON.stringify(proxies).includes(second.privateKey));
});

test('landing dual inbounds and Scheme 1 NAT v4 entry compilation',()=>{
  const d=device(),master='master-test-key-32-chars-minimum!!';
  const entry_uuid=randomUUID(),transport_uuid=randomUUID();
  const landingRelay={role:'landing',transport_uuid,decryption:'mlkem768x25519plus.native.0rtt.key',encryption:'mlkem768x25519plus.native.0rtt.key',listen_port:24443,external_port:34443,landing_ip:'8.8.8.8',peer_ip:'',entry_listen_port:25555,entry_external_port:35555,entry_uuid,entry_decryption:'mlkem768x25519plus.random.0rtt.100-111-1111.75-0-111.50-0-3333.deckey',entry_encryption:'mlkem768x25519plus.random.0rtt.100-111-1111.75-0-111.50-0-3333.enckey'};
  const b=patchRouting(fixtureBundle(),{relay:landingRelay});
  delete b.files['conf/VLESS-443.json'];
  const inbounds=b.files['conf/99_relay_in.json'].inbounds;
  assert.equal(inbounds.length,2);
  assert.equal(inbounds[0].tag,'relay-in');
  assert.equal(inbounds[1].tag,'relay-entry-v4');
  assert.equal(inbounds[1].port,25555);
  assert.equal(inbounds[1].settings.clients[0].id,entry_uuid);

  const landingNode={id:randomUUID(),name:'HK-NAT',ipv4:'8.8.8.8',ipv6:'',enabled:true,settings:null,draft:b,applied:b};
  d.grants=[{nodeId:landingNode.id,routes:['direct'],modes:['vision4']}];
  const compiled=compileDevices(b,landingNode,[d],master);
  landingNode.applied=compiled;
  const entryClients=compiled.files['conf/99_relay_in.json'].inbounds[1].settings.clients;
  assert.ok(entryClients.some(c=>c.email===`panel-${d.id}-direct`));

  const proxies=deviceProviderProxies([landingNode],d,master);
  assert.equal(proxies.length,1);
  assert.equal(proxies[0].port,35555);
  assert.equal(proxies[0].tls,false);
  assert.equal(proxies[0].flow,undefined);
  assert.equal(proxies[0].encryption,'mlkem768x25519plus.random.0rtt.100-111-1111.75-0-111.50-0-3333.enckey');


});

test('line node NAT v4 split dialer-proxy and vision4 entry export',()=>{
  const d=device(),master='master-test-key-32-chars-minimum!!';
  const entry_uuid=randomUUID(),transport_uuid=randomUUID();
  const landing={id:'1',name:'HK-NAT-Landing',landing_ip:'203.0.113.10',landing_port:34443,transport_uuid,client_uuid:randomUUID(),encryption:'mlkem768x25519plus.native.0rtt.key',entry_port:35555,entry_uuid,entry_encryption:'mlkem768x25519plus.random.0rtt.100-111-1111.75-0-111.50-0-3333.enckey='};
  const b=patchRouting(fixtureBundle(),{relay:{role:'line',landings:[landing],failover:{enabled:false,interval:'60s',order:[]}}});
  const lineNode={id:randomUUID(),name:'HK-Line',ipv4:'198.51.100.1',ipv6:'2001:db8::1',enabled:true,settings:settings(),draft:b,applied:b};
  d.grants=[{nodeId:lineNode.id,routes:['1'],modes:['split','single4','vision4']}];
  const compiled=compileDevices(b,lineNode,[d],master);
  lineNode.applied=compiled;
  const proxies=deviceProviderProxies([lineNode],d,master);
  const guardName=`${lineNode.name} · ${landing.name} · NAT-v4-Entry`;
  const splitProxy=proxies.find(p=>p.name.includes('split'));
  assert.ok(splitProxy);
  assert.equal(splitProxy['dialer-proxy'],guardName);

  const single4Proxy=proxies.find(p=>p.name.includes('single4'));
  assert.ok(single4Proxy);
  assert.equal(single4Proxy['dialer-proxy'],guardName);

  const vision4Proxy=proxies.find(p=>p.name.includes('vision4'));
  assert.ok(vision4Proxy);
  assert.equal(vision4Proxy.server,'203.0.113.10');
  assert.equal(vision4Proxy.port,35555);
  assert.equal(vision4Proxy.tls,false);
  assert.equal(vision4Proxy.flow,undefined);
  assert.equal(vision4Proxy.encryption,'mlkem768x25519plus.random.0rtt.100-111-1111.75-0-111.50-0-3333.enckey');

  const guardProxy=proxies.find(p=>p.name===guardName);
  assert.ok(guardProxy);
  assert.equal(guardProxy.server,'203.0.113.10');
  assert.equal(guardProxy.port,35555);
  assert.equal(guardProxy.tls,false);
  assert.equal(guardProxy.flow,undefined);
});
