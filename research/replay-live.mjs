// Run from the repository root with node research/replay-live.mjs.
// Compare on the SAME series. Model selection, lineups and cutoffs do not depend on the winner.
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import Papa from 'papaparse';
import {createServer} from 'vite';

const day=86400000;
const csv=gunzipSync(readFileSync('research/season/ledger.csv.gz')).toString('utf8');
const parsed=Papa.parse(csv,{header:true,skipEmptyLines:true});
if(parsed.errors.length) throw Error(parsed.errors[0].message);
const vite=await createServer({configFile:false,server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true}});
try {
  const {unpack}=await vite.ssrLoadModule('/src/roster-net.ts');
  for(const game of ['cs','dota']) {
    const net=unpack(JSON.parse(readFileSync('src/assets/roster/'+game+'.json','utf8')));
    const rows=parsed.data.filter(r=>r.game===game && r.verified==='1').map(r=>{
      const side=k=>({id:r[k+'_id'],team:r[k+'_id'],players:r['roster_'+k].split('|').filter(Boolean).map(name=>({name}))});
      return {id:r.series_id,start:Number(r.start)*1000,end:Date.parse(r.settled_at),
        a:side('a'),b:side('b'),won:r.actual_id===r.a_id};
    });
    if(rows.some(r=>!(r.start<r.end))) throw Error('Invalid settlement time');
    const ended=rows.slice().sort((a,b)=>a.end-b.end || a.id.localeCompare(b.id));
    const counts={game,total:rows.length,baseEligible:0,liveEligible:0,paired:0,baseHits:0,liveHits:0,liveAllHits:0,invalid:0};
    for(let at=Date.parse('2022-07-01T00:00:00Z');at<Date.parse('2023-07-01T00:00:00Z');at+=day) {
      const layer=net.adapter();
      for(const r of ended.filter(r=>r.end<at && r.end>at-90*day).slice(-6000)) {
        const full=s=>s.players.length===5?s:{...s,players:[]};
        layer.learn({...r,a:full(r.a),b:full(r.b)},at);
      }
      for(const row of rows) {
        if(row.start<at || row.start>=at+day) continue;
        const arch=s=>({team:s.team,players:s.players.map(p=>p.name)});
        let base,live;
        try {
          base=net(arch(row.a),arch(row.b));
          live=layer.predict(row.a,row.b);
        } catch(e) {
          if(!/игрок указан/.test(String(e))) throw e;
          counts.invalid++;
          continue;
        }
        const eligible=x=>x.left!==50 && x.coverage.every(c=>c.playersKnown>=3);
        if(eligible(base)) counts.baseEligible++;
        if(!eligible(live)) continue;
        counts.liveEligible++;
        counts.liveAllHits+=Number((live.left>50)===row.won);
        if(!eligible(base)) continue;
        counts.paired++;
        counts.baseHits+=Number((base.left>50)===row.won);
        counts.liveHits+=Number((live.left>50)===row.won);
      }
    }
    console.log(counts);
  }
} finally { await vite.close(); }
