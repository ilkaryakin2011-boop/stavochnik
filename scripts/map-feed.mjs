// Node 24. Build a single import file without opening the private journal.
import { readFileSync, writeFileSync } from 'node:fs';
import { request, estimate } from '../src/map-model.ts';
const [contextFile, historyFile, output] = process.argv.slice(2);
if (!output) throw Error('node scripts/map-feed.mjs context.json history.json map.json');
const read = path => JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''));
const data = request.parse({...read(contextFile), history:read(historyFile)});
const result = estimate(data, {id:data.matchId,game:data.game,status:'live',score:[0,0],format:9,teams:data.teams.map(id=>({id}))});
const bytes = JSON.stringify(data);
if(Buffer.byteLength(bytes)>5000000) throw Error('Файл больше 5 МБ');
writeFileSync(output, bytes, {flag:'wx'});
console.log('Готово. Карт для оценки длительности',result.samples,'Медиана в минутах',result.median);
