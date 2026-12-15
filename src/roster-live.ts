import {useEffect} from 'react';
import {create} from 'zustand';
import {games,type Game,type Profile} from './domain';
import {loadRosterNet,type unpack} from './roster-net';
import {samples, type Sample} from './roster-samples';

type Network = ReturnType<typeof unpack>;
type Report = {series:number; withSquads:number; latest?:string};
type Model = {report:Report; predict:ReturnType<Network['adapter']>['predict']};
type Status = Partial<Record<Game,Report|'error'>>;
export const useLiveStatus = create<Status>(()=>({}));
const cache = new Map<Game,{signature:string; ready:Promise<Model>}>();

export async function fitLive(network:Network,rows:Sample[],asOf:number):Promise<Model> {
  const layer=network.adapter();
  let pause=performance.now(),withSquads=0;
  for (const row of rows) {
    layer.learn(row,asOf);
    if (row.a.players.length && row.b.players.length) withSquads++;
    if (performance.now()-pause>10) {
      await new Promise(resolve=>setTimeout(resolve,0));
      pause=performance.now();
    }
  }
  const last=rows.at(-1);
  return {predict:layer.predict, report:{series:rows.length,withSquads,
    latest:last?new Date(last.end).toISOString():undefined}};
}

export function liveModel(profile:Profile, game:Game, at:number, exclude?:string) {
  const rows=samples(profile,game,at,exclude);
  // Round only the decay clock; eligibility always uses the actual prediction time.
  const asOf=Math.floor(at/86400000)*86400000;
  const signature=JSON.stringify([asOf,rows]);
  const current=cache.get(game);
  if (current?.signature===signature) return current.ready;
  const ready=loadRosterNet(game).then(network=>fitLive(network,rows,asOf));
  cache.set(game,{signature,ready});
  ready.catch(()=>{ if (cache.get(game)?.ready===ready) cache.delete(game); });
  return ready;
}

// Both schedule refreshes and independently arriving team histories update the profile.
// Only changed training inputs cause a new fit. The journal is also the restart checkpoint.
export function useRosterLearning(profile:Profile, enabled:boolean) {
  useEffect(()=>{
    if (!enabled) {
      cache.clear();
      useLiveStatus.setState({},true);
      return;
    }
    let active=true;
    const refresh=()=> {
      const at=Date.now();
      for (const game of games) {
        void liveModel(profile, game, at).then(model=>{
          if (active) useLiveStatus.setState({[game]:model.report});
        }).catch(()=>{ if (active) useLiveStatus.setState({[game]:'error'}); });
      }
    };
    const first=setTimeout(refresh,250);
    const timer=setInterval(refresh,3600000);
    return ()=>{active=false;clearTimeout(first);clearInterval(timer);};
  },[profile,enabled]);
}
