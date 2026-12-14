import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { native } from './storage';

type Status = { enabled: boolean; port: number; available: boolean; netbird: { url: string; fingerprint: string } | null };
export function PhoneSettings({ notify }: { notify: (message: string) => void }) {
  const [status, setStatus] = useState<Status>();
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [ip, setIp] = useState('');
  useEffect(() => {
    if (native) void invoke<Status>('sync_status').then(setStatus).catch(error => notify(String(error)));
  }, [notify]);
  async function change(disconnect: boolean) {
    setBusy(true);
    try {
      if (disconnect) { await invoke('disconnect_phone'); setToken(''); }
      else setToken(await invoke<string>('pair_phone'));
      setStatus(await invoke<Status>('sync_status'));
    } catch (error) { notify(String(error)); }
    finally { setBusy(false); }
  }
  async function netbird(disconnect: boolean) {
    setBusy(true);
    try {
      if (disconnect) await invoke('disable_netbird');
      else await invoke('enable_netbird', { address: ip });
      setStatus(await invoke<Status>('sync_status'));
    } catch (error) { notify(String(error)); }
    finally { setBusy(false); }
  }
  if (!native) return null;
  return <section className="section-divider">
    <h2>Телефон</h2>
    <p className="muted">Подключите телефон и ноутбук к одной частной сети. Для NetBird введите IPv4 ноутбука из списка устройств NetBird.</p>
    <form className="form-grid" onSubmit={event => { event.preventDefault(); void netbird(false); }}>
      <label>IPv4 ноутбука в NetBird<input value={ip} onChange={event => setIp(event.target.value)} placeholder="100.64.0.10" required/></label>
      <div className="settings-buttons"><button className="secondary" disabled={busy}>Включить NetBird</button>
        {status?.netbird && <button className="subtle" type="button" disabled={busy} onClick={() => void netbird(true)}>Выключить NetBird</button>}</div>
      {status?.netbird && <>
        <label className="full">HTTPS-адрес <input readOnly value={status.netbird.url} onFocus={event => event.currentTarget.select()}/></label>
        <label className="full">Отпечаток сертификата <input readOnly value={status.netbird.fingerprint} onFocus={event => event.currentTarget.select()}/></label>
      </>}
    </form>
    <details className="section-divider">
      <summary>Tailscale</summary>
      <code>tailscale serve --bg {status?.port ?? 8963}</code>
    </details>
    <div className="settings-buttons">
      <button className="secondary" disabled={busy || !status?.available} onClick={() => void change(false)}>{status?.enabled ? 'Заменить код привязки' : 'Создать код привязки'}</button>
      {status?.enabled && <button className="subtle" disabled={busy} onClick={() => void change(true)}>Отключить телефон</button>}
    </div>
    {status && !status.available && <p className="negative">Порт синхронизации занят. Перезапустите приложение, когда порт освободится.</p>}
    {token && <label>Одноразово перенесите код в приложение на телефоне
      <input type="text" readOnly value={token} onFocus={event => event.currentTarget.select()} autoComplete="off" spellCheck={false}/>
    </label>}
  </section>;
}
