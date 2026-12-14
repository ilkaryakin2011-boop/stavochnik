import Papa from 'papaparse';
import { operationSchema, rootSchema, type Operation, type Profile, type Root } from './domain';

export function download(name: string, value: string, mime: string) {
  const url = URL.createObjectURL(new Blob([value], { type: mime }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function csv(name: string, rows: object[]) {
  download(name, '\uFEFF' + Papa.unparse(rows, { escapeFormulae: true }), 'text/csv;charset=utf-8');
}
export async function boundedText(file: File, max = 12_000_000) {
  if (file.size > max) throw Error('Файл превышает допустимый размер');
  return file.text();
}
export async function readOperations(file: File, profile: Profile) {
  const result = Papa.parse<Record<string, string>>(await boundedText(file, 2_500_000), { header: true, skipEmptyLines: 'greedy' });
  if (result.errors.length || !result.data.length || result.data.length > 15000) throw Error('Проверьте структуру и размер CSV');
  const seen = new Set(profile.operations.map(x => x.id));
  const accounts = new Set(profile.accounts.map(x => x.id));
  const rows: Operation[] = [];
  let duplicates = 0;
  result.data.forEach((value, i) => {
    if (!/^\d+$/.test(value.amount ?? '') || !/^\d+$/.test(value.payout ?? '') || !['true','false'].includes(value.removed)) throw Error('Некорректная сумма или признак отмены в строке ' + (i + 2));
    const parsed = operationSchema.safeParse({ ...value, amount: Number(value.amount), payout: Number(value.payout), removed: value.removed === 'true' });
    if (!parsed.success) throw Error('Проверьте поля строки ' + (i + 2));
    const entry = parsed.data;
    if (seen.has(entry.id)) { duplicates++; return; }
    if (!accounts.has(entry.accountId)) throw Error('Счёт в строке ' + (i + 2) + ' отсутствует в текущем профиле');
    seen.add(entry.id);
    rows.push(entry);
  });
  return { rows, duplicates };
}
const backupFormat = 'esports-arena-aesgcm-1';
const encoder = new TextEncoder();
function toBase64(bytes: Uint8Array) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 16384) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
  }
  return btoa(binary);
}
const fromBase64 = (value: string) => Uint8Array.from(atob(value), character => character.charCodeAt(0));
async function backupKey(password: string, salt: Uint8Array<ArrayBuffer>) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600_000, hash: 'SHA-256' },
    key, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function backup(root: Root, password: string) {
  if (password.length < 12) throw Error('Введите не менее 12 символов');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await backupKey(password, salt);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(backupFormat) },
    key, encoder.encode(JSON.stringify(root)));
  download('esports-arena-backup.json', JSON.stringify({ format: backupFormat, salt: toBase64(salt),
    iv: toBase64(iv), data: toBase64(new Uint8Array(ciphertext)) }), 'application/json');
}
export async function readBackup(file: File, password?: string) {
  const content = JSON.parse(await boundedText(file, 46_000_000));
  if (content?.format !== backupFormat) return rootSchema.parse(content);
  if (!password) return undefined;
  const salt = fromBase64(content.salt);
  const iv = fromBase64(content.iv);
  if (salt.length !== 16 || iv.length !== 12 || typeof content.data !== 'string') throw Error('Копия повреждена');
  let clear: ArrayBuffer;
  try {
    clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(backupFormat) },
      await backupKey(password, salt), fromBase64(content.data));
  } catch { throw Error('Неверный пароль или копия повреждена'); }
  return rootSchema.parse(JSON.parse(new TextDecoder().decode(clear)));
}
