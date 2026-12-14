import { invoke, isTauri } from '@tauri-apps/api/core';
import { create } from 'zustand';
import { initial, rootSchema, type Root } from './domain';

export const native = isTauri();
const key = 'esports-arena-preview-v1';
type State = { data: Root; revision: number; ready: boolean; busy: boolean; phase: string; error: string };
export const useStore = create<State>(() => ({ data: initial(), revision: 0, ready: false, busy: false, phase: 'Инициализация приложения', error: '' }));
export type Provider = 'pandascore' | 'openai';
export async function initialize() {
  useStore.setState({ error: '', phase: 'Загрузка настроек и локальных данных' });
  try {
    const stored = native ? await invoke<{ revision: number; data: unknown }>('read_state') : { revision: 0, data: JSON.parse(localStorage.getItem(key) ?? 'null') as unknown };
    useStore.setState({ data: stored.data ? rootSchema.parse(stored.data) : initial(), revision: stored.revision, ready: true });
  } catch (error) {
    useStore.setState({ error: String(error), ready: false });
  }
}
let queue: Promise<unknown> = Promise.resolve();
export function update(edit: (root: Root) => void) {
  const next = queue.then(async () => {
    useStore.setState({ busy: true });
    try {
      if (native) await reloadIfChanged();
      const { data, revision } = useStore.getState();
      const draft = structuredClone(data);
      edit(draft);
      const validated = rootSchema.parse(draft);
      const nextRevision = native ? await invoke<number>('write_state', { revision, data: validated }) : revision + 1;
      if (!native) localStorage.setItem(key, JSON.stringify(validated));
      useStore.setState({ data: validated, revision: nextRevision });
    } finally { useStore.setState({ busy: false }); }
  });
  queue = next.catch(() => undefined);
  return next;
}
async function reloadIfChanged(){
  const stored=await invoke<{revision:number,data:unknown}>('read_state');
  if(stored.revision>useStore.getState().revision&&stored.data)
    useStore.setState({data:rootSchema.parse(stored.data),revision:stored.revision});
}
export function refreshLocalJournal(){
  if(!native||!useStore.getState().ready)return;
  queue=queue.then(reloadIfChanged).catch(()=>undefined);
}
export async function credential(provider: Provider, secret: string) {
  await invoke('save_key', { provider, secret });
}
export async function providerStatus() {
  return native ? invoke<{ pandascore: boolean; openai: boolean }>('key_status') : { pandascore: false, openai: false };
}
export const listModels = () => invoke<string[]>('list_models');
export const loadRemoteMatches = () => invoke<{ game: string; rows: unknown[] }[]>('load_matches');
export const requestPrediction = (model: string, context: unknown) => invoke<{text:string|null,status:string,input:number|null,output:number|null}>('request_prediction', { model, context });
