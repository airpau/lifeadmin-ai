import { useState } from 'react';
import { Headphones, Smartphone, Wifi, Zap } from 'lucide-react';
import s from './page.module.css';

const payments = [
  { name: 'Broadband', icon: Wifi, days: 1, pence: 2800 },
  { name: 'Music subscription', icon: Headphones, days: 4, pence: 1099 },
  { name: 'Mobile plan', icon: Smartphone, days: 12, pence: 1400 },
  { name: 'Electricity', icon: Zap, days: 23, pence: 7400 },
];

const pounds = (pence: number) => '£' + (pence / 100).toFixed(2);

export default function Briefing() {
  const [period, setPeriod] = useState(7);
  const bills = payments.filter(item => item.days <= period);

  return (
    <figure className={s.briefing}>
      <figcaption>
        Example briefing
        <div className={s.switcher} role="group" aria-label="Example briefing period">
          {[7, 30].map(days => (
            <button key={days} type="button" aria-pressed={period === days} data-action="period_changed"
              onClick={() => setPeriod(days)}>{days} days</button>
          ))}
        </div>
      </figcaption>
      <div aria-live="polite" aria-atomic="true">
        <div className={s.due}>
          <strong>{pounds(bills.reduce((sum, item) => sum + item.pence, 0))}</strong>
          {bills.length} bills due
        </div>
        <ul>
          {bills.map(({ name, icon: Icon, pence, days }) => (
            <li key={name}>
              <div className={s.icon}><Icon size={21} aria-hidden /></div>
              <div>{name}<small>{days === 1 ? 'Tomorrow' : 'In ' + days + ' days'}</small></div>
              <strong>{pounds(pence)}</strong>
            </li>
          ))}
        </ul>
      </div>
    </figure>
  );
}
