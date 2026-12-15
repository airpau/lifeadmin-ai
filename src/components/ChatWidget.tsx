'use client';

import { useState, useRef, useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { MessageCircle, X, Send, Loader2 } from 'lucide-react';
import Image from 'next/image';
import { PieChart, Pie, Cell, BarChart, Bar, XAxis, YAxis, ResponsiveContainer, Tooltip } from 'recharts';
import { mentionsRetiredFeature } from '@/lib/retired-features';
import { isAtLeastEssential } from '@/lib/tier-rank';

const CHART_COLORS = ['#34d399', '#a78bfa', '#3b82f6', '#f59e0b', '#ef4444', '#64748b', '#ec4899', '#14b8a6'];

type ChartPoint = { name: string; value: number };

function isChartPoint(point: unknown): point is ChartPoint {
  return !!point && typeof point === 'object'
    && 'name' in point && typeof point.name === 'string'
    && 'value' in point && typeof point.value === 'number' && Number.isFinite(point.value);
}

function parseChart(text: string) {
  let chart: unknown;
  try {
    chart = JSON.parse(text);
  } catch {
    return null;
  }
  if (!chart || typeof chart !== 'object'
    || !('chart_type' in chart) || (chart.chart_type !== 'pie' && chart.chart_type !== 'bar')
    || !('data' in chart) || !Array.isArray(chart.data) || !chart.data.every(isChartPoint)) return null;
  return {
    chart_type: chart.chart_type,
    title: 'title' in chart && typeof chart.title === 'string' ? chart.title : undefined,
    data: chart.data,
  };
}

function InlineChart({ chartJson }: { chartJson: string }) {
  const chart = parseChart(chartJson);
  if (!chart) return null;

  const tooltipStyle = { background: '#0f172a', border: '1px solid #1e293b', borderRadius: '6px', fontSize: '11px' };

  if (chart.chart_type === 'pie') {
    return (
      <div className="my-2 bg-white rounded-lg p-3">
        {chart.title && <p className="text-xs text-slate-900 font-medium mb-2">{chart.title}</p>}
        <ResponsiveContainer width="100%" height={160}>
          <PieChart>
            <Pie data={chart.data} cx="50%" cy="50%" innerRadius={30} outerRadius={55} paddingAngle={2} dataKey="value" nameKey="name">
              {chart.data.map((_, i) => <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />)}
            </Pie>
            <Tooltip contentStyle={tooltipStyle} itemStyle={{ color: '#e2e8f0' }} formatter={(v) => [`£${v}`, '']} />
          </PieChart>
        </ResponsiveContainer>
        <div className="flex flex-wrap gap-2 mt-1">
          {chart.data.map((d, i) => (
            <span key={i} className="text-[9px] text-slate-500 flex items-center gap-1">
              <span className="w-2 h-2 rounded-full inline-block" style={{ background: CHART_COLORS[i % CHART_COLORS.length] }} />
              {d.name}: £{d.value}
            </span>
          ))}
        </div>
      </div>
    );
  }

  if (chart.chart_type === 'bar') {
    return (
      <div className="my-2 bg-white rounded-lg p-3">
        {chart.title && <p className="text-xs text-slate-900 font-medium mb-2">{chart.title}</p>}
        <ResponsiveContainer width="100%" height={160}>
          <BarChart data={chart.data}>
            <XAxis dataKey="name" tick={{ fill: '#64748b', fontSize: 10 }} axisLine={false} tickLine={false} />
            <YAxis tick={{ fill: '#64748b', fontSize: 10 }} axisLine={false} tickLine={false} width={40} />
            <Tooltip contentStyle={tooltipStyle} itemStyle={{ color: '#e2e8f0' }} formatter={(v) => [`£${v}`, '']} />
            <Bar dataKey="value" radius={[4, 4, 0, 0]}>
              {chart.data.map((_, i) => <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    );
  }

  return null;
}

function renderAssistantMessage(content: string) {
  // Split content into text and chart blocks
  // Chart blocks are marked as :::chart {...} :::
  const parts = content.split(/(:::chart\s*\{[\s\S]*?\}\s*:::)/g);

  return parts.filter(Boolean).map((part, i) => {
    // Check if this is a chart block
    const chartMatch = part.match(/:::chart\s*(\{[\s\S]*?\})\s*:::/);
    if (chartMatch) {
      return <InlineChart key={i} chartJson={chartMatch[1]} />;
    }

    // Regular text — render with markdown-lite formatting
    return part.split('\n').filter(Boolean).map((line, j) => {
      if (line.startsWith('- ') || line.startsWith('• ')) {
        return <p key={`${i}-${j}`} className="pl-3 before:content-['•'] before:mr-2 before:text-mint-400">{line.replace(/^[-•]\s*/, '')}</p>;
      }
      if (line.startsWith('**') && line.endsWith('**')) {
        return <p key={`${i}-${j}`} className="font-semibold text-slate-900">{line.replace(/\*\*/g, '')}</p>;
      }
      return <p key={`${i}-${j}`}>{line.replace(/\*\*(.*?)\*\*/g, '$1')}</p>;
    });
  });
}

interface Message {
  role: 'user' | 'assistant';
  content: string;
}

export default function ChatWidget() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        // Use sessionStorage so chat clears on new browser session
        const saved = sessionStorage.getItem('pb_chat_history');
        if (saved) {
          const history = JSON.parse(saved);
          if (Array.isArray(history)) return history.filter((entry: Message) =>
            typeof entry?.content === 'string' && (entry.role === 'user' ||
              (entry.role === 'assistant' && !mentionsRetiredFeature(entry.content))));
        }
      } catch {}
    }
    return [];
  });
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState<string | null>(null);
  const [userTier, setUserTier] = useState<string>('free');
  const [escalatedTicket, setEscalatedTicket] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const [hidden, setHidden] = useState(false);
  const [showTeaser, setShowTeaser] = useState(false);
  const pathname = usePathname();

  // Teaser is available but does not auto-open. The chat bubble icon is sufficient.
  // Users can still see the teaser if triggered by explicit interaction in the future.

  useEffect(() => {
    const check = () => setHidden(document.body.dataset.hideChat === 'true');
    check();
    const observer = new MutationObserver(check);
    observer.observe(document.body, { attributes: true, attributeFilter: ['data-hide-chat'] });
    return () => observer.disconnect();
  }, []);

  // Listen for external open requests (e.g. from nudge banners)
  useEffect(() => {
    const handler = () => setOpen(true);
    window.addEventListener('paybacker:open_chat', handler);
    return () => window.removeEventListener('paybacker:open_chat', handler);
  }, []);

  // Persist chat history to localStorage
  useEffect(() => {
    if (typeof window !== 'undefined' && messages.length > 0) {
      try {
        sessionStorage.setItem('pb_chat_history', JSON.stringify(messages));
      } catch {}
    }
  }, [messages]);

  // Fetch user's plan tier when chat opens
  useEffect(() => {
    if (open) {
      fetch('/api/stripe/sync', { method: 'POST' })
        .then(r => r.json())
        .then(d => { if (d.tier) setUserTier(d.tier); })
        .catch(() => {});
    }
  }, [open]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const sendMessage = async () => {
    const text = input.trim();
    if (!text || loading) return;

    const userMessage: Message = { role: 'user', content: text };
    const updatedMessages = [...messages, userMessage];
    setMessages(updatedMessages);
    setInput('');
    setLoading(true);

    // Detect if this message is likely about subscriptions for loading indicator
    const lowerText = text.toLowerCase();
    const isSubRequest = /subscri|add\s|remove\s|delete\s|cancel\s|show\s(my|all)|list\s|update\s|change\s|edit\s|how much|renewal/.test(lowerText);
    setLoadingMessage(isSubRequest ? 'Checking your subscriptions...' : null);

    try {
      const distinctId = typeof window !== 'undefined' ? localStorage.getItem('pb_distinct_id') : null;
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: updatedMessages, tier: userTier, distinctId }),
      });

      const data = await res.json();
      if (data.toolsUsed) {
        setLoadingMessage(null);
      }
      const reply = data.reply;

      // Execute any dashboard commands in the response
      const dashboardCmds = reply.match(/:::dashboard\s*(\{[\s\S]*?\})\s*:::/g);
      if (dashboardCmds) {
        for (const cmd of dashboardCmds) {
          const jsonMatch = cmd.match(/:::dashboard\s*(\{[\s\S]*?\})\s*:::/);
          if (jsonMatch) {
            try {
              const parsed = JSON.parse(jsonMatch[1]);
              if (parsed.action === 'reset') {
                fetch('/api/dashboard-layout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'reset' }) });
              } else if (parsed.action === 'show' && parsed.widget) {
                fetch('/api/dashboard-layout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'update_widget', widgetId: parsed.widget, changes: { visible: true } }) });
              } else if (parsed.action === 'hide' && parsed.widget) {
                fetch('/api/dashboard-layout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'update_widget', widgetId: parsed.widget, changes: { visible: false } }) });
              }
            } catch {}
          }
        }
      }

      // Handle dashboard_refresh directive — triggers page data reload
      if (reply.includes(':::dashboard_refresh:::') || data.toolsUsed) {
        // Dispatch custom event that dashboard pages listen for
        window.dispatchEvent(new CustomEvent('paybacker:dashboard_refresh'));
      }

      // Strip dashboard commands and refresh directives from displayed message
      const cleanReply = reply
        .replace(/:::dashboard\s*\{[\s\S]*?\}\s*:::/g, '')
        .replace(/:::dashboard_refresh:::/g, '')
        .trim();

      setMessages([...updatedMessages, { role: 'assistant', content: cleanReply }]);
      if (data.escalated && data.ticketNumber) {
        setEscalatedTicket(data.ticketNumber);
        // Clear chat history after ticket is created so next conversation starts fresh
        sessionStorage.removeItem('pb_chat_history');
      }
    } catch {
      setMessages([
        ...updatedMessages,
        { role: 'assistant', content: 'Sorry, something went wrong. Please try again.' },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  // The B2B surface (/for-business and its subroutes) mounts its own
  // BusinessChatWidget via src/app/for-business/layout.tsx. The consumer
  // widget must stay out of those paths — wrong voice, wrong audience.
  if (pathname?.startsWith('/for-business')) return null;

  if (hidden) return null;

  return (
    <>
      {/* Chat teaser bubble - auto-engages after 5 seconds */}
      {showTeaser && !open && (
        <div className="fixed bottom-24 right-6 z-50 max-w-[260px] sm:max-w-[280px] animate-bounce-slow">
          <div className="bg-white text-slate-900 rounded-2xl rounded-br-sm shadow-xl p-4 relative">
            <button
              onClick={() => {
                setShowTeaser(false);
                sessionStorage.setItem('pb_chat_teaser_dismissed', '1');
              }}
              className="absolute -top-2 -right-2 bg-slate-100 hover:bg-navy-600 rounded-full w-5 h-5 flex items-center justify-center text-xs text-slate-500"
            >
              x
            </button>
            <p className="text-sm font-medium mb-2">Been overcharged on a bill?</p>
            <p className="text-xs text-slate-500 mb-3">I can generate a free complaint letter citing UK law in 30 seconds. Try me.</p>
            <button
              onClick={() => {
                setShowTeaser(false);
                sessionStorage.setItem('pb_chat_teaser_dismissed', '1');
                setOpen(true);
                setInput('I want to dispute a bill');
              }}
              className="bg-mint-400 hover:bg-mint-500 text-navy-950 text-xs font-semibold px-4 py-2 rounded-lg transition-all w-full"
            >
              Tell me more
            </button>
          </div>
        </div>
      )}

      {/* Chat button */}
      {!open && (
        <button
          onClick={() => {
            setShowTeaser(false);
            sessionStorage.setItem('pb_chat_teaser_dismissed', '1');
            setOpen(true);
          }}
          className="fixed bottom-6 right-6 z-50 bg-mint-400 hover:bg-mint-500 text-navy-950 w-14 h-14 rounded-full shadow-lg shadow-[--shadow-glow-mint] flex items-center justify-center transition-all hover:scale-105"
          data-chat-launcher
          aria-label="Open chat"
        >
          <MessageCircle className="h-6 w-6" />
        </button>
      )}

      {/* Chat panel */}
      {open && (
        <div role="dialog" aria-label="Paybacker Support" onKeyDown={event => {
          if (event.key === 'Escape') setOpen(false);
        }} className="fixed bottom-16 right-4 z-50 w-[380px] max-w-[calc(100vw-2rem)] h-[460px] max-h-[calc(100vh-8rem)] bg-white border border-slate-200 rounded-2xl shadow-2xl flex flex-col overflow-hidden md:bottom-6 md:right-6 md:h-[520px] md:max-h-[calc(100vh-6rem)]">
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 bg-slate-100 border-b border-slate-200">
            <div className="flex items-center gap-2">
              <Image src="/brand/paybacker-mark.png" alt="Paybacker" width={24} height={24} className="rounded-lg" />
              <div>
                <p className="text-slate-900 text-sm font-semibold">Paybacker Support</p>
                <p className="text-green-800 text-xs">Online</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {messages.length > 0 && (
                <button
                  onClick={() => { setMessages([]); setEscalatedTicket(null); sessionStorage.removeItem('pb_chat_history'); }}
                  className="text-slate-500 hover:text-slate-900 transition-all text-xs px-2 py-1 rounded hover:bg-slate-100"
                  title="Start new chat"
                >
                  New Chat
                </button>
              )}
              <button
                aria-label="Close chat"
                onClick={() => setOpen(false)}
                className="text-slate-500 hover:text-slate-900 transition-all p-1"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {messages.length === 0 && (
              <div className="text-center py-6">
                <Image src="/brand/paybacker-mark.png" alt="Paybacker" width={40} height={40} className="rounded-lg mx-auto mb-3" />
                <p className="text-slate-900 font-medium mb-1">Hi there!</p>
                <p className="text-slate-500 text-sm mb-3">I can help you track subscriptions, review renewal dates or draft a complaint about a bill.</p>
                <div className="space-y-2">
                  {/* isAtLeastEssential, not an essential/pro list — Household
                      users get the paid prompt set too. */}
                  {(isAtLeastEssential(userTier)
                    ? [
                        'Show my subscriptions',
                        'Which contracts are ending soon?',
                        "What disputes are still open?",
                        'Help me dispute a bill',
                      ]
                    : [
                        'How can Paybacker help me?',
                        'What are my consumer rights?',
                        'How do I cancel a subscription?',
                        'Help me dispute a bill',
                      ]
                  ).map((q) => (
                    <button
                      key={q}
                      onClick={() => { setInput(q); }}
                      className="block w-full text-left text-sm text-mint-400 bg-mint-400/10 hover:bg-mint-400/20 border border-mint-400/20 rounded-lg px-3 py-2 transition-all"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((msg, i) => (
              <div
                key={i}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[80%] rounded-2xl px-4 py-2.5 text-sm ${
                    msg.role === 'user'
                      ? 'bg-mint-400 text-navy-950'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {msg.role === 'user' ? (
                    msg.content
                  ) : (
                    <div className="space-y-2">
                      {renderAssistantMessage(msg.content)}
                    </div>
                  )}
                </div>
              </div>
            ))}

            {loading && (
              <div className="flex justify-start">
                <div className="bg-slate-100 rounded-2xl px-4 py-2.5 flex items-center gap-2">
                  <Loader2 className="h-4 w-4 text-slate-500 animate-spin" />
                  {loadingMessage && (
                    <span className="text-xs text-slate-500">{loadingMessage}</span>
                  )}
                </div>
              </div>
            )}

            {escalatedTicket && (
              <div className="bg-mint-400/10 border border-mint-400/30 rounded-lg px-3 py-2 text-xs text-mint-400">
                Support ticket <span className="font-semibold">{escalatedTicket}</span> created. Our team will respond via email shortly.
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Talk to human button */}
          {!escalatedTicket && messages.length >= 3 && (
            <div className="px-3 pb-1">
              <button
                onClick={async () => {
                  const distinctId = typeof window !== 'undefined' ? localStorage.getItem('pb_distinct_id') : null;
                  setLoading(true);
                  try {
                    const res = await fetch('/api/support/tickets', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        subject: messages.find(m => m.role === 'user')?.content.slice(0, 100) || 'Support request',
                        description: 'User requested human support via chatbot.',
                        source: 'chatbot',
                        metadata: { conversation: messages, distinct_id: distinctId },
                      }),
                    });
                    const data = await res.json();
                    if (data.ticket?.ticket_number) {
                      setEscalatedTicket(data.ticket.ticket_number);
                      setMessages(prev => [...prev, {
                        role: 'assistant',
                        content: `I've created support ticket ${data.ticket.ticket_number}. Our team will get back to you via email as soon as possible.`,
                      }]);
                    }
                  } catch {
                    // silent fail
                  } finally {
                    setLoading(false);
                  }
                }}
                className="w-full text-xs text-slate-500 hover:text-mint-400 py-1.5 transition-all"
              >
                Talk to a human instead
              </button>
            </div>
          )}

          {/* Input */}
          <div className="p-3 border-t border-slate-200">
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                autoFocus
                aria-label="Message to support"
                placeholder="Type a message..."
                className="flex-1 bg-slate-100 border border-slate-200 rounded-xl px-4 py-2.5 text-sm text-slate-900 placeholder-slate-500 focus:outline-none focus:border-mint-400"
                disabled={loading}
              />
              <button
                aria-label="Send message"
                onClick={sendMessage}
                disabled={!input.trim() || loading}
                className="bg-mint-400 hover:bg-mint-500 disabled:opacity-50 disabled:cursor-not-allowed text-navy-950 w-10 h-10 rounded-xl flex items-center justify-center transition-all"
              >
                <Send className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 text-center mt-2">
              AI assistant — not legal advice
            </p>
          </div>
        </div>
      )}
    </>
  );
}
