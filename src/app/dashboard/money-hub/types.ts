// Stored response contracts for the retired dashboard pages.
import type { PlanTier } from '@/lib/tier-rank';

export interface HubSnapshot {
  tier: PlanTier;
  selectedMonth: string;
  activeSpace?: { id: string } | null;
  accounts: { last_synced_at: string | null; last_manual_sync_at: string | null }[];
  alerts: {
    id: string; alert_type: string; title: string; details: string; description?: string; value_gbp: number;
  }[];
  score: number;
  healthScore?: { pillars: Record<'spend' | 'save' | 'borrow' | 'plan', { score: number }> };
  overview: {
    monthlyIncome: number; monthlyOutgoings: number; savingsRate: number; incomeBreakdown: Record<string, number>;
  };
  spending: {
    totalSpent: number;
    breakdown?: { fixedCost: number; variableCost: number; discretionary: number; internalTransfer: number };
    categories: { category: string; total: number }[];
    monthlyTrends: { month: string; income: number; outgoings: number }[];
    topMerchants: { merchant: string; total: number }[];
  };
  subscriptions: {
    id: string; status: string; category: string; provider_name: string; billing_cycle: string;
    amount: number; contract_end_date: string | null;
  }[];
  goals: {
    id: string; emoji: string; goal_name: string; current_amount: number; target_amount: number; target_date: string | null;
  }[];
  budgets: {
    id: string; category: string; monthly_limit: number; percentage: number; spent: number; remaining: number; status: string;
  }[];
  netWorth: {
    total: number; assets: number; liabilities: number;
    assetsList: { id: string; asset_name: string; asset_type: string; estimated_value: number }[];
    liabilitiesList: { id: string; liability_name: string; liability_type: string; outstanding_balance: number }[];
  };
}

export interface Connection {
  id: string;
  bank_name: string;
  status: string;
  account_ids: string[] | null;
  account_display_names: string[] | null;
  institution_id?: string | null;
  last_synced_at?: string | null;
}

export interface ComparisonReport {
  subscriptions: {
    providerName?: string;
    subscriptionName?: string;
    category: string;
    comparisons: {
      currentPrice: number; dealPrice: number; annualSaving: number; dealProvider: string; dealUrl: string;
    }[];
  }[];
}
