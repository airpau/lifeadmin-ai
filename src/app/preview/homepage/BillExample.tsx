import Link from 'next/link';
import { useState } from 'react';
import { ArrowRight, ArrowUpRight, ChartNoAxesColumn, Smartphone, Wifi, Zap } from 'lucide-react';
import s from './BillExample.module.css';

const bills = [
  { label: 'Broadband', icon: Wifi, id: 'broadband_complaint', amounts: [32, 32, 32, 32, 32, 48], hint: 'Has an introductory discount ended?' },
  { label: 'Energy', icon: Zap, id: 'energy_dispute', amounts: [76, 88, 74, 81, 79, 119], hint: 'Does the bill match your meter reading?' },
  { label: 'Mobile', icon: Smartphone, id: 'mobile_contract', amounts: [20, 20, 23, 20, 20, 29], hint: 'Is there an add-on you didn’t ask for?' },
];
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'];

export default function BillExample() {
  const [bill, setBill] = useState(bills[0]);
  const latest = bill.amounts.at(-1)!;
  const increase = latest - bill.amounts.at(-2)!;
  return (
    <div className={s.frame} data-track="example">
      <svg className={s.rings} viewBox="0 0 700 620" aria-hidden fill="none">
        {Array.from({ length: 13 }, (_, i) =>
          <ellipse key={i} cx="350" cy="310" rx={260 + 8 * i} ry={194 + 6 * i} transform={`rotate(${-18 - i * 1.6} 350 310)`} />
        )}
      </svg>
      <figure className={s.example}>
        <figcaption>
          <ChartNoAxesColumn size={22} strokeWidth={2.8} aria-hidden /> Bill tracker
          <span>Example</span>
        </figcaption>
        <div className={s.options} role="group" aria-label="Choose an example bill">
          {bills.map(item => (
            <button key={item.id} type="button" aria-pressed={item === bill} onClick={() => setBill(item)} data-action="sample_changed">
              <item.icon size={16} aria-hidden /> {item.label}
            </button>
          ))}
        </div>
        <div aria-live="polite" aria-atomic="true">
          <div className={s.total}>
            <div>June bill<strong>£{latest}.00</strong></div>
            <span><ArrowUpRight size={16} aria-hidden /> £{increase} more than May</span>
          </div>
          <div className={s.plot} role="img" aria-label={bill.amounts.map((a, i) => months[i] + ' £' + a).join(', ')}>
            {bill.amounts.map((amount, index) => (
              <div key={index}>
                <span>£{amount}</span>
                <i style={{ height: (amount / latest) * 68 + '%' }} />
                {months[index]}
              </div>
            ))}
          </div>
          <Link className={s.next} href={'/check?category=' + bill.id}>
            <span>{bill.hint}<strong>Check my {bill.label.toLowerCase()} case</strong></span>
            <ArrowRight size={19} aria-hidden />
          </Link>
        </div>
      </figure>
    </div>
  );
}
