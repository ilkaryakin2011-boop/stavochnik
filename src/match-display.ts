import type {Match,Profile} from './domain';

export function scheduleStatus(match:Match, clock=Date.now()){
  return match.status==='upcoming' && Date.parse(match.starts)<clock-15*60_000
    ? 'unconfirmed' : match.status;
}
export function tierLabel(tier:string){
  const legacy=/^Уровень ([abcd]) · PandaScore$/i.exec(tier);
  if(legacy)return 'Тир '+legacy[1].toUpperCase()+' · PandaScore';
  return tier.replace(/^Tier-1/,'Тир 1').replace(/^Уровень не указан$/,'Тир не указан');
}
export function aiSeriesPick(profile:Profile,match:Match){
  const prediction=profile.predictions[match.id];
  const pick=match.chatPicks?.ai??(prediction&&prediction.snapshot.teams[prediction.analysis.pick==='left'?0:1].id);
  return match.teams.find(team=>team.id===pick);
}
