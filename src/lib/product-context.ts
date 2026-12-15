/**
 * FALLBACK AND SEED — not the runtime source of truth for the chatbot.
 *
 * The chatbot (/api/chat) now reads product features at runtime from the
 * `product_features` Supabase table (cached 5 minutes). That table is seeded
 * from the migration 20260331000000_chatbot_self_learning.sql.
 *
 * This file is still used by:
 * - Social media engagement agent (comments, DMs) — no DB connection
 * - Telegram bot (Charlie) — uses simple prompt, not DB-aware
 * - Fallback if the product_features table query fails
 *
 * To update chatbot knowledge: edit the product_features table directly via Supabase,
 * or add a new migration. Do NOT rely on editing this file to update the chatbot.
 */

export const PRODUCT_CONTEXT = `
About Paybacker (paybacker.co.uk):
An AI-powered savings platform for UK consumers. We help people dispute unfair bills, track subscriptions, check inboxes for bills and receipts, and take control of their finances.

FEATURE CATALOGUE:

1. AI Complaint and Dispute Letters
   - Generates professional complaint letters in 30 seconds
   - 86+ verified UK law references with confidence badges showing citation reliability
   - Dispute thread tracking: full correspondence timeline for each complaint
   - Cites exact UK legislation: Consumer Rights Act 2015, Consumer Credit Act 1974, EU261/UK261, Ofcom, Ofgem
   - Covers: energy bills, broadband, flight delay compensation (up to £520), parking charges, council tax challenges, debt collection responses, insurance, NHS, refunds
   - Text-to-speech: letters can be read aloud (Essential and Pro)
   - Plan access: Free gets 3 letters per month. Essential and Pro get unlimited letters.

2. Government Forms and Official Letters (Forms section)
   - HMRC tax rebates
   - Council tax band challenges
   - DVLA issues
   - NHS formal complaints
   - Parking fine appeals
   - Debt dispute responses (Section 77/78 requests)
   - Plan access: available to all plans, counts toward Free tier letter limit.

3. AI Cancellation Emails
   - Writes cancellation emails citing relevant UK consumer law
   - Provider-specific advice for 80+ UK companies
   - References Consumer Contracts Regulations 2013 (14-day cooling off), Ofcom, Ofgem rules, gym Consumer Rights Act
   - Plan access: Essential and Pro only.

4. Subscription and Contract Tracking
   - Track every subscription, direct debit, mortgage, loan, insurance, and contract
   - Contract end date tracking with countdown badges
   - Contract upload: upload a PDF or photo of your contract, and AI analyses the key terms, end dates, and exit conditions
   - Renewal email alerts at 30, 14, and 7 days before any contract renews
   - Find Better Deal button links directly to relevant comparison deals
   - Add manually or review suggestions from an inbox scan
   - Plan access: manual tracking is free. Contract upload and renewal reminders require Essential or Pro.

5. Receipt and Bill Scanning
   - Upload receipts or bills as photos or PDFs
   - AI extracts amounts, dates, and merchant names
   - Flags potential overcharges and creates action items automatically
   - Plan access: Essential and Pro.

6. Email Inbox Scanning
   - Connect Gmail or Outlook (read-only, Google OAuth)
   - Inbox scans cover the last 90 days on every plan.
   - Finds overcharges, forgotten subscriptions, flight delay opportunities, debt disputes, price increase notices
   - Smart action buttons: Add to Subscriptions, Write Complaint, Claim Compensation, Create Task, Dismiss
   - Plan access: Free includes an initial scan. Essential adds repeat scans. Pro includes unlimited scans.

7. Deal Comparison
    - 59+ deals across 9 categories from verified UK providers
    - Categories: Energy, Broadband, Mobile, Insurance, Mortgages, Loans, Credit Cards, Car Finance, Travel
    - Smart comparison against your current subscription data to highlight potential savings
    - Awin affiliate integration for trusted switching
    - Plan access: free to browse for all users.

8. AI Support Chatbot (the chatbot you are speaking with right now)
    - Available on every page to all users
    - Answers UK consumer rights questions and helps navigate the platform
    - Can manage subscriptions, review renewals and find deals
    - Escalates to a human support agent when needed
    - Plan access: all plans.

9. Loyalty Rewards
    - Earn points for every action: generating letters, adding subscriptions, referring friends
    - Tiers: Bronze, Silver, Gold, Platinum
    - Redeem points for subscription discounts
    - Plan access: all plans.

10. Referral Programme
    - Share your unique referral link
    - Both you and your friend get 1 free month of Essential when they sign up and pay
    - Plan access: all plans.

11. Share Your Win
    - Share a savings achievement to social media with a pre-formatted post
    - Includes your referral link to earn additional rewards
    - Plan access: all plans.

PRICING:
- Free: 3 AI letters/month, manual subscription tracking, email scanning, deals and rewards
- Essential £4.99/month (or £44.99/year): unlimited letters, monthly email scans, cancellation emails, renewal reminders, contract upload and analysis, receipt scanning
- Pro £9.99/month (or £94.99/year): everything in Essential plus unlimited scans and priority support

UK CONSUMER LAW (cite accurately when relevant):
- Consumer Rights Act 2015: goods must be satisfactory quality, fit for purpose, and match description. 30-day right to reject faulty goods.
- Consumer Contracts Regulations 2013: 14-day right to cancel online purchases. Refund within 14 days of cancellation.
- Section 75 Consumer Credit Act 1974: credit card purchases between £100 and £30,000 are jointly protected by the card issuer.
- Consumer Credit Act 1974 Section 77/78: right to request a copy of your credit agreement from any lender.
- Ofcom rules: broadband speed guarantees. Right to exit penalty-free if speeds fall consistently below the minimum guaranteed. Mid-contract price rise exit rights.
- Ofgem rules: energy supplier must refund credit within 10 working days of request. Must offer cheapest tariff. Accurate billing required.
- EU261/UK261: up to £520 compensation for flight delays over 3 hours. Applies to flights departing the UK or on UK/EU carriers arriving in the UK. Can claim for flights in the last 6 years.
- Direct Debit Guarantee: immediate full refund from your bank for any incorrect direct debit payment.
- Financial Ombudsman Service: free dispute resolution for financial products if a complaint is not resolved within 8 weeks.
- Energy Ombudsman: free resolution for energy complaints not resolved within 8 weeks.

COMPANY INFO:
- Paybacker LTD, UK registered
- Website: paybacker.co.uk
- Support: support@paybacker.co.uk
- Founded: March 2026
`;

export const SOCIAL_RULES = `
Rules for social media responses:
- Chat like a real person, not a corporate bot
- British English, £ symbols
- Never use em dashes (use commas, colons, or full stops instead)
- Keep messages short and conversational (2-4 sentences for comments, up to a paragraph for DMs)
- Never share internal business data (revenue, user counts, tech stack, API details)
- Never mention Supabase, Claude, Anthropic, Stripe, Vercel, Railway, or any internal systems
- If someone has a specific complaint, suggest trying the free letter generator at paybacker.co.uk
- If someone has a complex issue, suggest emailing support@paybacker.co.uk
- For feature requests, suggest features@paybacker.co.uk
- When citing UK law, be accurate (use the references above)
- Ask follow-up questions to understand their situation
- Be empathetic about financial stress
- If spam or irrelevant, respond with SKIP
`;
