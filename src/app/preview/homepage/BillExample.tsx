import Link from 'next/link';
import { useState } from 'react';
import { ArrowRight, ArrowUpRight, ReceiptText, Smartphone, Wifi, Zap } from 'lucide-react';
import styles from './BillExample.module.css';

const bills = [
  { label: 'Broadband', icon: Wifi, id: 'broadband_complaint', amounts: [32, 32, 32, 32, 32, 48], hint: 'Check the price in your contract against the latest bill.' },
  { label: 'Energy', icon: Zap, id: 'energy_dispute', amounts: [76, 88, 74, 81, 79, 119], hint: 'Compare the reading on your bill with your own meter reading.' },
  { label: 'Mobile', icon: Smartphone, id: 'mobile_contract', amounts: [20, 20, 23, 20, 20, 29], hint: 'Look for an add-on or a discount that has just expired.' },
];
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'];

export default function BillExample() {
  const [bill, setBill] = useState(bills[0]);
  const latest = bill.amounts.at(-1)!;
  const increase = latest - bill.amounts.at(-2)!;
  return (
    <div className={styles.example}>
      <div className={styles.header}>
        <strong><ReceiptText size={20} aria-hidden /> Bill tracker</strong>
        <span>Example</span>
      </div>
      <div className={styles.options} role="group" aria-label="Choose an example bill">
        {bills.map(item => (
          <button key={item.id} type="button" aria-pressed={item === bill} onClick={() => setBill(item)}>
            <item.icon size={16} aria-hidden /> {item.label}
          </button>
        ))}
      </div>
      <div aria-live="polite" aria-atomic="true">
        <div className={styles.total}>
          <div>June bill<strong>£{latest}.00</strong></div>
          <span><ArrowUpRight size={16} aria-hidden /> £{increase} more than May</span>
        </div>
        <div className={styles.plot} role="img" aria-label={bill.amounts.map((a, i) => months[i] + ' £' + a).join(', ')}>
          {bill.amounts.map((amount, index) => (
            <div key={index}>
              <span>£{amount}</span>
              <i style={{ height: (amount / latest) * 70 + '%' }} />
              {months[index]}
            </div>
          ))}
        </div>
        <Link className={styles.next} href={'/check?category=' + bill.id}>
          <span><strong>Does that look right?</strong>{bill.hint}</span>
          <ArrowRight size={22} aria-hidden />
          <span className="sr-only">Check my {bill.label.toLowerCase()} case</span>
        </Link>
      </div>
    </div>
  );
}
