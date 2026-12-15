'use client';

import { useState } from 'react';
import { Eye, EyeOff, Lock } from 'lucide-react';
import { passwordRules } from './flow';

interface PasswordFieldProps {
  id: string;
  label?: string;
  value: string;
  onChange: (value: string) => void;
  kind: 'current' | 'new' | 'confirm';
}

export default function PasswordField({ id, label = 'Password', value, onChange, kind }: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);
  const action = visible ? 'Hide password' : 'Show password';
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="field-control">
        <Lock className="lead h-4 w-4" aria-hidden="true" />
        <input
          id={id}
          type={visible ? 'text' : 'password'}
          required
          minLength={kind === 'current' ? undefined : 8}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={kind === 'new' ? 'At least 8 characters' : '••••••••'}
          autoComplete={kind === 'current' ? 'current-password' : 'new-password'}
          aria-describedby={kind === 'new' ? 'password-requirements' : undefined}
          className="has-reveal"
        />
        <button
          type="button"
          className="pw-reveal"
          onClick={() => setVisible(!visible)}
          aria-controls={id}
          aria-label={action}
          title={action}
        >
          {visible ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
        </button>
      </div>
      {kind === 'new' && (
        <ul id="password-requirements" className="pw-checklist" aria-live="polite">
          {passwordRules.map(rule => {
            const ok = rule.test(value);
            return (
              <li key={rule.id} className={ok ? 'ok' : 'todo'}>
                <span className="pw-checklist__mark" aria-hidden="true">{ok ? '✓' : '○'}</span>
                <span className="sr-only">{ok ? 'Met' : 'Required'}</span>
                {rule.label}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
