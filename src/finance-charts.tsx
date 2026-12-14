import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChartNoAxesCombined } from 'lucide-react';
import { Empty } from './ui';
import { displayDate, money, type Currency, type Settings, type financials } from './domain';

export const chartModes = [['balance', 'Банкролл'], ['profit', 'Прибыль'], ['cash', 'Пополнения и выводы'], ['expenses', 'Расходы']] as const;
export type ChartMode = typeof chartModes[number][0];
export function FinanceChart({ points, mode, currency, settings }: { points: ReturnType<typeof financials>['points']; mode: ChartMode; currency: Currency; settings: Settings }) {
  const series = mode === 'cash' ? [['deposits', 'Пополнения'], ['withdrawals', 'Выводы']] : [[mode, chartModes.find(x => x[0] === mode)?.[1] ?? '']];
  if (!points.length) return <Empty icon={ChartNoAxesCombined} title="Динамика появится здесь" detail="Добавьте счёт и операции, чтобы увидеть изменения." />;
  return <div className="finance-chart" role="img" aria-label="График финансовой динамики">
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <AreaChart data={points} margin={{ top: 10, left: 0, right: 12, bottom: 0 }}>
        <defs><linearGradient id="finance-area" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#e9e9ee" stopOpacity={.40}/><stop offset="100%" stopColor="#bfbfc8" stopOpacity={.025}/></linearGradient></defs>
        <CartesianGrid vertical={false} stroke="var(--chart-grid)"/>
        <YAxis width={72} tickLine={false} axisLine={false} tick={{ fill: '#a3a3aa', fontSize: 11 }} tickFormatter={value => money(Number(value), currency)} domain={mode === 'balance' ? ['auto', 'auto'] : ['auto', 'auto']} tickCount={5}/>
        <XAxis dataKey="day" tickLine={false} axisLine={{ stroke: 'var(--border)' }} tickMargin={11} minTickGap={23}
          tick={{ fill: '#a3a3aa', fontSize: 11 }} tickFormatter={value => displayDate(String(value) + 'T12:00:00Z', settings, false)}/>
        <Tooltip cursor={{ stroke: '#777780', strokeDasharray: '3 5' }} contentStyle={{ background: '#171719', border: '1px solid #3a3a40', borderRadius: 10 }}
          labelFormatter={value => displayDate(String(value) + 'T12:00:00Z', settings, false)} formatter={(value, name) => [money(Number(value), currency), name]}/>
        {series.map(([key, name], i) => <Area key={key} type="linear" dataKey={key} name={name} fill={i ? 'transparent' : 'url(#finance-area)'} stroke={i ? '#8b8b91' : '#f5f5f5'}
          strokeWidth={2} strokeDasharray={i ? '5 4' : undefined} dot={points.length === 1} activeDot={{ r: 4 }} isAnimationActive={settings.motion && !matchMedia('(prefers-reduced-motion: reduce)').matches} animationDuration={400}/>)}
      </AreaChart>
    </ResponsiveContainer>
  </div>;
}
