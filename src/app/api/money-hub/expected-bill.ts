/** A row from the get_expected_bills RPC. */
export interface ExpectedBill {
  provider_name: string;
  expected_amount: string | number;
  billing_day: number;
  occurrence_count: number;
  is_subscription: boolean;
  subscription_id: string | null;
  bill_key: string;
  expected_date: string;
}
